import { logger } from '#lib/trpc/middleware/logger.js';
import { authedProcedure, t } from '#lib/trpc/t.js';
import { TRPCError } from '@trpc/server';
import { getDb } from '#lib/db/db.js';
import { NoResultError, sql, type Transaction } from 'kysely';
import type { DB } from '#lib/types/data.js';
import type { UserId } from '#lib/types/auth.js';
import { z } from 'zod';
import { PaginationSchema } from '../pagination';
import { configuredZoneNow, deleteOrphanedOutcomes, isUniqueViolation } from '#lib/db/queries.js';
import { adjustToUTCStartAndEndOfDay } from '#lib/utils/index.js';
import { INTENTION_STATUSES } from '../enums';

const intentionColumns = [
	'id',
	'goalId',
	'orderNumber',
	'status',
	'text',
	'subIntentionQualifier',
	'date'
] as const;

export const IntentionsSchema = z.object({
	id: z.number().nullable(),
	goalId: z.number(),
	orderNumber: z.number(),
	status: z.enum(INTENTION_STATUSES),
	text: z.string(),
	subIntentionQualifier: z.string().nullable(),
	date: z.iso.datetime({ precision: 3 })
});

function intentionListConflict() {
	return new TRPCError({
		code: 'CONFLICT',
		message: 'The intention list changed. Refresh and try again.'
	});
}

async function persistIntentionOrder(db: Transaction<DB>, userId: UserId, ids: number[]) {
	await db
		.updateTable('intentions')
		.set({
			orderNumber: sql`orderNumber + (SELECT COALESCE(MAX(orderNumber), 0) + 1 FROM intentions WHERE userId = ${userId})`
		})
		.where('userId', '=', userId)
		.where('id', 'in', ids)
		.execute();
	for (const [index, id] of ids.entries()) {
		await db
			.updateTable('intentions')
			.set({ orderNumber: index + 1 })
			.where('id', '=', id)
			.where('userId', '=', userId)
			.execute();
	}
}

