import { logger } from '#lib/trpc/middleware/logger.js';
import { procedure, t } from '#lib/trpc/t.js';
import { getDb } from '#lib/db/db.js';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Transaction } from 'kysely';
import type { DB } from '#lib/types/data.js';
import type { Goal } from '../types';
import { configuredZoneNow, deleteOrphanedOutcomes, isUniqueViolation } from '#lib/db/queries.js';
import { adjustToUTCStartAndEndOfDay } from '#lib/utils/index.js';
import { TRPCError } from '@trpc/server';

const MAX_GOALS = 9;

async function activeGoalCount(trx: Transaction<DB>): Promise<number> {
	const result = await trx
		.selectFrom('goals')
		.select((eb) => eb.fn.countAll().as('count'))
		.where('active', '=', 1)
		.executeTakeFirstOrThrow();
	return Number(result.count);
}

/**
 * Insert a goal as active and write its 'start' goal_log.
 */
async function insertGoal(trx: Transaction<DB>, goal: Omit<Goal, 'id' | 'active'>, now: string) {
	const result = await trx
		.insertInto('goals')
		.values({ ...goal, active: 1 })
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

/**
 * Shift every active goal positioned after `orderNumber` down by one and log
 * each shift, closing the gap left by a deleted or archived goal.
 */
async function compactActiveGoalsAfter(trx: Transaction<DB>, orderNumber: number, now: string) {
	const goalsToUpdate = await trx
		.selectFrom('goals')
		.selectAll()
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

// Length limits live outside GoalSchema because updateGoals re-submits every
// active goal: stored rows that predate the limits must not wedge saves. They
// are enforced on create and on values that actually changed.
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

export async function getGoalsOnDate(date: Date): Promise<[Goal[], Goal[]]> {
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
		ORDER BY orderNumber ASC
	`.execute(getDb());
	const active: Goal[] = [];
	const archived: Goal[] = [];
	for (const { historyType, ...goal } of rows) {
		(historyType === 'start' ? active : archived).push(goal);
	}
	return [active, archived];
}

// A partial unique index enforces active order numbers. Park the rows outside
// the live range while applying a permutation in the same transaction.
async function stageGoalOrder(trx: Transaction<DB>, ids: number[]) {
	if (ids.length === 0) return;
	await trx
		.updateTable('goals')
		.set({
			orderNumber: sql`"orderNumber" + ((SELECT COALESCE(MAX("orderNumber"), 0) FROM "goals") + 1)`
		})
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
	/**
	 * Return a list of goals either active or inactive.
	 * @param input - 0 (false) or 1 (true) to return inactive or active goals respectively.
	 * @returns An array of `Goal` objects.
	 */
	list: procedure
		.use(logger)
		.input(z.number().nonnegative().lte(1).optional().default(1))
		.query<Goal[]>(
			async ({ input }) =>
				await getDb()
					.selectFrom('goals')
					.selectAll()
					.orderBy('orderNumber', 'asc')
					.where('active', '=', input)
					.execute()
		),
	/**
	 * Return goals sorted by their date they were started or stopped (the last/latest date in goal_logs).
	 * @param input - 0 (false) or 1 (true) to return inactive or active goals respectively.
	 * @returns An array of `Goal` objects.
	 */
	listGoalsSortedByDate: procedure
		.use(logger)
		.input(z.number().nonnegative().lte(1).optional().default(1))
		.query<Goal[]>(async ({ input }) => {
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
	/**
	 * Return goals as they were on a specific date.
	 * @param input.active - 0 (false) or 1 (true) to return inactive or active goals respectively.
	 * @param input.date - Date to return goals as they were on.
	 * @returns An array of `Goal` objects.
	 */
	listGoalsOnDate: procedure
		.use(logger)
		.input(
			z.object({
				active: z.number().nonnegative().lte(1).optional().default(1),
				date: z.date()
			})
		)
		.query(async ({ input }) => {
			const [active, archived] = await getGoalsOnDate(input.date);
			return input.active === 1 ? active : archived;
		}),
	/**
	 * Add a new goal to the database.
	 * @param input - Goal to add, omitting `id` and `orderNumber`.
	 * @throws {NoResultError} - if there was a problem inserting the goal.
	 * @throws {Error} - if the maximum number of goals was reached.
	 * @returns An object containing the `id` of the goal inserted.
	 */
	add: procedure
		.use(logger)
		.input(GoalSchema.omit({ id: true, orderNumber: true }))
		.mutation(async ({ input }) => {
			assertGoalLength(input.title, GOAL_TITLE_MAX, 'Title');
			assertGoalLength(input.description, GOAL_DESCRIPTION_MAX, 'Description');
			const now = (await configuredZoneNow()).toISOString();
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					const count = await activeGoalCount(trx);
					if (count >= MAX_GOALS) {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message:
								'You have reached the maximum number of 9 goals. Delete or archive a goal first.'
						});
					}

					const orderNumber = count + 1;

					// added goals are always active; archive/restore manage `active` elsewhere
					return await insertGoal(trx, { ...input, orderNumber }, now);
				});
		}),
	/**
	 * Update all goals in the database with an array of `Goal` objects.
	 * @param input.goals - Array of `Goal` objects to update.
	 * @returns An array of now current `Goal` objects.
	 */
	updateGoals: procedure
		.use(logger)
		.input(
			z.object({
				// `active` is lifecycle-managed via archive/restore and is not editable here
				goals: z.array(GoalSchema.omit({ active: true }))
			})
		)
		.mutation(async ({ input }) => {
			const now = (await configuredZoneNow()).toISOString();
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					const existingGoals = await trx
						.selectFrom('goals')
						.select(['id', 'orderNumber', 'active', 'title', 'description'])
						.execute();
					const existingById = new Map(existingGoals.map((g) => [g.id, g]));

					const updates = input.goals.filter((goal) => goal.id !== null);
					const inserts = input.goals.filter((goal) => goal.id === null);
					if (new Set(updates.map((goal) => goal.id)).size !== updates.length) {
						throw new TRPCError({ code: 'BAD_REQUEST', message: 'Goal IDs must be unique.' });
					}

					// New goals are always active; reject payloads that would exceed the goal cap
					if (existingGoals.filter((g) => g.active === 1).length + inserts.length > MAX_GOALS) {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message:
								'You have reached the maximum number of 9 goals. Delete or archive a goal first.'
						});
					}

					// orderNumbers across active goals must remain a contiguous 1..N
					// permutation: the editor's "N)" syntax and listGoalsOnDate's replayed
					// ordering both assume it, and gaps/duplicates/out-of-range values
					// otherwise only fail later at the unique index or not at all.
					const updateIds = new Set(updates.map((goal) => goal.id));

					// A submitted update id that is missing or archived on the server
					// means this tab's list is stale — reject before ordering validation,
					// since an archived earlier goal already shifted server positions.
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
	// The editor does not own order or another tab's untouched fields.
	edit: procedure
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
		.mutation(({ input }) =>
			getDb()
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
							.where('active', '=', 1)
							.executeTakeFirst();
						if (result.numUpdatedRows === 0n) throw goalListChanged();
					}
					return trx
						.selectFrom('goals')
						.selectAll()
						.where('active', '=', 1)
						.orderBy('orderNumber')
						.execute();
				})
		),

	reorder: procedure
		.use(logger)
		.input(z.array(z.number().int().positive()).max(MAX_GOALS))
		.mutation(async ({ input }) => {
			const now = (await configuredZoneNow()).toISOString();
			return getDb()
				.transaction()
				.execute(async (trx) => {
					const active = await trx
						.selectFrom('goals')
						.selectAll()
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
						moved.map(({ id }) => id)
					);
					for (const { id, existing, orderNumber } of moved) {
						await trx.updateTable('goals').set({ orderNumber }).where('id', '=', id).execute();
						await insertReorderLog(trx, id, existing, orderNumber, now);
					}
					return ordered.map(({ existing, orderNumber }) => ({ ...existing, orderNumber }));
				});
		}),
	/**
	 * Delete a goal by its `id`.
	 * Handles deleting associated intentions and outcomes.
	 * @param input - `id` of the goal to delete.
	 * @throws {NoResultError} If no goal with the provided `id` exists in the database.
	 * @returns A `DeleteResult` object.
	 */
	delete: procedure
		.use(logger)
		.input(z.number())
		.mutation(async ({ input }) => {
			const now = (await configuredZoneNow()).toISOString();
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					// Check if goal exists and capture its position for gap compaction
					const goalToDelete = await trx
						.selectFrom('goals')
						.select(['id', 'active', 'orderNumber'])
						.where('id', '=', input)
						.executeTakeFirstOrThrow();

					// Collect the outcomeIds linked to this goal's intentions before deleting;
					// the intentions / outcomes_intentions / goal_logs rows cascade away with the goal
					const associatedOutcomeIds = (
						await trx
							.selectFrom('outcomes_intentions')
							.innerJoin('intentions', 'intentions.id', 'outcomes_intentions.intentionId')
							.select('outcomeId')
							.where('intentions.goalId', '=', input)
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

					const result = await trx.deleteFrom('goals').where('id', '=', input).execute();

					// close the gap left by an active goal and log each shift, mirroring archive
					if (goalToDelete.active === 1) {
						await compactActiveGoalsAfter(trx, goalToDelete.orderNumber, now);
					}

					await deleteOrphanedOutcomes(trx, associatedOutcomeIds);

					return result;
				});
		}),
	/**
	 * Archive a goal by its `id`.
	 * @param input - `id` of the goal to archive.
	 * @throws {NoResultError} If no goal with the provided `id` exists in the database.
	 * @throws {Error} If the goal is already archived.
	 * @returns An `UpdateResult` object.
	 */
	archive: procedure
		.use(logger)
		.input(z.number())
		.mutation(async ({ input }) => {
			const now = (await configuredZoneNow()).toISOString();
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					// find the orderNumber of the goal that is to be archived
					const archivedGoal = await trx
						.selectFrom('goals')
						.select(['orderNumber', 'active'])
						.where('id', '=', input)
						.executeTakeFirstOrThrow();
					if (archivedGoal.active === 0) {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message: 'Goal is already archived.'
						});
					}
					const archivedGoalOrder = archivedGoal.orderNumber;

					// set the archived goal as inactive and set orderNumber to 0
					const result = await trx
						.updateTable('goals')
						.set({ active: 0, orderNumber: 0 })
						.where('id', '=', input)
						.execute();

					const endDate = now;

					// close the gap and log each shift so historical queries see post-archive positions
					await compactActiveGoalsAfter(trx, archivedGoalOrder, endDate);

					// Update the goal_logs when a goal is archived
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
	/**
	 * Restore a goal by its `id`.
	 * @param input - `id` of the goal to restore.
	 * @returns An `UpdateResult` object.
	 * @throws {NoResultError} If no goal with the provided `id` exists in the database.
	 * @throws {Error} If the maximum number of goals has been reached.
	 * @throws {Error} If the goal is already active.
	 */
	restore: procedure
		.use(logger)
		.input(z.number())
		.mutation(async ({ input }) => {
			const now = (await configuredZoneNow()).toISOString();
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					const [count, restoreGoal] = await Promise.all([
						activeGoalCount(trx),
						trx
							.selectFrom('goals')
							.select(['orderNumber', 'active'])
							.where('id', '=', input)
							.executeTakeFirstOrThrow()
					]);

					// Can't restore if the active goal cap is reached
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

					// Set the restored goal as active, with orderNumber as maxOrderNumber + 1
					const result = await trx
						.updateTable('goals')
						.set({ active: 1, orderNumber: restoredOrderNumber })
						.where('id', '=', input)
						.execute();

					// Log the start of the goal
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

/**
 * Write a 'reorder' goal_log when an active goal's orderNumber changed.
 * Archived goals are not logged: their position comes from the 'end' log.
 */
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
