import { createDb, getDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { createServerClient } from '#lib/orpc/router.js';
import type { DB } from '#lib/types/data.js';
import { DEFAULT_USER_ID } from '#lib/types/auth.js';
import { DEFAULT_TEST_USER, seedTestUser, testContext } from '#lib/server/auth/test-helpers.js';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { load } from './+page.server';

const event = {
	depends: vi.fn(),
	locals: { user: DEFAULT_TEST_USER, sessionId: null, authMode: 'none' }
} as unknown as Parameters<typeof load>[0];

describe('Journey server load', () => {
	let db: Kysely<DB>;

	beforeEach(async () => {
		setDb(createDb(':memory:'));
		db = getDb();
		await runMigrations(db);
		await seedTestUser(db);
		vi.useFakeTimers({ toFake: ['Date'] });
	});

	afterEach(async () => {
		vi.useRealTimers();
		await db.destroy();
	});

	it.each([
		['Pacific/Kiritimati', '2026-10-04T15:00:00.000Z', '2026-10-05', '2026-10-04'],
		['America/Los_Angeles', '2026-10-04T03:00:00.000Z', '2026-10-03', '2026-10-02']
	])(
		'loads outcome and milestone days without intentions in %s',
		async (timeZone, instant, today, previousDay) => {
			vi.setSystemTime(new Date(instant));
			await db
				.insertInto('user_settings')
				.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: timeZone })
				.execute();
			const goal = await db
				.insertInto('goals')
				.values({
					userId: DEFAULT_USER_ID,
					active: 1,
					title: 'Goal',
					description: '',
					color: 'hsl(0, 0%, 50%)',
					orderNumber: 1
				})
				.returning('id')
				.executeTakeFirstOrThrow();
			if (goal.id === null) throw new Error('Goal insert did not return an id');
			await db
				.insertInto('outcomes')
				.values([
					{ userId: DEFAULT_USER_ID, date: today, reviewed: 1 },
					{ userId: DEFAULT_USER_ID, date: previousDay, reviewed: 1 }
				])
				.execute();
			await db
				.insertInto('priorities')
				.values({
					goalId: goal.id,
					text: 'Completed milestone',
					description: null,
					checkInDate: null,
					createdAt: `${today}T00:00:00.000Z`,
					completedAt: `${today}T00:30:00.000Z`,
					reflection: null
				})
				.execute();

			const data = await load(event);

			expect(data.intentionsByDate).toEqual({});
			expect(data.outcomes.map((outcome) => outcome.date)).toEqual([today, previousDay]);
			expect(data.completedPriorities.map((priority) => priority.text)).toEqual([
				'Completed milestone'
			]);
			expect(data.oldestLoadedDate).toBe(previousDay);
			expect(Object.keys(data.goalsByDate)).toEqual([today, previousDay]);
		}
	);

	it.each([
		['Pacific/Kiritimati', '2026-10-04T15:00:00.000Z', '2026-10-05'],
		['America/Los_Angeles', '2026-10-04T03:00:00.000Z', '2026-10-03']
	])('anchors an empty journey to today in %s', async (timeZone, instant, today) => {
		vi.setSystemTime(new Date(instant));
		await db
			.insertInto('user_settings')
			.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: timeZone })
			.execute();

		const data = await load(event);

		expect(data.outcomes).toEqual([]);
		expect(data.completedPriorities).toEqual([]);
		expect(data.oldestLoadedDate).toBe(today);
	});

	it('bounds history without intentions to the newest 15 distinct days', async () => {
		vi.setSystemTime(new Date('2026-10-20T12:00:00.000Z'));
		await db
			.insertInto('user_settings')
			.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: 'UTC' })
			.execute();
		await db
			.insertInto('outcomes')
			.values(
				Array.from({ length: 20 }, (_, day) => ({
					userId: DEFAULT_USER_ID,
					date: `2026-10-${String(day + 1).padStart(2, '0')}`,
					reviewed: 1
				}))
			)
			.execute();

		const data = await load(event);

		expect(data.outcomes).toHaveLength(15);
		expect(data.outcomes[0].date).toBe('2026-10-20');
		expect(data.outcomes.at(-1)?.date).toBe('2026-10-06');
		expect(data.oldestLoadedDate).toBe('2026-10-06');

		const caller = createServerClient(testContext());
		const older = await caller.journey.page({ before: data.oldestLoadedDate });
		expect(older.window.outcomes.map((outcome) => outcome.date)).toEqual([
			'2026-10-05',
			'2026-10-04',
			'2026-10-03',
			'2026-10-02',
			'2026-10-01'
		]);
		expect(older.oldestLoadedDate).toBe('2026-10-01');
		const exhausted = await caller.journey.page({ before: older.oldestLoadedDate });
		expect(exhausted.hasMore).toBe(false);
		expect(exhausted.window.outcomes).toEqual([]);
	});

	it('pages completed focus work by its starting day even without intentions or outcomes', async () => {
		vi.setSystemTime(new Date('2026-10-20T12:00:00.000Z'));
		await db
			.insertInto('user_settings')
			.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: 'UTC' })
			.execute();
		await db
			.insertInto('outcomes')
			.values(
				Array.from({ length: 15 }, (_, index) => ({
					userId: DEFAULT_USER_ID,
					date: `2026-10-${String(index + 5).padStart(2, '0')}`,
					reviewed: 1
				}))
			)
			.execute();
		const work = {
			id: 'saved',
			userId: DEFAULT_USER_ID,
			day: '2026-10-03',
			kind: 'hourglass',
			status: 'completed',
			plannedSeconds: 1200,
			elapsedSeconds: 360,
			startedAt: 1_000,
			endedAt: 361_000,
			intentionText: 'Former intention'
		} as const;
		await db
			.insertInto('focus_sessions')
			.values([
				work,
				{ ...work, id: 'rest', kind: 'break', day: '2026-10-20' },
				{ ...work, id: 'interrupted', status: 'cancelled', day: '2026-10-04' }
			])
			.execute();

		const first = await load(event);
		expect(first.hasMore).toBe(true);
		expect(first.focusByDate).toEqual({});
		const older = await createServerClient(testContext()).journey.page({
			before: first.oldestLoadedDate
		});
		expect(older.hasMore).toBe(false);
		expect(older.oldestLoadedDate).toBe('2026-10-03');
		expect(older.window.focusByDate).toEqual({
			'2026-10-03': [
				{
					id: 'saved',
					kind: 'hourglass',
					goalId: null,
					intentionText: 'Former intention',
					elapsedSeconds: 360
				}
			]
		});
	});

	it('includes archived goals referenced only by verdicts or completed priorities', async () => {
		vi.setSystemTime(new Date('2026-10-20T12:00:00.000Z'));
		await db
			.insertInto('user_settings')
			.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: 'UTC' })
			.execute();
		const date = '2026-10-19';
		const goalIds: number[] = [];
		for (const [index, title] of ['Reviewed goal', 'Milestone goal', 'Unrelated goal'].entries()) {
			const goal = await db
				.insertInto('goals')
				.values({
					userId: DEFAULT_USER_ID,
					active: 0,
					title,
					description: null,
					color: 'navy',
					orderNumber: 0
				})
				.returning('id')
				.executeTakeFirstOrThrow();
			if (goal.id === null) throw new Error('Goal insert did not return an id');
			goalIds.push(goal.id);
			await db
				.insertInto('goal_logs')
				.values([
					{
						goalId: goal.id,
						type: 'start',
						orderNumber: index + 1,
						date: '2026-10-18T12:00:00.000Z'
					},
					{ goalId: goal.id, type: 'end', orderNumber: index + 1, date: `${date}T12:00:00.000Z` }
				])
				.execute();
		}
		const outcome = await db
			.insertInto('outcomes')
			.values({ userId: DEFAULT_USER_ID, date, reviewed: 1 })
			.returning('id')
			.executeTakeFirstOrThrow();
		if (outcome.id === null) throw new Error('Outcome insert did not return an id');
		await db
			.insertInto('outcome_verdicts')
			.values({ outcomeId: outcome.id, goalId: goalIds[0], verdict: 'enough', note: null })
			.execute();
		await db
			.insertInto('priorities')
			.values({
				goalId: goalIds[1],
				text: 'Finished',
				createdAt: `${date}T00:00:00.000Z`,
				completedAt: `${date}T10:00:00.000Z`
			})
			.execute();

		const data = await load(event);

		expect(data.intentionsByDate).toEqual({});
		expect(data.goalsByDate[date].map((goal) => [goal.id, goal.orderNumber, goal.active])).toEqual([
			[goalIds[0], 1, 0],
			[goalIds[1], 2, 0]
		]);
	});
});
