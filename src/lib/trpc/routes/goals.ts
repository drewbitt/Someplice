import { logger } from '#lib/trpc/middleware/logger.js';
import { authedProcedure, t } from '#lib/trpc/t.js';
import { getDb } from '#lib/db/db.js';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Transaction } from 'kysely';
import type { DB } from '#lib/types/data.js';
import { DEFAULT_USER_ID, type UserId } from '#lib/types/auth.js';
import type { Goal } from '../types';
import { configuredZoneNow, deleteOrphanedOutcomes, isUniqueViolation } from '#lib/db/queries.js';
import { adjustToUTCStartAndEndOfDay } from '#lib/utils/index.js';
import { TRPCError } from '@trpc/server';

const MAX_GOALS = 9;

async function activeGoalCount(trx: Transaction<DB>, userId: UserId): Promise<number> {
	const result = await trx
		.selectFrom('goals')
		.select((eb) => eb.fn.countAll().as('count'))
		.where('userId', '=', userId)
		.where('active', '=', 1)
		.executeTakeFirstOrThrow();
	return Number(result.count);
}

async function insertGoal(
	trx: Transaction<DB>,
	userId: UserId,
	goal: Omit<Goal, 'id' | 'active'>,
	now: string
) {
	const result = await trx
		.insertInto('goals')
		.values({ ...goal, userId, active: 1 })
		.returning('id')
		.executeTakeFirstOrThrow();

	await trx
		.insertInto('goal_logs')
		.values({
			goalId: result.id as number,
			type: 'start',
			date: now,
			orderNumber: goal.orderNumber
		})
		.execute();

	return result;
}

async function compactActiveGoalsAfter(
	trx: Transaction<DB>,
	userId: UserId,
	orderNumber: number,
	now: string
) {
	const goalsToUpdate = await trx
		.selectFrom('goals')
		.selectAll()
		.where('userId', '=', userId)
		.where('orderNumber', '>', orderNumber)
		.where('active', '=', 1)
		.orderBy('orderNumber', 'asc')
		.execute();

	for (const goal of goalsToUpdate) {
		const newOrderNumber = goal.orderNumber - 1;
		await trx
			.updateTable('goals')
			.set({ orderNumber: newOrderNumber })
			.where('id', '=', goal.id)
			.where('userId', '=', userId)
			.execute();
		await insertReorderLog(trx, goal.id as number, goal, newOrderNumber, now);
	}
}

export const GoalSchema = z.object({
	id: z.number().nullable(),
	active: z.number(),
	orderNumber: z.number(),
	title: z.string().trim().min(1),
	description: z.string().trim().nullable(),
	color: z.string()
});

const GOAL_TITLE_MAX = 120;
const GOAL_DESCRIPTION_MAX = 500;
const assertGoalLength = (value: string | null | undefined, max: number, label: string) => {
	if ((value?.length ?? 0) > max) {
		throw new TRPCError({
			code: 'BAD_REQUEST',
			message: label + ' is limited to ' + max + ' characters.'
		});
	}
};

export async function getGoalsOnDate(
	date: Date,
	userId: UserId = DEFAULT_USER_ID
): Promise<[Goal[], Goal[]]> {
	const { endDate } = adjustToUTCStartAndEndOfDay(date, date);
	const cutoff = endDate.toISOString();
	const { rows } = await sql<Goal & { historyType: 'start' | 'end' }>`
		SELECT goals.id, goals.active, goals.title, goals.description, goals.color,
			COALESCE((
				SELECT orderNumber FROM goal_logs
				WHERE goalId = goals.id AND date <= ${cutoff}
				AND orderNumber IS NOT NULL ORDER BY id DESC LIMIT 1
			), goals.orderNumber) AS orderNumber,
			goal_logs.date, goal_logs.type AS historyType
		FROM goals
		INNER JOIN goal_logs ON goal_logs.id = (
			SELECT id FROM goal_logs
			WHERE goalId = goals.id AND date <= ${cutoff}
			AND type IN ('start', 'end') ORDER BY id DESC LIMIT 1
		)
		WHERE goals.userId = ${userId}
		ORDER BY orderNumber ASC
	`.execute(getDb());
	const active: Goal[] = [];
	const archived: Goal[] = [];
	for (const { historyType, ...goal } of rows) {
		(historyType === 'start' ? active : archived).push(goal);
	}
	return [active, archived];
}

