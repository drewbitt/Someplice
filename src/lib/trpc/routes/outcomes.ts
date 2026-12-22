import { logger } from '#lib/trpc/middleware/logger.js';
import { authedProcedure, t } from '#lib/trpc/t.js';
import { TRPCError } from '@trpc/server';
import { getDb } from '#lib/db/db.js';
import { sql } from 'kysely';
import { z } from 'zod';
import { PaginationSchema } from '../pagination';
import { INTENTION_STATUSES, VERDICTS } from '../enums';
import { IntentionsSchema } from './intentions';

export const OutcomeSchema = z.object({
	id: z.number().nullable(),
	reviewed: z.number(),
	date: z.iso.date()
});

export const VerdictSchema = z.object({
	goalId: z.number(),
	verdict: z.enum(VERDICTS),
	note: z.string().nullable().optional()
});

const VerdictEditSchema = VerdictSchema.extend({ verdict: VerdictSchema.shape.verdict.nullable() });

export const outcomes = t.router({
	list: authedProcedure
		.use(logger)
		.input(
			z
				.object({
					startDate: z.date().optional(),
					endDate: z.date().optional(),
					...PaginationSchema.shape,
					order: z
						.union([z.literal('asc'), z.literal('desc')])
						.optional()
						.default('asc'),
					orderBy: z
						.union([z.literal('id'), z.literal('date')])
						.optional()
						.default('id')
				})
				.optional()
		)
		.query(({ ctx, input }) =>
			getDb()
				.selectFrom('outcomes')
				.select(['id', 'reviewed', 'date'])
				.where('userId', '=', ctx.user.id)
				.$if(Boolean(input?.startDate), (qb) =>
					qb.where('date', '>=', input!.startDate!.toISOString().split('T')[0])
				)
				.$if(Boolean(input?.endDate), (qb) =>
					qb.where('date', '<=', input!.endDate!.toISOString().split('T')[0])
				)
				.$if(input?.limit !== undefined, (qb) => qb.limit(input!.limit!))
				.$if(input?.offset !== undefined, (qb) =>
					qb.limit(input?.limit ?? -1).offset(input!.offset!)
				)
				.orderBy(input?.orderBy || 'id', input?.order ?? 'asc')
				.execute()
		),
	verdictsByOutcomeIds: authedProcedure
		.use(logger)
		.input(z.object({ outcomeIds: z.array(z.number()) }))
		.query(({ ctx, input }) => {
			if (input.outcomeIds.length === 0) {
				return [];
			}
			return getDb()
				.selectFrom('outcome_verdicts')
				.innerJoin('outcomes', 'outcomes.id', 'outcome_verdicts.outcomeId')
				.select([
					'outcome_verdicts.id',
					'outcome_verdicts.outcomeId',
					'outcome_verdicts.goalId',
					'outcome_verdicts.verdict',
					'outcome_verdicts.note'
				])
				.where('outcomes.userId', '=', ctx.user.id)
				.where('outcome_verdicts.outcomeId', 'in', input.outcomeIds)
				.execute();
		}),
	saveReview: authedProcedure
		.use(logger)
		.input(
			z.object({
				outcome: OutcomeSchema.omit({ id: true }),
				newIntentions: z.array(IntentionsSchema.omit({ id: true })),
				statuses: z.array(
					z.object({
						intentionId: z.number(),
						status: z.enum(INTENTION_STATUSES)
					})
				),
				verdicts: z.array(VerdictSchema).default([]),
				verdictEdits: z.array(VerdictEditSchema).optional()
			})
		)
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					const intentionIds = input.statuses.map((status) => status.intentionId);

					for (const intention of input.newIntentions) {
						if (intention.date.slice(0, 10) !== input.outcome.date) {
							throw new TRPCError({
								code: 'BAD_REQUEST',
								message: 'New intentions must belong to the reviewed outcome date'
							});
						}
					}

					// Verify all referenced goals belong to this user.
					const referencedGoalIds = [
						...new Set([
							...input.newIntentions.map((i) => i.goalId),
							...(input.verdictEdits ?? input.verdicts).map((v) => v.goalId)
						])
					];
					if (referencedGoalIds.length > 0) {
						const ownedGoals = await trx
							.selectFrom('goals')
							.select('id')
							.where('userId', '=', userId)
							.where('id', 'in', referencedGoalIds)
							.execute();
						if (ownedGoals.length !== referencedGoalIds.length) {
							throw new TRPCError({
								code: 'NOT_FOUND',
								message: 'One or more referenced goals were not found'
							});
						}
					}

					if (intentionIds.length > 0) {
						const days = await trx
							.selectFrom('intentions')
							.select(['id', sql<string>`DATE("date")`.as('day')])
							.where('userId', '=', userId)
							.where('id', 'in', intentionIds)
							.execute();
						const dayById = new Map(days.map((row) => [row.id, row.day]));
						for (const intentionId of intentionIds) {
							const day = dayById.get(intentionId);
							if (day === undefined) {
								throw new TRPCError({
									code: 'NOT_FOUND',
									message: `Intention ${intentionId} not found`
								});
							}
							if (day !== input.outcome.date) {
								throw new TRPCError({
									code: 'BAD_REQUEST',
									message: `Intention ${intentionId} does not belong to outcome date ${input.outcome.date}`
								});
							}
						}
					}

					if (input.newIntentions.length > 0) {
						const inserted = await trx
							.insertInto('intentions')
							.values(input.newIntentions.map((i) => ({ ...i, userId })))
							.returning('id')
							.execute();
						for (const row of inserted) {
							intentionIds.push(row.id as number);
						}
					}

					// Batch status updates by target status value instead of one UPDATE per row.
					for (const [status, group] of Map.groupBy(input.statuses, (s) => s.status)) {
						await trx
							.updateTable('intentions')
							.set({ status })
							.where(
								'id',
								'in',
								group.map((g) => g.intentionId)
							)
							.where('userId', '=', userId)
							.execute();
					}

					// outcomes (userId, date) is UNIQUE
					const outcome = await trx
						.insertInto('outcomes')
						.values({ ...input.outcome, userId })
						.onConflict((oc) =>
							oc.columns(['userId', 'date']).doUpdateSet((eb) => ({
								reviewed: eb.ref('excluded.reviewed')
							}))
						)
						.returning('id')
						.executeTakeFirstOrThrow();

					const outcomeId = outcome.id as number;
					const uniqueIntentionIds = [...new Set(intentionIds)];
					if (uniqueIntentionIds.length > 0) {
						await trx
							.insertInto('outcomes_intentions')
							.values(uniqueIntentionIds.map((intentionId) => ({ outcomeId, intentionId })))
							.onConflict((oc) => oc.doNothing())
							.execute();
					}

					const patch = input.verdictEdits;
					const deleteVerdicts = trx
						.deleteFrom('outcome_verdicts')
						.where('outcomeId', '=', outcomeId);
					if (patch) {
						const removed = patch
							.filter(({ verdict }) => verdict === null)
							.map(({ goalId }) => goalId);
						if (removed.length > 0) await deleteVerdicts.where('goalId', 'in', removed).execute();
					} else {
						await deleteVerdicts.execute();
					}

					const rows = (patch ?? input.verdicts).flatMap(({ goalId, verdict, note }) =>
						verdict === null ? [] : [{ outcomeId, goalId, verdict, note: note ?? null }]
					);
					if (rows.length > 0) {
						await trx
							.insertInto('outcome_verdicts')
							.values(rows)
							.$if(Boolean(patch), (qb) =>
								qb.onConflict((oc) =>
									oc.columns(['outcomeId', 'goalId']).doUpdateSet((eb) => ({
										verdict: eb.ref('excluded.verdict'),
										note: eb.ref('excluded.note')
									}))
								)
							)
							.execute();
					}

					return { outcomeId: outcome.id };
				});
		})
});
