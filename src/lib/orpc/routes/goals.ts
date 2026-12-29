import { authed } from '#lib/orpc/base.js';
import { getDb } from '#lib/db/db.js';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Transaction } from 'kysely';
import type { DB } from '#lib/types/data.js';
import { DEFAULT_USER_ID, type UserId } from '#lib/types/auth.js';
import type { Goal } from '../types';
import { configuredZoneNow, deleteOrphanedOutcomes } from '#lib/db/queries.js';
import { adjustToUTCStartAndEndOfDay } from '#lib/utils/index.js';
import { ORPCError } from '@orpc/server';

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
		throw new ORPCError('BAD_REQUEST', {
			message: label + ' is limited to ' + max + ' characters.'
		});
	}
};

export async function getGoalsOnDate(
	date: Date,
	userId: UserId = DEFAULT_USER_ID
): Promise<[Goal[], Goal[]]> {
	const dayKey = date.toISOString().slice(0, 10);
	const byDate = await getGoalsForDates([date], userId);
	return byDate.get(dayKey) ?? [[], []];
}

export async function getGoalsForDates(
	dates: Date[],
	userId: UserId = DEFAULT_USER_ID
): Promise<Map<string, [Goal[], Goal[]]>> {
	const result = new Map<string, [Goal[], Goal[]]>();
	if (dates.length === 0) return result;

	const cutoffs = new Map<string, string>();
	let maxCutoff = '';
	for (const date of dates) {
		const dayKey = date.toISOString().slice(0, 10);
		if (cutoffs.has(dayKey)) continue;
		const cutoff = adjustToUTCStartAndEndOfDay(date, date).endDate.toISOString();
		cutoffs.set(dayKey, cutoff);
		if (cutoff > maxCutoff) maxCutoff = cutoff;
	}

	const db = getDb();
	const [userGoals, logs] = await Promise.all([
		db
			.selectFrom('goals')
			.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
			.where('userId', '=', userId)
			.execute(),
		db
			.selectFrom('goal_logs')
			.innerJoin('goals', 'goals.id', 'goal_logs.goalId')
			.select([
				'goal_logs.id',
				'goal_logs.goalId',
				'goal_logs.orderNumber',
				'goal_logs.type',
				'goal_logs.date'
			])
			.where('goals.userId', '=', userId)
			.where('goal_logs.date', '<=', maxCutoff)
			.orderBy('goal_logs.id', 'desc')
			.execute()
	]);

	if (userGoals.every((g) => g.id === null)) {
		for (const dayKey of cutoffs.keys()) {
			result.set(dayKey, [[], []]);
		}
		return result;
	}

	const logsByGoal = Map.groupBy(logs, (log) => log.goalId);

	for (const [dayKey, cutoff] of cutoffs) {
		const active: (Goal & { date: string })[] = [];
		const archived: (Goal & { date: string })[] = [];
		for (const goal of userGoals) {
			if (goal.id === null) continue;
			const goalLogs = logsByGoal.get(goal.id);
			if (!goalLogs) continue;
			const statusLog = goalLogs.find(
				(log) => log.date <= cutoff && (log.type === 'start' || log.type === 'end')
			);
			if (!statusLog) continue;
			const orderLog = goalLogs.find((log) => log.date <= cutoff && log.orderNumber !== null);
			const entry = {
				id: goal.id,
				active: goal.active,
				title: goal.title,
				description: goal.description,
				color: goal.color,
				orderNumber: orderLog?.orderNumber ?? goal.orderNumber,
				date: statusLog.date
			};
			(statusLog.type === 'start' ? active : archived).push(entry);
		}
		active.sort((a, b) => a.orderNumber - b.orderNumber);
		archived.sort((a, b) => a.orderNumber - b.orderNumber);
		result.set(dayKey, [active, archived]);
	}

	return result;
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
	return new ORPCError('CONFLICT', { message: 'The goal list changed. Refresh and try again.' });
}

