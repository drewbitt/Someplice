import { assertOwnedGoals, authed } from '#lib/orpc/base.js';
import { ORPCError } from '@orpc/server';
import { getDb } from '#lib/db/db.js';
import { NoResultError, sql, type Transaction } from 'kysely';
import type { DB } from '#lib/types/data.js';
import type { UserId } from '#lib/types/auth.js';
import { z } from 'zod';
import { PaginationSchema } from '../pagination.js';
import { configuredZoneNow, deleteOrphanedOutcomes, isUniqueViolation } from '#lib/db/queries.js';
import { adjustToUTCStartAndEndOfDay } from '#lib/utils/index.js';
import { INTENTION_STATUSES } from '../enums.js';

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
	return new ORPCError('CONFLICT', {
		message: 'The intention list changed. Refresh and try again.'
	});
}

async function batchUpdateOrderNumbers(
	db: Transaction<DB>,
	userId: UserId,
	assignments: ReadonlyArray<{ id: number; orderNumber: number }>
) {
	if (assignments.length === 0) return;
	const cases = sql.join(
		assignments.map(({ id, orderNumber }) => sql`WHEN ${id} THEN ${orderNumber}`),
		sql` `
	);
	await db
		.updateTable('intentions')
		.set({ orderNumber: sql`CASE "id" ${cases} END` })
		.where('userId', '=', userId)
		.where(
			'id',
			'in',
			assignments.map((a) => a.id)
		)
		.execute();
}

async function persistIntentionOrder(
	db: Transaction<DB>,
	userId: UserId,
	day: string,
	ids: number[]
) {
	await db
		.updateTable('intentions')
		.set({
			orderNumber: sql`"orderNumber" + (SELECT COALESCE(MAX("orderNumber"), 0) + 1 FROM "intentions" WHERE "userId" = ${userId} AND "day" = ${day})`
		})
		.where('userId', '=', userId)
		.where('id', 'in', ids)
		.execute();
	await batchUpdateOrderNumbers(
		db,
		userId,
		ids.map((id, index) => ({ id, orderNumber: index + 1 }))
	);
}

const PersistedId = z.int().positive();