export const intentions = t.router({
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
						.default('asc')
				})
				.refine((data) => Boolean(data.startDate) === Boolean(data.endDate), {
					message: 'Both startDate and endDate must be provided together.',
					path: ['startDate', 'endDate']
				})
				.optional()
		)
		.query(async ({ ctx, input }) => {
			let query = getDb()
				.selectFrom('intentions')
				.select(intentionColumns)
				.where('userId', '=', ctx.user.id)
				.orderBy('orderNumber', input?.order ?? 'asc');

			if (input?.startDate && input?.endDate) {
				const { startDate, endDate } = adjustToUTCStartAndEndOfDay(input.startDate, input.endDate);
				query = query
					.where('date', '>=', startDate.toISOString())
					.where('date', '<=', endDate.toISOString());
			}

			if (input?.limit !== undefined) {
				query = query.limit(input.limit);
			}
			if (input?.offset !== undefined) {
				query = query.limit(input.limit ?? -1).offset(input.offset);
			}

			return await query.execute();
		}),

	listByDate: authedProcedure
		.use(logger)
		.input(
			z.object({
				startDate: z.date(),
				endDate: z.date(),
				...PaginationSchema.shape
			})
		)
		.query(async ({ ctx, input }) => {
			const { startDate, endDate } = adjustToUTCStartAndEndOfDay(input.startDate, input.endDate);

			let query = getDb()
				.selectFrom('intentions')
				.select(intentionColumns)
				.where('userId', '=', ctx.user.id)
				.orderBy('date', 'desc')
				.orderBy('orderNumber', 'asc')
				.where('date', '>=', startDate.toISOString())
				.where('date', '<=', endDate.toISOString());

			if (input.limit !== undefined) {
				query = query.limit(input.limit);
			}
			if (input.offset !== undefined) {
				query = query.limit(input.limit ?? -1).offset(input.offset);
			}

			const rows = await query.execute();
			return rows.reduce((acc: Record<string, typeof rows>, intention) => {
				const date = intention.date.slice(0, 10);
				if (!acc[date]) {
					acc[date] = [];
				}
				acc[date].push(intention);
				return acc;
			}, {});
		}),

	listUniqueDates: authedProcedure
		.use(logger)
		.input(
			z
				.object({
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
		.query(async ({ ctx, input }) => {
			let query = getDb()
				.selectFrom('intentions')
				.select(sql<string>`DATE(date)`.as('date'))
				.where('userId', '=', ctx.user.id)
				.groupBy(sql`DATE(date)`)
				.orderBy('date', 'desc');

			if (input?.startDate && input?.endDate) {
				const { startDate, endDate } = adjustToUTCStartAndEndOfDay(input.startDate, input.endDate);
				query = query
					.where(sql`DATE(date)`, '>=', startDate.toISOString().split('T')[0])
					.where(sql`DATE(date)`, '<=', endDate.toISOString().split('T')[0]);
			}

			if (input?.limit !== undefined) {
				query = query.limit(input.limit);
			}
			if (input?.offset !== undefined) {
				query = query.limit(input.limit ?? -1).offset(input.offset);
			}

			return await query.execute();
		}),

	intentionsOnLatestDate: authedProcedure
		.use(logger)
		.input(z.object({ before: z.string() }).optional())
		.query(async ({ ctx, input }) => {
			let maxDateQuery = getDb()
				.selectFrom('intentions')
				.select(['id', 'date'])
				.where('userId', '=', ctx.user.id)
				.orderBy('date', 'desc');
			if (input?.before) {
				maxDateQuery = maxDateQuery.where('date', '<', input.before);
			}
			const maxDate = await maxDateQuery.executeTakeFirst();

			if (maxDate) {
				const maxDateObject = new Date(maxDate.date);
				const { startDate, endDate } = adjustToUTCStartAndEndOfDay(maxDateObject, maxDateObject);

				return await getDb()
					.selectFrom('intentions')
					.select(intentionColumns)
					.where('userId', '=', ctx.user.id)
					.where('date', '>=', startDate.toISOString())
					.where('date', '<=', endDate.toISOString())
					.orderBy('orderNumber', 'asc')
					.execute();
			}
			return [];
		}),

	edit: authedProcedure
		.use(logger)
		.input(
			IntentionsSchema.pick({
				id: true,
				status: true,
				text: true,
				subIntentionQualifier: true
			}).extend({ id: z.number() })
		)
		.mutation(async ({ ctx, input }) => {
			const query = getDb()
				.updateTable('intentions')
				.set({
					status: input.status,
					text: input.text,
					subIntentionQualifier: input.subIntentionQualifier
				})
				.where('id', '=', input.id)
				.where('userId', '=', ctx.user.id);
			const result = await query.executeTakeFirst();
			if (Number(result?.numUpdatedRows) === 0) {
				throw new NoResultError(query.toOperationNode());
			}
			return result;
		}),

	setCompletion: authedProcedure
		.use(logger)
		.input(z.object({ id: z.number().int().positive(), completed: z.boolean() }))
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			return getDb()
				.transaction()
				.execute(async (trx) => {
					const target = await trx
						.selectFrom('intentions')
						.select(intentionColumns)
						.where('id', '=', input.id)
						.where('userId', '=', userId)
						.executeTakeFirstOrThrow();
					const rows = await trx
						.selectFrom('intentions')
						.select(intentionColumns)
						.where('userId', '=', userId)
						.where(sql`DATE(date)`, '=', target.date.slice(0, 10))
						.orderBy('orderNumber')
						.execute();
					const status = input.completed ? 'done' : 'pending';
					if (target.status === status) return rows;
					await trx
						.updateTable('intentions')
						.set({ status })
						.where('id', '=', target.id)
						.where('userId', '=', userId)
						.execute();
					const others = rows.filter((row) => row.id !== target.id);
					const ordered: typeof rows = [
						...others.filter((row) => row.status === 'done'),
						{ ...target, status },
						...others.filter((row) => row.status !== 'done')
					];
					if (ordered.some((row, index) => row.id !== rows[index].id)) {
						await persistIntentionOrder(
							trx,
							userId,
							ordered.map((row) => row.id!)
						);
						return ordered.map((row, index) => ({ ...row, orderNumber: index + 1 }));
					}
					return ordered;
				});
		}),

	setStatus: authedProcedure
		.use(logger)
		.input(
			z.object({
				ids: z.array(z.number()).min(1),
				status: z.enum(INTENTION_STATUSES)
			})
		)
		.mutation(async ({ ctx, input }) =>
			getDb()
				.updateTable('intentions')
				.set({ status: input.status })
				.where('userId', '=', ctx.user.id)
				.where('id', 'in', input.ids)
				.executeTakeFirst()
		),

	appendText: authedProcedure
		.use(logger)
		.input(
			z.object({
				id: z.number(),
				text: z.string()
			})
		)
		.mutation(async ({ ctx, input }) => {
			if (!input.id) throw new Error('No id provided');
			const query = getDb()
				.updateTable('intentions')
				.set({
					text: sql`CASE WHEN ltrim(${input.text}) = '' THEN text WHEN rtrim(text) = '' THEN ltrim(${input.text}) ELSE rtrim(text) || ' ' || ltrim(${input.text}) END`
				})
				.where('id', '=', input.id)
				.where('userId', '=', ctx.user.id);
			const result = await query.executeTakeFirst();
			if (Number(result?.numUpdatedRows) === 0) {
				throw new NoResultError(query.toOperationNode());
			}
			return result;
		}),

	reorder: authedProcedure
		.use(logger)
		.input(
			z
				.array(
					z.object({ id: z.number().int().positive(), orderNumber: z.number().int().positive() })
				)
				.min(1)
		)
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			if (
				new Set(input.map((row) => row.id)).size !== input.length ||
				![...input]
					.sort((a, b) => a.orderNumber - b.orderNumber)
					.every((row, index) => row.orderNumber === index + 1)
			) {
				throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid intention order.' });
			}
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					const rows = await trx
						.selectFrom('intentions')
						.select(['id', 'date'])
						.where('userId', '=', userId)
						.where(
							'id',
							'in',
							input.map((row) => row.id)
						)
						.execute();
					const date = rows[0]?.date.slice(0, 10);
					if (rows.length !== input.length || rows.some((row) => row.date.slice(0, 10) !== date)) {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message: 'Reorder one complete day at a time.'
						});
					}
					const dayRows = await trx
						.selectFrom('intentions')
						.select('id')
						.where('userId', '=', userId)
						.where(sql`DATE(date)`, '=', date!)
						.execute();
					if (dayRows.length !== rows.length) {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message: 'The intention list changed. Refresh and try again.'
						});
					}
					await persistIntentionOrder(
						trx,
						userId,
						[...input].sort((a, b) => a.orderNumber - b.orderNumber).map((row) => row.id)
					);
					return trx
						.selectFrom('intentions')
						.select(intentionColumns)
						.where('userId', '=', userId)
						.where(sql`DATE(date)`, '=', date!)
						.orderBy('orderNumber')
						.execute();
				});
		}),

	updateIntentions: authedProcedure
		.use(logger)
		.input(
			z.object({
				intentions: z.array(IntentionsSchema)
			})
		)
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			if (input.intentions.length === 0) {
				return [];
			}
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					const goalIds = [...new Set(input.intentions.map((i) => i.goalId))];
					const ownedGoals = await trx
						.selectFrom('goals')
						.select('id')
						.where('userId', '=', userId)
						.where('id', 'in', goalIds)
						.execute();
					if (ownedGoals.length !== goalIds.length) {
						throw new TRPCError({ code: 'NOT_FOUND', message: 'Goal not found.' });
					}

					const inputByDate = new Map<string, typeof input.intentions>();
					for (const intention of input.intentions) {
						const dateKey = intention.date.slice(0, 10);
						inputByDate.set(dateKey, [...(inputByDate.get(dateKey) ?? []), intention]);
					}

					const updateIds = input.intentions
						.filter((intention) => intention.id !== null)
						.map((intention) => intention.id as number);
					if (new Set(updateIds).size !== updateIds.length) {
						throw new TRPCError({ code: 'BAD_REQUEST', message: 'Intention IDs must be unique.' });
					}
					if (updateIds.length > 0) {
						const existingDays = await trx
							.selectFrom('intentions')
							.select(['id', sql<string>`DATE("date")`.as('day')])
							.where('userId', '=', userId)
							.where('id', 'in', updateIds)
							.execute();
						if (existingDays.length !== updateIds.length) throw intentionListConflict();
						const dayById = new Map(existingDays.map((row) => [row.id, row.day]));
						for (const intention of input.intentions) {
							if (
								intention.id !== null &&
								dayById.get(intention.id) !== intention.date.slice(0, 10)
							) {
								throw new TRPCError({
									code: 'BAD_REQUEST',
									message: `Intention ${intention.id} cannot move to a different date`
								});
							}
						}
					}

					const reorderedDates = new Set<string>();
					for (const [dateKey, rows] of inputByDate) {
						const inputIds = rows
							.filter((intention) => intention.id !== null)
							.map((intention) => intention.id as number);
						if (inputIds.length === 0) continue;
						const existing = await trx
							.selectFrom('intentions')
							.select(['id', 'orderNumber'])
							.where('userId', '=', userId)
							.where(sql`DATE("date")`, '=', dateKey)
							.execute();
						const inputIdSet = new Set(inputIds);
						const submittedIds = existing
							.filter((row) => row.id !== null && inputIdSet.has(row.id))
							.map((row) => row.id as number);
						if (submittedIds.length === 0) continue;
						const omittedOrderNumbers = new Set(
							existing
								.filter((row) => row.id === null || !inputIdSet.has(row.id))
								.map((row) => row.orderNumber)
						);
						const reordersOmitted = rows.some((intention) =>
							omittedOrderNumbers.has(intention.orderNumber)
						);
						if (reordersOmitted) {
							reorderedDates.add(dateKey);
							await trx
								.updateTable('intentions')
								.set({
									orderNumber: sql`"orderNumber" + ((SELECT COALESCE(MAX("orderNumber"), 0) FROM "intentions" WHERE "userId" = ${userId}) + 1)`
								})
								.where('userId', '=', userId)
								.where(sql`DATE("date")`, '=', dateKey)
								.execute();
						} else {
							await trx
								.updateTable('intentions')
								.set({
									orderNumber: sql`"orderNumber" + ((SELECT COALESCE(MAX("orderNumber"), 0) FROM "intentions" WHERE "userId" = ${userId}) + 1)`
								})
								.where('userId', '=', userId)
								.where('id', 'in', submittedIds)
								.execute();
						}
					}

					const newRowDate = input.intentions.some((i) => i.id === null)
						? (await configuredZoneNow(trx, userId)).toISOString()
						: null;
					const results = await trx
						.insertInto('intentions')
						.values(
							input.intentions.map((i) => ({
								...(i.id === null ? { ...i, date: newRowDate! } : i),
								userId
							}))
						)
						.onConflict((oc) =>
							oc.column('id').doUpdateSet((eb) => ({
								goalId: eb.ref('excluded.goalId'),
								orderNumber: eb.ref('excluded.orderNumber'),
								status: eb.ref('excluded.status'),
								text: eb.ref('excluded.text'),
								subIntentionQualifier: eb.ref('excluded.subIntentionQualifier'),
								date: eb.ref('excluded.date')
							}))
						)
						.returning(intentionColumns)
						.execute();

					const persistedIds = new Set(results.map((row) => row.id));
					for (const dateKey of reorderedDates) {
						const rows = inputByDate.get(dateKey)!;
						const maxInputOrderNumber = Math.max(...rows.map((intention) => intention.orderNumber));
						let leftoverQuery = trx
							.selectFrom('intentions')
							.select(['id', 'orderNumber'])
							.where('userId', '=', userId)
							.where(sql`DATE("date")`, '=', dateKey)
							.orderBy('orderNumber', 'asc');
						if (persistedIds.size > 0) {
							leftoverQuery = leftoverQuery.where('id', 'not in', [...persistedIds]);
						}
						const leftovers = await leftoverQuery.execute();
						let orderNumber = maxInputOrderNumber + 1;
						for (const leftover of leftovers) {
							await trx
								.updateTable('intentions')
								.set({ orderNumber: orderNumber++ })
								.where('id', '=', leftover.id)
								.where('userId', '=', userId)
								.execute();
						}
					}

					return results;
				})
				.catch((error: unknown) => {
					throw isUniqueViolation(error) ? intentionListConflict() : error;
				});
		}),

	delete: authedProcedure
		.use(logger)
		.input(z.number())
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					await trx
						.selectFrom('intentions')
						.select('id')
						.where('id', '=', input)
						.where('userId', '=', userId)
						.executeTakeFirstOrThrow();

					const outcomeIds = (
						await trx
							.selectFrom('outcomes_intentions')
							.select('outcomeId')
							.where('intentionId', '=', input)
							.execute()
					).map((row) => row.outcomeId);

					const result = await trx
						.deleteFrom('intentions')
						.where('id', '=', input)
						.where('userId', '=', userId)
						.execute();

					await deleteOrphanedOutcomes(trx, outcomeIds, userId);

					return result;
				});
		})
});