export const goals = {
	list: authed
		.route({ method: 'GET' })
		.input(z.number().nonnegative().lte(1).optional().default(1))
		.handler(
			async ({ context, input }) =>
				await getDb()
					.selectFrom('goals')
					.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
					.where('userId', '=', context.user.id)
					.where('active', '=', input)
					.orderBy('orderNumber', 'asc')
					.execute()
		),
	listGoalsSortedByDate: authed
		.input(z.number().nonnegative().lte(1).optional().default(1))
		.handler(async ({ context, input }) => {
			const goalsWithDate = await sql<
				Goal & { date?: string | null; startDate?: string | null; endDate?: string | null }
			>`
				WITH ranked_logs AS (
					SELECT
						gl.goalId,
						gl.orderNumber,
						gl.type,
						gl.date,
						CASE WHEN gl.orderNumber IS NOT NULL THEN
							ROW_NUMBER() OVER (
								PARTITION BY gl.goalId, CASE WHEN gl.orderNumber IS NOT NULL THEN 1 ELSE 0 END
								ORDER BY gl.id DESC
							)
						END AS rn_order,
						CASE WHEN gl.type IN ('start', 'end') THEN
							ROW_NUMBER() OVER (
								PARTITION BY gl.goalId, CASE WHEN gl.type IN ('start', 'end') THEN 1 ELSE 0 END
								ORDER BY gl.id DESC
							)
						END AS rn_lifecycle
					FROM goal_logs gl
					INNER JOIN goals g ON g.id = gl.goalId
					WHERE g.userId = ${context.user.id}
						AND g.active = ${input}
				),
				agg AS (
					SELECT
						goalId,
						MAX(CASE WHEN rn_order = 1 THEN orderNumber END) AS latestOrderNumber,
						MAX(CASE WHEN rn_lifecycle = 1 THEN date END) AS date,
						MAX(CASE WHEN type = 'start' THEN date END) AS startDate,
						MAX(CASE WHEN type = 'end' THEN date END) AS endDate,
						MAX(CASE WHEN type IN ('start', 'end') THEN 1 ELSE 0 END) AS hasLifecycle
					FROM ranked_logs
					GROUP BY goalId
				)
				SELECT
					goals.id,
					goals.active,
					COALESCE(agg.latestOrderNumber, goals.orderNumber) AS orderNumber,
					goals.title,
					goals.description,
					goals.color,
					agg.date,
					agg.startDate,
					agg.endDate
				FROM goals
				INNER JOIN agg ON agg.goalId = goals.id
				WHERE goals.userId = ${context.user.id}
					AND goals.active = ${input}
					AND agg.hasLifecycle = 1
				ORDER BY agg.date DESC, orderNumber ASC, goals.id DESC
			`.execute(getDb());

			return goalsWithDate.rows;
		}),
	listGoalsOnDate: authed
		.input(
			z.object({
				active: z.number().nonnegative().lte(1).optional().default(1),
				date: z.date()
			})
		)
		.handler(async ({ context, input }) => {
			const [active, archived] = await getGoalsOnDate(input.date, context.user.id);
			return input.active === 1 ? active : archived;
		}),
	add: authed
		.input(GoalSchema.omit({ id: true, orderNumber: true }))
		.handler(async ({ context, input }) => {
			const userId = context.user.id;
			assertGoalLength(input.title, GOAL_TITLE_MAX, 'Title');
			assertGoalLength(input.description, GOAL_DESCRIPTION_MAX, 'Description');
			const db = getDb();
			const now = (await configuredZoneNow(db, userId)).toISOString();
			return await db.transaction().execute(async (trx) => {
				const count = await activeGoalCount(trx, userId);
				if (count >= MAX_GOALS) {
					throw new ORPCError('BAD_REQUEST', {
						message:
							'You have reached the maximum number of 9 goals. Delete or archive a goal first.'
					});
				}

				const orderNumber = count + 1;
				return await insertGoal(trx, userId, { ...input, orderNumber }, now);
			});
		}),
	edit: authed
		.input(
			z
				.array(
					GoalSchema.pick({ title: true, description: true, color: true }).partial().extend({
						id: z.number().int().positive()
					})
				)
				.max(MAX_GOALS)
		)
		.handler(({ context, input }) => {
			const userId = context.user.id;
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
	reorder: authed
		.input(z.array(z.number().int().positive()).max(MAX_GOALS))
		.handler(async ({ context, input }) => {
			const userId = context.user.id;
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
	delete: authed.input(z.number()).handler(async ({ context, input }) => {
		const userId = context.user.id;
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
					.selectFrom('outcomes')
					.select('id')
					.where('userId', '=', userId)
					.where('id', 'is not', null)
					.where((eb) =>
						eb.or([
							eb.exists(
								eb
									.selectFrom('intentions')
									.select('intentions.id')
									.where('intentions.userId', '=', userId)
									.where('intentions.goalId', '=', input)
									.whereRef('intentions.day', '=', 'outcomes.date')
							),
							eb.exists(
								eb
									.selectFrom('outcome_verdicts')
									.select('outcome_verdicts.outcomeId')
									.where('outcome_verdicts.goalId', '=', input)
									.whereRef('outcome_verdicts.outcomeId', '=', 'outcomes.id')
							)
						])
					)
					.execute()
			).flatMap((row) => (row.id === null ? [] : [row.id]));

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
	archive: authed.input(z.number()).handler(async ({ context, input }) => {
		const userId = context.user.id;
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
				throw new ORPCError('BAD_REQUEST', { message: 'Goal is already archived.' });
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
	restore: authed.input(z.number()).handler(async ({ context, input }) => {
		const userId = context.user.id;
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
				throw new ORPCError('BAD_REQUEST', {
					message: 'You have reached the maximum number of 9 goals. Delete or archive a goal first.'
				});
			}

			if (restoreGoal?.active === 1) {
				throw new ORPCError('BAD_REQUEST', { message: 'Goal is already active.' });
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
};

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