export const intentions = {
	list: authed
		.input(
			z
				.object({
					startDate: z.date().optional(),
					endDate: z.date().optional(),
					...PaginationSchema.shape,
					order: z.enum(['asc', 'desc']).optional().default('asc')
				})
				.refine((data) => Boolean(data.startDate) === Boolean(data.endDate), {
					message: 'Both startDate and endDate must be provided together.',
					path: ['endDate']
				})
				.optional()
		)
		.handler(async ({ context, input }) => {
			let query = getDb()
				.selectFrom('intentions')
				.select(intentionColumns)
				.where('userId', '=', context.user.id)
				.orderBy('orderNumber', input?.order ?? 'asc');

			if (input?.startDate && input?.endDate) {
				const { startDate, endDate } = adjustToUTCStartAndEndOfDay(input.startDate, input.endDate);
				const startDay = startDate.toISOString().slice(0, 10);
				const endDay = endDate.toISOString().slice(0, 10);
				query =
					startDay === endDay
						? query.where('day', '=', startDay)
						: query.where('day', '>=', startDay).where('day', '<=', endDay);
			}

			if (input?.limit !== undefined) {
				query = query.limit(input.limit);
			}
			if (input?.offset !== undefined) {
				query = query.limit(input.limit ?? -1).offset(input.offset);
			}

			return await query.execute();
		}),

	listByDate: authed
		.input(
			z.object({
				startDate: z.date(),
				endDate: z.date(),
				...PaginationSchema.shape
			})
		)
		.handler(async ({ context, input }) => {
			const { startDate, endDate } = adjustToUTCStartAndEndOfDay(input.startDate, input.endDate);
			const startDay = startDate.toISOString().slice(0, 10);
			const endDay = endDate.toISOString().slice(0, 10);

			let query = getDb()
				.selectFrom('intentions')
				.select(intentionColumns)
				.where('userId', '=', context.user.id)
				.orderBy('day', 'desc')
				.orderBy('orderNumber', 'asc')
				.where('day', '>=', startDay)
				.where('day', '<=', endDay);

			if (input.limit !== undefined) {
				query = query.limit(input.limit);
			}
			if (input.offset !== undefined) {
				query = query.limit(input.limit ?? -1).offset(input.offset);
			}

			const rows = await query.execute();
			return Object.groupBy(rows, (intention) => intention.date.slice(0, 10)) as Record<
				string,
				typeof rows
			>;
		}),

	intentionsOnLatestDate: authed
		.input(z.object({ before: z.string() }).optional())
		.handler(async ({ context, input }) => {
			let maxDateQuery = getDb()
				.selectFrom('intentions')
				.select('day')
				.where('userId', '=', context.user.id)
				.orderBy('day', 'desc');
			if (input?.before) {
				const before = input.before;
				if (/^\d{4}-\d{2}-\d{2}(?:T00:00:00\.000Z)?$/.test(before)) {
					maxDateQuery = maxDateQuery.where('day', '<', before.slice(0, 10));
				} else {
					maxDateQuery = maxDateQuery
						.where('day', '<=', before.slice(0, 10))
						.where('date', '<', before);
				}
			}
			const maxDate = await maxDateQuery.limit(1).executeTakeFirst();

			if (maxDate) {
				return await getDb()
					.selectFrom('intentions')
					.select(intentionColumns)
					.where('userId', '=', context.user.id)
					.where('day', '=', maxDate.day)
					.orderBy('orderNumber', 'asc')
					.execute();
			}
			return [];
		}),

	edit: authed
		.input(
			IntentionsSchema.pick({
				id: true,
				status: true,
				text: true,
				subIntentionQualifier: true
			}).extend({ id: z.number() })
		)
		.handler(async ({ context, input }) => {
			const query = getDb()
				.updateTable('intentions')
				.set({
					status: input.status,
					text: input.text,
					subIntentionQualifier: input.subIntentionQualifier
				})
				.where('id', '=', input.id)
				.where('userId', '=', context.user.id);
			const result = await query.executeTakeFirst();
			if (Number(result?.numUpdatedRows) === 0) throw new NoResultError(query.toOperationNode());
			return result;
		}),

	setCompletion: authed
		.input(z.object({ id: z.number().int().positive(), completed: z.boolean() }))
		.handler(async ({ context, input }) => {
			const userId = context.user.id;
			return getDb()
				.transaction()
				.execute(async (trx) => {
					const target = await trx
						.selectFrom('intentions')
						.select([...intentionColumns, 'day'])
						.where('id', '=', input.id)
						.where('userId', '=', userId)
						.executeTakeFirstOrThrow();
					const rows = await trx
						.selectFrom('intentions')
						.select(intentionColumns)
						.where('userId', '=', userId)
						.where('day', '=', target.day)
						.orderBy('orderNumber')
						.execute();
					const status: 'done' | 'pending' = input.completed ? 'done' : 'pending';
					if (target.status === status) return rows;
					await trx
						.updateTable('intentions')
						.set({ status })
						.where('id', '=', target.id)
						.where('userId', '=', userId)
						.execute();
					const targetPublic = {
						id: target.id,
						goalId: target.goalId,
						orderNumber: target.orderNumber,
						status,
						text: target.text,
						subIntentionQualifier: target.subIntentionQualifier,
						date: target.date
					};
					const others = rows.filter((row) => row.id !== target.id);
					const ordered: typeof rows = [
						...others.filter((row) => row.status === 'done'),
						targetPublic,
						...others.filter((row) => row.status !== 'done')
					];
					if (ordered.some((row, index) => row.id !== rows[index].id)) {
						await persistIntentionOrder(
							trx,
							userId,
							target.day,
							ordered.map((row) => row.id!)
						);
						return ordered.map((row, index) => ({ ...row, orderNumber: index + 1 }));
					}
					return ordered;
				});
		}),

	setStatus: authed
		.input(
			z.object({
				ids: z.array(z.number()).min(1),
				status: z.enum(INTENTION_STATUSES)
			})
		)
		.handler(async ({ context, input }) =>
			getDb()
				.updateTable('intentions')
				.set({ status: input.status })
				.where('userId', '=', context.user.id)
				.where('id', 'in', input.ids)
				.executeTakeFirst()
		),

	appendText: authed
		.input(
			z.object({
				id: z.number().int().positive(),
				text: z.string()
			})
		)
		.handler(async ({ context, input }) => {
			const trimmed = input.text.trimStart();
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					const existing = await trx
						.selectFrom('intentions')
						.select(intentionColumns)
						.where('id', '=', input.id)
						.where('userId', '=', context.user.id)
						.executeTakeFirstOrThrow();
					if (trimmed === '') return existing;
					const base = existing.text.trimEnd();
					const combined = base === '' ? trimmed : `${base} ${trimmed}`;
					if (combined.length > 1000) {
						throw new ORPCError('BAD_REQUEST', {
							message: 'Appended intention text exceeds 1000 characters.'
						});
					}
					return await trx
						.updateTable('intentions')
						.set({ text: combined })
						.where('id', '=', input.id)
						.where('userId', '=', context.user.id)
						.returning(intentionColumns)
						.executeTakeFirstOrThrow();
				});
		}),

	reorder: authed
		.input(
			z
				.array(
					z.object({ id: z.number().int().positive(), orderNumber: z.number().int().positive() })
				)
				.min(1)
		)
		.handler(async ({ context, input }) => {
			const userId = context.user.id;
			const ordered = input.toSorted((a, b) => a.orderNumber - b.orderNumber);
			if (
				new Set(input.map((row) => row.id)).size !== input.length ||
				!ordered.every((row, index) => row.orderNumber === index + 1)
			) {
				throw new ORPCError('BAD_REQUEST', { message: 'Invalid intention order.' });
			}
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					const rows = await trx
						.selectFrom('intentions')
						.select(['id', 'day'])
						.where('userId', '=', userId)
						.where(
							'id',
							'in',
							input.map((row) => row.id)
						)
						.execute();
					const day = rows[0]?.day;
					if (rows.length !== input.length || rows.some((row) => row.day !== day)) {
						throw new ORPCError('BAD_REQUEST', { message: 'Reorder one complete day at a time.' });
					}
					const dayRows = await trx
						.selectFrom('intentions')
						.select('id')
						.where('userId', '=', userId)
						.where('day', '=', day!)
						.execute();
					if (dayRows.length !== rows.length) {
						throw new ORPCError('BAD_REQUEST', {
							message: 'The intention list changed. Refresh and try again.'
						});
					}
					await persistIntentionOrder(
						trx,
						userId,
						day!,
						ordered.map((row) => row.id)
					);
					return trx
						.selectFrom('intentions')
						.select(intentionColumns)
						.where('userId', '=', userId)
						.where('day', '=', day!)
						.orderBy('orderNumber')
						.execute();
				});
		}),

	moveToEnd: authed.input(z.object({ id: PersistedId })).handler(async ({ context, input }) => {
		const userId = context.user.id;
		return await getDb()
			.transaction()
			.execute(async (trx) => {
				const target = await trx
					.selectFrom('intentions')
					.select(['id', 'day', 'status'])
					.where('id', '=', input.id)
					.where('userId', '=', userId)
					.executeTakeFirstOrThrow();
				if (target.status !== 'pending') {
					throw new ORPCError('BAD_REQUEST', {
						message: 'Only pending intentions can be moved to the end.'
					});
				}
				const rows = await trx
					.selectFrom('intentions')
					.select(intentionColumns)
					.where('userId', '=', userId)
					.where('day', '=', target.day)
					.orderBy('orderNumber', 'asc')
					.execute();
				if (rows.length <= 1 || rows.at(-1)?.id === target.id) return rows;
				const reordered = [
					...rows.filter((row) => row.id !== target.id),
					rows.find((row) => row.id === target.id)!
				];
				await persistIntentionOrder(
					trx,
					userId,
					target.day,
					reordered.map((row) => row.id!)
				);
				return reordered.map((row, index) => ({ ...row, orderNumber: index + 1 }));
			});
	}),

	updateIntentions: authed
		.input(
			z.object({
				intentions: z.array(IntentionsSchema)
			})
		)
		.handler(async ({ context, input }) => {
			const userId = context.user.id;
			if (input.intentions.length === 0) {
				return [];
			}
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					await assertOwnedGoals(
						trx,
						userId,
						input.intentions.map((i) => i.goalId)
					);

					const newRowDate = input.intentions.some((i) => i.id === null)
						? (await configuredZoneNow(trx, userId)).toISOString()
						: null;
					const inputByDate = new Map<string, typeof input.intentions>();
					for (const intention of input.intentions) {
						const dateKey = (intention.id === null ? newRowDate! : intention.date).slice(0, 10);
						inputByDate.set(dateKey, [...(inputByDate.get(dateKey) ?? []), intention]);
					}

					const updateIds = input.intentions
						.filter((intention) => intention.id !== null)
						.map((intention) => intention.id as number);
					if (new Set(updateIds).size !== updateIds.length) {
						throw new ORPCError('BAD_REQUEST', { message: 'Intention IDs must be unique.' });
					}
					if (updateIds.length > 0) {
						const existingDays = await trx
							.selectFrom('intentions')
							.select(['id', 'day'])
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
								throw new ORPCError('BAD_REQUEST', {
									message: `Intention ${intention.id} cannot move to a different date`
								});
							}
						}
					}

					const reorderedDates = new Set<string>();
					const effectiveOrder = new Map<object, number>();
					for (const [dateKey, rows] of inputByDate) {
						const existing = await trx
							.selectFrom('intentions')
							.select(['id', 'orderNumber'])
							.where('userId', '=', userId)
							.where('day', '=', dateKey)
							.execute();
						const maxDbOrder = Math.max(0, ...existing.map((row) => row.orderNumber));
						const inputIds = rows
							.filter((intention) => intention.id !== null)
							.map((intention) => intention.id as number);
						if (inputIds.length === 0) {
							if (maxDbOrder > 0 && rows.some((row) => row.orderNumber <= maxDbOrder)) {
								rows.forEach((row, idx) => {
									effectiveOrder.set(row, maxDbOrder + idx + 1);
								});
							}
							continue;
						}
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
						if (reordersOmitted) reorderedDates.add(dateKey);
						const maxInputOrder = Math.max(0, ...rows.map((r) => r.orderNumber));
						const shift = Math.max(maxDbOrder, maxInputOrder) + 1;
						await trx
							.updateTable('intentions')
							.set({
								orderNumber: sql`"orderNumber" + ${shift}`
							})
							.where('userId', '=', userId)
							.$if(reordersOmitted, (qb) => qb.where('day', '=', dateKey))
							.$if(!reordersOmitted, (qb) => qb.where('id', 'in', submittedIds))
							.execute();
					}

					const results = await trx
						.insertInto('intentions')
						.values(
							input.intentions.map((i) => {
								const date = i.id === null ? newRowDate! : i.date;
								return {
									...i,
									orderNumber: effectiveOrder.get(i) ?? i.orderNumber,
									date,
									day: date.slice(0, 10),
									userId
								};
							})
						)
						.onConflict((oc) =>
							oc.column('id').doUpdateSet((eb) => ({
								goalId: eb.ref('excluded.goalId'),
								orderNumber: eb.ref('excluded.orderNumber'),
								status: eb.ref('excluded.status'),
								text: eb.ref('excluded.text'),
								subIntentionQualifier: eb.ref('excluded.subIntentionQualifier'),
								day: eb.ref('excluded.day'),
								date: eb.ref('excluded.date')
							}))
						)
						.returning(intentionColumns)
						.execute();

					const persistedIds = new Set(results.map((row) => row.id));
					for (const dateKey of reorderedDates) {
						const rows = inputByDate.get(dateKey)!;
						const maxInputOrderNumber = Math.max(
							...rows.map((intention) => effectiveOrder.get(intention) ?? intention.orderNumber)
						);
						let leftoverQuery = trx
							.selectFrom('intentions')
							.select(['id', 'orderNumber'])
							.where('userId', '=', userId)
							.where('day', '=', dateKey)
							.orderBy('orderNumber', 'asc');
						if (persistedIds.size > 0) {
							leftoverQuery = leftoverQuery.where('id', 'not in', [...persistedIds]);
						}
						const leftovers = await leftoverQuery.execute();
						await batchUpdateOrderNumbers(
							trx,
							userId,
							leftovers.flatMap((leftover, index) =>
								leftover.id === null
									? []
									: [{ id: leftover.id, orderNumber: maxInputOrderNumber + index + 1 }]
							)
						);
					}

					return results;
				})
				.catch((error: unknown) => {
					throw isUniqueViolation(error) ? intentionListConflict() : error;
				});
		}),

	delete: authed.input(z.number()).handler(async ({ context, input }) => {
		const userId = context.user.id;
		return await getDb()
			.transaction()
			.execute(async (trx) => {
				const existing = await trx
					.selectFrom('intentions')
					.select(['id', 'day'])
					.where('id', '=', input)
					.where('userId', '=', userId)
					.executeTakeFirstOrThrow();

				const outcome = await trx
					.selectFrom('outcomes')
					.select('id')
					.where('userId', '=', userId)
					.where('date', '=', existing.day)
					.executeTakeFirst();

				const result = await trx
					.deleteFrom('intentions')
					.where('id', '=', input)
					.where('userId', '=', userId)
					.execute();

				await deleteOrphanedOutcomes(trx, outcome?.id != null ? [outcome.id] : [], userId);

				return result;
			});
	})
};
