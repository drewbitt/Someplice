import { createDb, getDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { seedTestUser, testContext } from '#lib/server/auth/test-helpers.js';
import { DEFAULT_USER_ID } from '#lib/types/auth.js';
import type { DB } from '#lib/types/data.js';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import type { Goal } from '../types';
import { createServerClient } from '../router.js';
import { getGoalsForDates } from './goals.js';

interface GoalResult {
	id: number | null;
}
type GoalInput = Omit<Goal, 'id' | 'orderNumber'>;

const TEST_GOAL: GoalInput = {
	active: 1, // Active
	title: 'Test Goal 1',
	description: 'A goal for testing purposes.',
	color: 'hsl(0, 0%, 50%)'
};

describe('goals', () => {
	let db: Kysely<DB>;
	const caller = createServerClient(testContext());

	beforeEach(async () => {
		setDb(createDb(':memory:'));
		db = getDb();
		await runMigrations(db);
		await seedTestUser(db);
	});

	afterEach(async () => {
		await db.destroy();
	});

	it('list goals for both active and inactive', async () => {
		const activeStates = [1, 0];
		// Loop through both active states
		for (const activeState of activeStates) {
			const added = (await caller.goals.add(TEST_GOAL)) as GoalResult;
			const id1 = Number(added.id);
			// Archive the goal to make it inactive
			if (activeState === 0) {
				await caller.goals.archive(id1);
			}

			const result = (await caller.goals.list(activeState)) as Goal[];

			expect(result).toBeInstanceOf(Array);
			expect(result.every((goal) => goal.active === activeState)).toBe(true);
			expect(result).toHaveLength(1);

			// Adjust the expectation for inactive goals
			const expectedGoal = { ...TEST_GOAL, active: activeState };

			expect(result[0]).toEqual(expect.objectContaining(expectedGoal));
		}
	});

	it('rejects duplicate goal IDs without changing the stored order or history', async () => {
		const added = await caller.goals.add(TEST_GOAL);
		const goal = (await caller.goals.list(1))[0];
		const logs = await db.selectFrom('goal_logs').selectAll().execute();
		await expect(
			caller.goals.updateGoals({
				goals: [
					{ ...goal, id: added.id!, orderNumber: 1 },
					{ ...goal, id: added.id!, orderNumber: 2 }
				]
			})
		).rejects.toMatchObject({ code: 'BAD_REQUEST' });
		expect(await caller.goals.list(1)).toEqual([goal]);
		expect(await db.selectFrom('goal_logs').selectAll().execute()).toEqual(logs);
	});

	it.each(['2026-11-01T01:55:00.000Z', '2026-11-01T01:05:00.000Z'])(
		'orders lifecycle events by ID when restored at %s',
		async (restoredAt) => {
			const { id } = await caller.goals.add(TEST_GOAL);
			await db.deleteFrom('goal_logs').where('goalId', '=', id!).execute();
			await db
				.insertInto('goal_logs')
				.values([
					{ goalId: id!, type: 'start', date: '2026-11-01T00:00:00.000Z', orderNumber: 1 },
					{ goalId: id!, type: 'end', date: '2026-11-01T01:55:00.000Z', orderNumber: null },
					{ goalId: id!, type: 'start', date: restoredAt, orderNumber: 2 }
				])
				.execute();
			const date = new Date('2026-11-01T00:00:00.000Z');
			expect(await caller.goals.listGoalsOnDate({ active: 1, date })).toMatchObject([
				{ id, orderNumber: 2 }
			]);
			expect(await caller.goals.listGoalsOnDate({ active: 0, date })).toEqual([]);
			await db
				.insertInto('goal_logs')
				.values({ goalId: id!, type: 'end', date: restoredAt, orderNumber: null })
				.execute();
			await db
				.updateTable('goals')
				.set({ active: 0, orderNumber: 0 })
				.where('id', '=', id!)
				.execute();
			expect(await caller.goals.listGoalsOnDate({ active: 1, date })).toEqual([]);
			expect(await caller.goals.listGoalsOnDate({ active: 0, date })).toMatchObject([
				{ id, orderNumber: 2 }
			]);
			expect(await caller.goals.listGoalsSortedByDate(0)).toMatchObject([
				{ id, date: restoredAt, startDate: restoredAt, endDate: '2026-11-01T01:55:00.000Z' }
			]);
		}
	);

	it('deleting the only goal of a verdict-only outcome removes the orphan day', async () => {
		const { id } = await caller.goals.add(TEST_GOAL);
		const outcome = await db
			.insertInto('outcomes')
			.values({ userId: DEFAULT_USER_ID, date: '2026-10-01', reviewed: 1 })
			.returning('id')
			.executeTakeFirstOrThrow();
		await db
			.insertInto('outcome_verdicts')
			.values({ outcomeId: outcome.id!, goalId: id!, verdict: 'enough', note: null })
			.execute();
		await caller.goals.delete(id!);
		expect(await db.selectFrom('outcomes').selectAll().execute()).toEqual([]);
	});

	it('list goals when no goals are present', async () => {
		const result = (await caller.goals.list(1)) as Goal[];

		expect(result).toBeInstanceOf(Array);
		expect(result).toHaveLength(0);
	});

	it('listGoalsSortedByDate', async () => {
		const added1 = (await caller.goals.add(TEST_GOAL)) as GoalResult;

		// Add a small delay to ensure a distinct timestamp
		await new Promise((resolve) => setTimeout(resolve, 1000));

		const added2 = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 2' })) as GoalResult;

		const result = (await caller.goals.listGoalsSortedByDate(1)) as Goal[];
		expect(result).toBeInstanceOf(Array);

		const goal1 = result.find((goal) => goal.id === Number(added1.id));
		const goal2 = result.find((goal) => goal.id === Number(added2.id));
		expect(goal1).toBeDefined();
		expect(goal2).toBeDefined();
		if (!goal1 || !goal2) {
			throw new Error('Expected both goals to be returned');
		}
		const goal1Logs = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', goal1.id)
			.execute();
		const goal2Logs = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', goal2.id)
			.execute();
		expect(goal1Logs).toHaveLength(1);
		expect(goal2Logs).toHaveLength(1);
		// compare date values
		expect(new Date(goal1Logs[0].date).getTime()).toBeLessThan(
			new Date(goal2Logs[0].date).getTime()
		);

		// Ensure they are in the right order in the array (most recent first)
		const goal1Index = result.findIndex((goal) => goal.id === goal1.id);
		const goal2Index = result.findIndex((goal) => goal.id === goal2.id);
		expect(goal2Index).toBeLessThan(goal1Index);
	});

	// TODO: improve test
	it('listGoalsOnDate for both active and inactive goals', async () => {
		// Add an active goal
		(await caller.goals.add(TEST_GOAL)) as GoalResult;

		// Get today's date
		const today = new Date();

		// Retrieve active goals for the current date
		const activeGoals = (await caller.goals.listGoalsOnDate({ active: 1, date: today })) as Goal[];

		// Retrieve inactive goals for the current date
		const inactiveGoals = (await caller.goals.listGoalsOnDate({
			active: 0,
			date: today
		})) as Goal[];

		// Check if both active and inactive goals have the correct length
		expect(activeGoals).toHaveLength(1);
		expect(inactiveGoals).toHaveLength(0);

		// Check that the goals have the expected properties
		expect(activeGoals[0]).toEqual(expect.objectContaining(TEST_GOAL));
	});

	it('add', async () => {
		const result = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		expect(result.id).toBeDefined();
		const rows = await db.selectFrom('goals').selectAll().execute();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toEqual(expect.objectContaining(TEST_GOAL));
	});

	it('add with missing fields', async () => {
		const input = { active: 1, title: '' }; // Missing 'color' field
		let error;
		try {
			(await caller.goals.add(input as GoalInput)) as GoalResult;
		} catch (e) {
			error = e;
		}
		expect(error).toBeDefined();
	});

	it('add creates a log entry', async () => {
		const added = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const id = Number(added.id);

		const logEntries = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', id)
			.execute();

		expect(logEntries).toHaveLength(1);
		expect(logEntries[0].type).toEqual('start');
	});

	it('updateGoals trims titles and rejects blank or over-length fields', async () => {
		await caller.goals.add({ ...TEST_GOAL });
		const goal = (await caller.goals.list(1))[0];
		await caller.goals.updateGoals({
			goals: [{ ...goal, title: '  Padded title  ' }]
		});
		expect((await caller.goals.list(1))[0].title).toBe('Padded title');
		for (const bad of [
			{ title: '   ' },
			{ title: 'x'.repeat(121) },
			{ description: 'x'.repeat(501) }
		]) {
			await expect(
				caller.goals.updateGoals({ goals: [{ ...goal, ...bad }] })
			).rejects.toMatchObject({ code: 'BAD_REQUEST' });
		}
	});

	it('updateGoals still saves rows stored before the length limits', async () => {
		const legacy = { title: 'x'.repeat(130), description: 'd'.repeat(600), color: 'red' };
		const [{ id }] = await db
			.insertInto('goals')
			.values({ ...legacy, userId: DEFAULT_USER_ID, active: 1, orderNumber: 1 })
			.returning('id')
			.execute();
		await caller.goals.updateGoals({
			goals: [{ id, orderNumber: 1, ...legacy }]
		});
		expect((await caller.goals.list(1))[0].title).toHaveLength(130);
	});

	it.each(['archive', 'delete'] as const)(
		'updateGoals rejects updates after another client runs %s',
		async (action) => {
			await caller.goals.add({ ...TEST_GOAL });
			const goal = (await caller.goals.list(1))[0];
			await caller.goals[action](goal.id!);
			await expect(
				caller.goals.updateGoals({ goals: [{ ...goal, title: 'Stale edit' }] })
			).rejects.toMatchObject({ code: 'CONFLICT' });
		}
	);

	it('updateGoals with multiple goals', async () => {
		// Add multiple goals
		const added1 = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const id1 = Number(added1.id);

		const added2 = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 2' })) as GoalResult;
		const id2 = Number(added2.id);

		const added3 = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 3' })) as GoalResult;
		const id3 = Number(added3.id);

		// Prepare the goals to be updated
		const goalToEdit1 = await db
			.selectFrom('goals')
			.selectAll()
			.where('id', '=', id1)
			.executeTakeFirst();
		const editedGoal1 = { ...goalToEdit1, title: 'Modified Test Goal 1' };

		const goalToEdit2 = await db
			.selectFrom('goals')
			.selectAll()
			.where('id', '=', id2)
			.executeTakeFirst();
		const editedGoal2 = { ...goalToEdit2, title: 'Modified Test Goal 2' };

		const goalToEdit3 = await db
			.selectFrom('goals')
			.selectAll()
			.where('id', '=', id3)
			.executeTakeFirst();
		const editedGoal3 = { ...goalToEdit3, title: 'Modified Test Goal 3' };

		// Call updateGoals with the updated goals
		const result = await caller.goals.updateGoals({
			goals: [editedGoal1, editedGoal2, editedGoal3] as Goal[]
		});

		expect(result).toBeInstanceOf(Array);
		expect(result).toHaveLength(3);

		// Check that the goals have been updated correctly
		const updatedGoal1 = await db
			.selectFrom('goals')
			.selectAll()
			.where('id', '=', id1)
			.executeTakeFirst();
		expect(updatedGoal1?.title).toEqual('Modified Test Goal 1');

		const updatedGoal2 = await db
			.selectFrom('goals')
			.selectAll()
			.where('id', '=', id2)
			.executeTakeFirst();
		expect(updatedGoal2?.title).toEqual('Modified Test Goal 2');

		const updatedGoal3 = await db
			.selectFrom('goals')
			.selectAll()
			.where('id', '=', id3)
			.executeTakeFirst();
		expect(updatedGoal3?.title).toEqual('Modified Test Goal 3');
	});

	it('delete', async () => {
		const added = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const id = Number(added.id);

		await caller.goals.delete(id);
		const rows = await db.selectFrom('goals').selectAll().execute();
		expect(rows).toHaveLength(0);
	});

	it('delete non-existing goal', async () => {
		const id = 99999; // Non-existing ID
		let error;
		try {
			await caller.goals.delete(id);
		} catch (e) {
			error = e;
		}
		expect(error).toBeDefined();
	});

	it('delete removes all log entries for a goal', async () => {
		const added = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const id = Number(added.id);

		await caller.goals.delete(id);

		const logEntries = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', id)
			.execute();

		expect(logEntries).toHaveLength(0);
	});

	it('archive', async () => {
		const added = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const id = Number(added.id);

		await caller.goals.archive(id);

		const rows = await db.selectFrom('goals').selectAll().execute();
		expect(rows[0].active).toEqual(0);
	});

	it('archive a non-existent goal', async () => {
		const id = 99999; // Non-existing ID
		let error;
		try {
			await caller.goals.archive(id);
		} catch (e) {
			error = e;
		}
		expect(error).toBeDefined();
	});

	it('restore', async () => {
		const added = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const id = Number(added.id);

		await caller.goals.archive(id);
		await caller.goals.restore(id);

		const rows = await db.selectFrom('goals').selectAll().execute();
		expect(rows[0].active).toEqual(1);
	});

	it('restore logs the restored orderNumber', async () => {
		const added = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const id = Number(added.id);

		await caller.goals.archive(id);
		await caller.goals.restore(id);

		const logs = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', id)
			.orderBy('id', 'asc')
			.execute();

		expect(logs).toHaveLength(3);
		expect(logs[2].type).toEqual('start');
		expect(logs[2].orderNumber).toEqual(1);
	});

	it('archive an already archived goal errors', async () => {
		const added = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const id = Number(added.id);

		await caller.goals.archive(id);

		let error;
		try {
			await caller.goals.archive(id);
		} catch (e) {
			error = e;
		}
		expect(error).toBeDefined();
	});

	it('updateGoals reordering writes reorder logs and does not trip the unique index', async () => {
		const added1 = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const added2 = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 2' })) as GoalResult;
		const added3 = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 3' })) as GoalResult;
		const id1 = Number(added1.id);
		const id2 = Number(added2.id);
		const id3 = Number(added3.id);

		const rows = await db.selectFrom('goals').selectAll().orderBy('id', 'asc').execute();
		// Swap positions 1 and 3: a permutation that only succeeds via the two-phase update
		const reordered = rows.map((row) => ({
			...row,
			orderNumber: row.orderNumber === 1 ? 3 : row.orderNumber === 3 ? 1 : 2
		}));
		await caller.goals.updateGoals({ goals: reordered as Goal[] });

		const updated = await db
			.selectFrom('goals')
			.selectAll()
			.orderBy('orderNumber', 'asc')
			.execute();
		expect(updated[0].id).toEqual(id3);
		expect(updated[2].id).toEqual(id1);

		const goal1Logs = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', id1)
			.execute();
		const goal2Logs = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', id2)
			.execute();
		const goal3Logs = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', id3)
			.execute();

		expect(goal1Logs.map((l) => l.type)).toEqual(['start', 'reorder']);
		expect(goal1Logs[1].orderNumber).toEqual(3);
		// goal2 did not move, so no reorder log
		expect(goal2Logs.map((l) => l.type)).toEqual(['start']);
		expect(goal3Logs.map((l) => l.type)).toEqual(['start', 'reorder']);
		expect(goal3Logs[1].orderNumber).toEqual(1);
	});

	it('updateGoals rejects duplicate orderNumbers for active goals', async () => {
		(await caller.goals.add(TEST_GOAL)) as GoalResult;
		(await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 2' })) as GoalResult;

		const rows = await db.selectFrom('goals').selectAll().orderBy('id', 'asc').execute();
		const duplicated = rows.map((row) => ({ ...row, orderNumber: 1 }));

		let error;
		try {
			await caller.goals.updateGoals({ goals: duplicated as Goal[] });
		} catch (e) {
			error = e;
		}
		expect(error).toBeDefined();

		// And nothing was persisted
		const after = await db.selectFrom('goals').selectAll().orderBy('id', 'asc').execute();
		expect(after[0].orderNumber).toEqual(1);
		expect(after[1].orderNumber).toEqual(2);
	});

	it('updateGoals rejects a non-contiguous orderNumber set', async () => {
		(await caller.goals.add(TEST_GOAL)) as GoalResult;
		(await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 2' })) as GoalResult;

		const rows = await db.selectFrom('goals').selectAll().orderBy('id', 'asc').execute();
		const gapped = rows.map((row, index) => ({
			...row,
			orderNumber: index === 0 ? 1 : 9
		}));

		let error: { code?: string } | undefined;
		try {
			await caller.goals.updateGoals({ goals: gapped as Goal[] });
		} catch (e) {
			error = e as { code?: string };
		}
		expect(error?.code).toEqual('BAD_REQUEST');
	});

	it('listGoalsOnDate reflects reorder logs on a later date', async () => {
		const added1 = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const added2 = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 2' })) as GoalResult;
		const id1 = Number(added1.id);
		const id2 = Number(added2.id);

		// Reorder: goal2 moves to the front
		const rows = await db.selectFrom('goals').selectAll().orderBy('id', 'asc').execute();
		const reordered = rows.map((row) => ({
			...row,
			orderNumber: row.orderNumber === 1 ? 2 : 1
		}));
		await caller.goals.updateGoals({ goals: reordered as Goal[] });

		const goalsOnDate = (await caller.goals.listGoalsOnDate({
			active: 1,
			date: new Date()
		})) as Goal[];
		expect(goalsOnDate.map((g) => g.id)).toEqual([id2, id1]);
	});

	it('delete compacts active orderNumbers and logs the shifts', async () => {
		const ids: number[] = [];
		for (let i = 1; i <= 9; i++) {
			const added = (await caller.goals.add({
				...TEST_GOAL,
				title: `Test Goal ${i}`
			})) as GoalResult;
			ids.push(Number(added.id));
		}

		// delete the 4th goal
		await caller.goals.delete(ids[3]);

		const remaining = await db
			.selectFrom('goals')
			.selectAll()
			.orderBy('orderNumber', 'asc')
			.execute();
		expect(remaining).toHaveLength(8);
		expect(remaining.map((g) => g.orderNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

		// each goal that shifted down gets a 'reorder' log with its new orderNumber
		for (const [index, id] of ids.slice(4).entries()) {
			const logs = await db
				.selectFrom('goal_logs')
				.selectAll()
				.where('goalId', '=', id)
				.orderBy('id', 'asc')
				.execute();
			expect(logs.map((l) => `${l.type}:${l.orderNumber}`)).toEqual([
				`start:${index + 5}`,
				`reorder:${index + 4}`
			]);
		}

		// a new goal takes the freed slot at the end
		const added = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 10' })) as GoalResult;
		const newGoal = await db
			.selectFrom('goals')
			.selectAll()
			.where('id', '=', Number(added.id))
			.executeTakeFirstOrThrow();
		expect(newGoal.orderNumber).toEqual(9);
	});

	it('add throws BAD_REQUEST when the goal cap is reached', async () => {
		for (let i = 1; i <= 9; i++) {
			(await caller.goals.add({ ...TEST_GOAL, title: `Test Goal ${i}` })) as GoalResult;
		}

		let error;
		try {
			await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 10' });
		} catch (e) {
			error = e;
		}
		expect(error).toBeDefined();
		expect((error as { code?: string }).code).toEqual('BAD_REQUEST');
	});

	it('archive logs reorder entries for goals shifted into the gap', async () => {
		const added1 = (await caller.goals.add(TEST_GOAL)) as GoalResult;
		const added2 = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 2' })) as GoalResult;
		const added3 = (await caller.goals.add({ ...TEST_GOAL, title: 'Test Goal 3' })) as GoalResult;
		const id1 = Number(added1.id);
		const id2 = Number(added2.id);
		const id3 = Number(added3.id);

		await caller.goals.archive(id1);

		const goal2Logs = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', id2)
			.execute();
		const goal3Logs = await db
			.selectFrom('goal_logs')
			.selectAll()
			.where('goalId', '=', id3)
			.execute();
		expect(goal2Logs.map((l) => `${l.type}:${l.orderNumber}`)).toEqual(['start:2', 'reorder:1']);
		expect(goal3Logs.map((l) => `${l.type}:${l.orderNumber}`)).toEqual(['start:3', 'reorder:2']);

		// A review after the archive sees the shifted positions, not the pre-archive ones
		const goalsOnDate = (await caller.goals.listGoalsOnDate({
			active: 1,
			date: new Date()
		})) as Goal[];
		expect(goalsOnDate.map((g) => g.id)).toEqual([id2, id3]);
	});

	it('restore a non-existent goal', async () => {
		const id = 99999; // Non-existing ID
		let error;
		try {
			await caller.goals.restore(id);
		} catch (e) {
			error = e;
		}
		expect(error).toBeDefined();
	});

	it('getGoalsForDates resolves start, reorder, and archive transitions across multiple days', async () => {
		const { id: id1 } = await caller.goals.add({ ...TEST_GOAL, title: 'Alpha' });
		const { id: id2 } = await caller.goals.add({ ...TEST_GOAL, title: 'Beta' });
		await db.deleteFrom('goal_logs').execute();
		await db
			.insertInto('goal_logs')
			.values([
				{ goalId: id1!, type: 'start', orderNumber: 1, date: '2026-10-01T10:00:00.000Z' },
				{ goalId: id2!, type: 'start', orderNumber: 2, date: '2026-10-02T10:00:00.000Z' },
				{ goalId: id1!, type: 'reorder', orderNumber: 2, date: '2026-10-03T10:00:00.000Z' },
				{ goalId: id2!, type: 'reorder', orderNumber: 1, date: '2026-10-03T10:00:00.000Z' },
				{ goalId: id1!, type: 'end', orderNumber: null, date: '2026-10-04T10:00:00.000Z' }
			])
			.execute();

		const byDate = await getGoalsForDates(
			[
				new Date('2026-10-01T00:00:00.000Z'),
				new Date('2026-10-03T00:00:00.000Z'),
				new Date('2026-10-04T00:00:00.000Z')
			],
			DEFAULT_USER_ID
		);

		expect(byDate.get('2026-10-01')?.[0].map((g) => [g.id, g.orderNumber])).toEqual([[id1, 1]]);
		expect(byDate.get('2026-10-01')?.[1]).toEqual([]);
		expect(byDate.get('2026-10-03')?.[0].map((g) => [g.id, g.orderNumber])).toEqual([
			[id2, 1],
			[id1, 2]
		]);
		expect(byDate.get('2026-10-04')?.[0].map((g) => [g.id, g.orderNumber])).toEqual([[id2, 1]]);
		expect(byDate.get('2026-10-04')?.[1].map((g) => [g.id, g.orderNumber])).toEqual([[id1, 2]]);
	});
});
