import { logger } from '#lib/trpc/middleware/logger.js';
import { authedProcedure, t } from '#lib/trpc/t.js';
import { getDb } from '#lib/db/db.js';
import type { Selectable } from 'kysely';
import { z } from 'zod';
import { PaginationSchema } from '../pagination';
import type { Priorities } from '#lib/types/data.js';
import { adjustToUTCStartAndEndOfDay } from '#lib/utils/index.js';
import { configuredZoneNow } from '#lib/db/queries.js';

const PrioritySchema = z.object({
	id: z.number().nullable(),
	goalId: z.number(),
	text: z.string(),
	description: z.string().nullable(),
	checkInDate: z.iso.date().nullable(),
	createdAt: z.string(),
	completedAt: z.string().nullable(),
	reflection: z.string().nullable()
});

const priorityColumns = [
	'priorities.id',
	'priorities.goalId',
	'priorities.text',
	'priorities.description',
	'priorities.checkInDate',
	'priorities.createdAt',
	'priorities.completedAt',
	'priorities.reflection'
] as const;

export const priorities = t.router({
	/** List priorities; by default, only the active priority for each goal. */
	list: authedProcedure
		.use(logger)
		.input(
			z
				.object({
					activeOnly: z.boolean().optional().default(true)
				})
				.optional()
		)
		.query<Selectable<Priorities>[]>(({ ctx, input }) =>
			getDb()
				.selectFrom('priorities')
				.innerJoin('goals', 'goals.id', 'priorities.goalId')
				.select(priorityColumns)
				.where('goals.userId', '=', ctx.user.id)
				.$if(input?.activeOnly ?? true, (qb) => qb.where('priorities.completedAt', 'is', null))
				.orderBy('priorities.goalId', 'asc')
				.execute()
		),
	/** List completed priorities, newest first. */
	listCompleted: authedProcedure
		.use(logger)
		.input(
			z
				.object({
					goalId: z.number().optional(),
					startDate: z.date().optional(),
					endDate: z.date().optional(),
					...PaginationSchema.shape
				})
				.refine((data) => Boolean(data.startDate) === Boolean(data.endDate), {
					message: 'Both startDate and endDate must be provided together.',
					path: ['startDate', 'endDate']
				})
				.optional()
		)
		.query<Selectable<Priorities>[]>(({ ctx, input }) => {
			const range =
				input?.startDate && input?.endDate
					? adjustToUTCStartAndEndOfDay(input.startDate, input.endDate)
					: null;
			return getDb()
				.selectFrom('priorities')
				.innerJoin('goals', 'goals.id', 'priorities.goalId')
				.select(priorityColumns)
				.where('goals.userId', '=', ctx.user.id)
				.where('priorities.completedAt', 'is not', null)
				.$if(input?.goalId !== undefined, (qb) =>
					qb.where('priorities.goalId', '=', input!.goalId!)
				)
				.$if(range !== null, (qb) =>
					qb
						.where('priorities.completedAt', '>=', range!.startDate.toISOString())
						.where('priorities.completedAt', '<=', range!.endDate.toISOString())
				)
				.$if(input?.limit !== undefined, (qb) => qb.limit(input!.limit!))
				.$if(input?.offset !== undefined, (qb) =>
					qb.limit(input?.limit ?? -1).offset(input!.offset!)
				)
				.orderBy('priorities.completedAt', 'desc')
				.execute();
		}),
	/** Edit the active priority in place, or create one. Preserve milestone history. */
	upsert: authedProcedure
		.use(logger)
		.input(
			PrioritySchema.pick({ goalId: true, text: true }).extend({
				text: z.string().min(1),
				description: z.string().nullable().optional(),
				checkInDate: PrioritySchema.shape.checkInDate.optional()
			})
		)
		.mutation(async ({ ctx, input }) => {
			const db = getDb();
			await db
				.selectFrom('goals')
				.select('id')
				.where('id', '=', input.goalId)
				.where('userId', '=', ctx.user.id)
				.executeTakeFirstOrThrow();

			const fields = {
				text: input.text,
				description: input.description ?? null,
				checkInDate: input.checkInDate ?? null
			};
			return await db
				.insertInto('priorities')
				.values({
					goalId: input.goalId,
					...fields,
					createdAt: (await configuredZoneNow(db, ctx.user.id)).toISOString()
				})
				// Target the partial index so completed milestones remain untouched.
				.onConflict((oc) =>
					oc.column('goalId').where('completedAt', 'is', null).doUpdateSet(fields)
				)
				.returning('id')
				.executeTakeFirstOrThrow();
		}),
	/** Complete an active priority; throw NoResultError if it is missing or already completed. */
	complete: authedProcedure
		.use(logger)
		.input(
			z.object({
				id: z.number(),
				reflection: z.string().nullable().optional()
			})
		)
		.mutation(async ({ ctx, input }) => {
			const db = getDb();
			return await db
				.updateTable('priorities')
				.set({
					completedAt: (await configuredZoneNow(db, ctx.user.id)).toISOString(),
					reflection: input.reflection ?? null
				})
				.where('id', '=', input.id)
				.where('completedAt', 'is', null)
				.where((eb) =>
					eb.exists(
						eb
							.selectFrom('goals')
							.select('id')
							.whereRef('goals.id', '=', 'priorities.goalId')
							.where('goals.userId', '=', ctx.user.id)
					)
				)
				.returning('id')
				.executeTakeFirstOrThrow();
		}),
	/** Clear the active priority without recording a milestone. */
	clear: authedProcedure
		.use(logger)
		.input(z.object({ goalId: z.number() }))
		.mutation(async ({ ctx, input }) => {
			return await getDb()
				.deleteFrom('priorities')
				.where('goalId', '=', input.goalId)
				.where('completedAt', 'is', null)
				.where((eb) =>
					eb.exists(
						eb
							.selectFrom('goals')
							.select('id')
							.whereRef('goals.id', '=', 'priorities.goalId')
							.where('goals.userId', '=', ctx.user.id)
					)
				)
				.executeTakeFirst();
		})
});