async function stageGoalOrder(trx: Transaction<DB>, userId: UserId, ids: number[]) {
	if (ids.length === 0) return;
	await trx
		.updateTable('goals')
		.set({
			orderNumber: sql`"orderNumber" + ((SELECT COALESCE(MAX("orderNumber"), 0) FROM "goals" WHERE "userId" = ${userId}) + 1)`
		})
		.where('userId', '=', userId)
		.where('id', 'in', ids)
		.execute();
}

function goalListChanged() {
	return new TRPCError({
		code: 'CONFLICT',
		message: 'The goal list changed. Refresh and try again.'
	});
}

export const goals = t.router({
	list: authedProcedure
		.use(logger)
		.input(z.number().nonnegative().lte(1).optional().default(1))
		.query<Goal[]>(
			async ({ ctx, input }) =>
				await getDb()
					.selectFrom('goals')
					.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
					.where('userId', '=', ctx.user.id)
					.where('active', '=', input)
					.orderBy('orderNumber', 'asc')
					.execute()
		),
	listGoalsSortedByDate: authedProcedure
		.use(logger)
		.input(z.number().nonnegative().lte(1).optional().default(1))
		.query<Goal[]>(async ({ ctx, input }) => {
			const goalsWithDate = await sql<Goal>`
				SELECT
					goals.id,
					goals.active,
					COALESCE(
						(SELECT gl2.orderNumber FROM goal_logs gl2
						 WHERE gl2.goalId = goals.id
						 ORDER BY gl2.id DESC LIMIT 1),
						goals.orderNumber
					) AS orderNumber,
					goals.title,
					goals.description,
					goals.color,
					(SELECT date FROM goal_logs gl3 WHERE gl3.goalId = goals.id AND gl3.type IN ('start', 'end') ORDER BY gl3.id DESC LIMIT 1) as date
				FROM
					goals
				INNER JOIN
					goal_logs ON goals.id = goal_logs.goalId
				WHERE
					goals.userId = ${ctx.user.id}
				AND
					goals.active = ${input}
				AND
					(goal_logs.type = 'start' OR goal_logs.type = 'end')
				GROUP BY
					goals.id
				ORDER BY
					date DESC
			`.execute(getDb());

			return goalsWithDate.rows;
		}),
	listGoalsOnDate: authedProcedure
		.use(logger)
		.input(
			z.object({
				active: z.number().nonnegative().lte(1).optional().default(1),
				date: z.date()
			})
		)
		.query(async ({ ctx, input }) => {
			const [active, archived] = await getGoalsOnDate(input.date, ctx.user.id);
			return input.active === 1 ? active : archived;
		}),
	add: authedProcedure
		.use(logger)
		.input(GoalSchema.omit({ id: true, orderNumber: true }))
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			assertGoalLength(input.title, GOAL_TITLE_MAX, 'Title');
			assertGoalLength(input.description, GOAL_DESCRIPTION_MAX, 'Description');
			const db = getDb();
			const now = (await configuredZoneNow(db, userId)).toISOString();
			return await db.transaction().execute(async (trx) => {
				const count = await activeGoalCount(trx, userId);
				if (count >= MAX_GOALS) {
					throw new TRPCError({
						code: 'BAD_REQUEST',
						message:
							'You have reached the maximum number of 9 goals. Delete or archive a goal first.'
					});
				}

				const orderNumber = count + 1;
				return await insertGoal(trx, userId, { ...input, orderNumber }, now);
			});
		}),
	updateGoals: authedProcedure
		.use(logger)
		.input(
			z.object({
				goals: z.array(GoalSchema.omit({ active: true }))
			})
		)
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			const db = getDb();
			const now = (await configuredZoneNow(db, userId)).toISOString();
			return await db
				.transaction()
				.execute(async (trx) => {
					const existingGoals = await trx
						.selectFrom('goals')
						.select(['id', 'orderNumber', 'active', 'title', 'description'])
						.where('userId', '=', userId)
						.execute();
					const existingById = new Map(existingGoals.map((g) => [g.id, g]));

					const updates = input.goals.filter((goal) => goal.id !== null);
					const inserts = input.goals.filter((goal) => goal.id === null);
					if (new Set(updates.map((goal) => goal.id)).size !== updates.length) {
						throw new TRPCError({ code: 'BAD_REQUEST', message: 'Goal IDs must be unique.' });
					}

					if (existingGoals.filter((g) => g.active === 1).length + inserts.length > MAX_GOALS) {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message:
								'You have reached the maximum number of 9 goals. Delete or archive a goal first.'
						});
					}

					const updateIds = new Set(updates.map((goal) => goal.id));
					for (const goal of updates) {
						const existing = existingById.get(goal.id as number);
						if (!existing || existing.active !== 1) {
							throw goalListChanged();
						}
					}
					const finalActiveOrderNumbers = [
						...existingGoals
							.filter((goal) => goal.active === 1 && !updateIds.has(goal.id))
							.map((goal) => goal.orderNumber),
						...updates.map((goal) => goal.orderNumber),
						...inserts.map((goal) => goal.orderNumber)
					];
					const sortedOrderNumbers = [...finalActiveOrderNumbers].sort((a, b) => a - b);
					if (!sortedOrderNumbers.every((orderNumber, index) => orderNumber === index + 1)) {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message: 'Active goal orderNumbers must form a contiguous 1..N permutation.'
						});
					}

					await stageGoalOrder(
						trx,
						userId,
						updates.map((goal) => goal.id as number)
					);

					const results = [];

					for (const goal of updates) {
						const existing = existingById.get(goal.id as number)!;
						if (goal.title !== existing.title.trim()) {
							assertGoalLength(goal.title, GOAL_TITLE_MAX, 'Title');
						}
						if (goal.description !== (existing.description?.trim() ?? null)) {
							assertGoalLength(goal.description, GOAL_DESCRIPTION_MAX, 'Description');
						}
						results.push(
							await trx
								.updateTable('goals')
								.set({
									orderNumber: goal.orderNumber,
									title: goal.title,
									description: goal.description,
									color: goal.color
								})
								.where('id', '=', goal.id)
								.where('userId', '=', userId)
								.execute()
						);
						await insertReorderLog(trx, goal.id as number, existing, goal.orderNumber, now);
					}

					for (const goal of inserts) {
						assertGoalLength(goal.title, GOAL_TITLE_MAX, 'Title');
						assertGoalLength(goal.description, GOAL_DESCRIPTION_MAX, 'Description');
						results.push(
							await insertGoal(
								trx,
								userId,
								{
									orderNumber: goal.orderNumber,
									title: goal.title,
									description: goal.description,
									color: goal.color
								},
								now
							)
						);
					}

					return results;
				})
				.catch((error: unknown) => {
					throw isUniqueViolation(error) ? goalListChanged() : error;
				});
		}),
	edit: authedProcedure
		.use(logger)
		.input(
			z
				.array(
					GoalSchema.pick({ title: true, description: true, color: true }).partial().extend({
						id: z.number().int().positive()
					})
				)
				.max(MAX_GOALS)
		)
		.mutation(({ ctx, input }) => {
			const userId = ctx.user.id;
			return getDb()
				.transaction()
				.execute(async (trx) => {
					for (const { id, ...fields } of input) {
						if (Object.keys(fields).length === 0) continue;
						assertGoalLength(fields.title, GOAL_TITLE_MAX, 'Title');
						assertGoalLength(fields.description, GOAL_DESCRIPTION_MAX, 'Description');
						const result = await trx
							.updateTable('goals')
							.set(fields)
							.where('id', '=', id)
							.where('userId', '=', userId)
							.where('active', '=', 1)
							.executeTakeFirst();
						if (result.numUpdatedRows === 0n) throw goalListChanged();
					}
					return trx
						.selectFrom('goals')
						.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
						.where('userId', '=', userId)
						.where('active', '=', 1)
						.orderBy('orderNumber')
						.execute();
				});
		}),
	reorder: authedProcedure
		.use(logger)
		.input(z.array(z.number().int().positive()).max(MAX_GOALS))
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			const db = getDb();
			const now = (await configuredZoneNow(db, userId)).toISOString();
			return db.transaction().execute(async (trx) => {
				const active = await trx
					.selectFrom('goals')
					.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
					.where('userId', '=', userId)
					.where('active', '=', 1)
					.execute();
				const byId = new Map(active.map((goal) => [goal.id, goal]));
				if (
					input.length !== active.length ||
					new Set(input).size !== input.length ||
					input.some((id) => !byId.has(id))
				)
					throw goalListChanged();

				const ordered = input.map((id, index) => {
					const existing = byId.get(id)!;
					return { id, existing, orderNumber: index + 1 };
				});
				const moved = ordered.filter(
					({ existing, orderNumber }) => existing.orderNumber !== orderNumber
				);
				await stageGoalOrder(
					trx,
					userId,
					moved.map(({ id }) => id)
				);
				for (const { id, existing, orderNumber } of moved) {
					await trx
						.updateTable('goals')
						.set({ orderNumber })
						.where('id', '=', id)
						.where('userId', '=', userId)
						.execute();
					await insertReorderLog(trx, id, existing, orderNumber, now);
				}
				return ordered.map(({ existing, orderNumber }) => ({ ...existing, orderNumber }));
			});
		}),
	delete: authedProcedure
		.use(logger)
		.input(z.number())
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			const db = getDb();
			const now = (await configuredZoneNow(db, userId)).toISOString();
			return await db.transaction().execute(async (trx) => {
				const goalToDelete = await trx
					.selectFrom('goals')
					.select(['id', 'active', 'orderNumber'])
					.where('id', '=', input)
					.where('userId', '=', userId)
					.executeTakeFirstOrThrow();

				const associatedOutcomeIds = (
					await trx
						.selectFrom('outcomes_intentions')
						.innerJoin('intentions', 'intentions.id', 'outcomes_intentions.intentionId')
						.select('outcomeId')
						.where('intentions.goalId', '=', input)
						.where('intentions.userId', '=', userId)
						.execute()
				).map((row) => row.outcomeId);
				associatedOutcomeIds.push(
					...(
						await trx
							.selectFrom('outcome_verdicts')
							.select('outcomeId')
							.where('goalId', '=', input)
							.execute()
					).map((row) => row.outcomeId)
				);

				const result = await trx
					.deleteFrom('goals')
					.where('id', '=', input)
					.where('userId', '=', userId)
					.execute();

				if (goalToDelete.active === 1) {
					await compactActiveGoalsAfter(trx, userId, goalToDelete.orderNumber, now);
				}

				await deleteOrphanedOutcomes(trx, associatedOutcomeIds, userId);

				return result;
			});
		}),
	archive: authedProcedure
		.use(logger)
		.input(z.number())
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			const db = getDb();
			const now = (await configuredZoneNow(db, userId)).toISOString();
			return await db.transaction().execute(async (trx) => {
				const archivedGoal = await trx
					.selectFrom('goals')
					.select(['orderNumber', 'active'])
					.where('id', '=', input)
					.where('userId', '=', userId)
					.executeTakeFirstOrThrow();
				if (archivedGoal.active === 0) {
					throw new TRPCError({
						code: 'BAD_REQUEST',
						message: 'Goal is already archived.'
					});
				}
				const archivedGoalOrder = archivedGoal.orderNumber;

				const result = await trx
					.updateTable('goals')
					.set({ active: 0, orderNumber: 0 })
					.where('id', '=', input)
					.where('userId', '=', userId)
					.execute();

				const endDate = now;
				await compactActiveGoalsAfter(trx, userId, archivedGoalOrder, endDate);

				if (result) {
					await trx
						.insertInto('goal_logs')
						.values({
							goalId: input,
							type: 'end',
							date: endDate,
							orderNumber: archivedGoalOrder
						})
						.execute();
				}

				return result;
			});
		}),
	restore: authedProcedure
		.use(logger)
		.input(z.number())
		.mutation(async ({ ctx, input }) => {
			const userId = ctx.user.id;
			const db = getDb();
			const now = (await configuredZoneNow(db, userId)).toISOString();
			return await db.transaction().execute(async (trx) => {
				const [count, restoreGoal] = await Promise.all([
					activeGoalCount(trx, userId),
					trx
						.selectFrom('goals')
						.select(['orderNumber', 'active'])
						.where('id', '=', input)
						.where('userId', '=', userId)
						.executeTakeFirstOrThrow()
				]);

				if (count >= MAX_GOALS) {
					throw new TRPCError({
						code: 'BAD_REQUEST',
						message:
							'You have reached the maximum number of 9 goals. Delete or archive a goal first.'
					});
				}

				if (restoreGoal?.active === 1) {
					throw new TRPCError({
						code: 'BAD_REQUEST',
						message: 'Goal is already active.'
					});
				}

				const restoredOrderNumber = count + 1;

				const result = await trx
					.updateTable('goals')
					.set({ active: 1, orderNumber: restoredOrderNumber })
					.where('id', '=', input)
					.where('userId', '=', userId)
					.execute();

				if (result) {
					await trx
						.insertInto('goal_logs')
						.values({
							goalId: input,
							type: 'start',
							date: now,
							orderNumber: restoredOrderNumber
						})
						.executeTakeFirst();
				}

				return result;
			});
		})
});

async function insertReorderLog(
	trx: Transaction<DB>,
	goalId: number,
	existing: { active: number; orderNumber: number },
	newOrderNumber: number,
	date: string
) {
	if (existing.active === 1 && existing.orderNumber !== newOrderNumber) {
		await trx
			.insertInto('goal_logs')
			.values({
				goalId,
				type: 'reorder',
				date,
				orderNumber: newOrderNumber
			})
			.execute();
	}
}
