import { createDb, getDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { DEFAULT_USER_ID } from '#lib/types/auth.js';
import { DEFAULT_TEST_USER, seedTestUser } from '#lib/server/auth/test-helpers.js';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { load } from './+page.server';

const mockEvent = () =>
	({
		depends: vi.fn(),
		locals: { user: DEFAULT_TEST_USER, sessionId: null, authMode: 'none' }
	}) as unknown as Parameters<typeof load>[0];

afterEach(async () => {
	vi.useRealTimers();
	await getDb().destroy();
});

test.each(['UTC', 'America/New_York'])(
	'reviews the past day even when today already has intentions in %s',
	async (timeZone) => {
		setDb(createDb(':memory:'));
		const db = getDb();
		await runMigrations(db);
		await seedTestUser(db);
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-10-19T04:05:00.000Z'));
		await db
			.insertInto('user_settings')
			.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: timeZone })
			.execute();
		await db
			.insertInto('goals')
			.values({
				id: 1,
				userId: DEFAULT_USER_ID,
				title: 'Read',
				description: '',
				color: 'navy',
				active: 1,
				orderNumber: 1
			})
			.execute();
		await db
			.insertInto('intentions')
			.values(
				['2026-10-18', '2026-10-19'].map((date) => ({
					userId: DEFAULT_USER_ID,
					goalId: 1,
					orderNumber: 1,
					status: 'pending' as const,
					text: 'Read a chapter',
					day: date,
					date: `${date}T00:01:00.000Z`
				}))
			)
			.execute();

		const event = mockEvent();
		const data = await load(event);
		expect(data.today).toBe('2026-10-19');
		expect(data.intentions.map((row) => row.date.slice(0, 10))).toEqual(['2026-10-19']);
		expect(data.intentionsOnLatestDate.map((row) => row.date.slice(0, 10))).toEqual(['2026-10-18']);
		expect(data.hasOutstandingOutcome).toBe(true);
		expect(data.inactiveGoals).toEqual([]);
		expect(data.reviewGoals).toEqual([]);

		await db
			.insertInto('goal_logs')
			.values({
				goalId: 1,
				type: 'start',
				orderNumber: 1,
				date: '2026-10-17T00:00:00.000Z'
			})
			.execute();
		const withLogs = await load(event);
		expect(withLogs.reviewGoals.map((g) => g.id)).toEqual([1]);

		await db
			.insertInto('outcomes')
			.values({ userId: DEFAULT_USER_ID, date: '2026-10-18', reviewed: 1 })
			.execute();
		const reviewed = await load(event);
		expect(reviewed.hasOutstandingOutcome).toBe(false);
		expect(reviewed.reviewGoals).toEqual([]);
	}
);

test.each([
	[
		'America/New_York',
		'2026-03-09T03:30:00.000Z',
		'2026-03-08',
		['2026-03-05', '2026-03-06', '2026-03-07']
	],
	[
		'America/New_York',
		'2026-11-02T04:30:00.000Z',
		'2026-11-01',
		['2026-10-29', '2026-10-30', '2026-10-31']
	],
	['UTC', '2026-11-02T04:30:00.000Z', '2026-11-02', ['2026-10-30', '2026-10-31', '2026-11-01']]
] as const)(
	'loads exactly three prior calendar days in %s at %s',
	async (timeZone, instant, today, expectedDays) => {
		setDb(createDb(':memory:'));
		const db = getDb();
		await runMigrations(db);
		await seedTestUser(db);
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(instant));
		await db
			.insertInto('user_settings')
			.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: timeZone })
			.execute();
		await db
			.insertInto('goals')
			.values({
				id: 1,
				userId: DEFAULT_USER_ID,
				title: 'Read',
				description: '',
				color: 'navy',
				active: 1,
				orderNumber: 1
			})
			.execute();
		const tooOld = new Date(`${expectedDays[0]}T00:00:00.000Z`);
		tooOld.setUTCDate(tooOld.getUTCDate() - 1);
		const dates = [
			tooOld.toISOString(),
			...expectedDays.map(
				(day, index) => `${day}T${index === 2 ? '23:59:59.999' : '00:00:00.000'}Z`
			),
			`${today}T00:00:00.000Z`
		];
		await db
			.insertInto('intentions')
			.values(
				dates.map((date, index) => ({
					userId: DEFAULT_USER_ID,
					goalId: 1,
					orderNumber: 1,
					status: (['pending', 'pending', 'not_today', 'done', 'pending'] as const)[index],
					text: `Task ${index}`,
					day: date.slice(0, 10),
					date
				}))
			)
			.execute();
		const event = mockEvent();
		const data = await load(event);
		expect(data.today).toBe(today);
		expect(data.recentIntentions.map((i) => i.date.slice(0, 10)).sort()).toEqual([...expectedDays]);
		expect(data.recentIntentions.map((i) => i.status).sort()).toEqual([
			'done',
			'not_today',
			'pending'
		]);
		await db
			.updateTable('intentions')
			.set({ status: 'done' })
			.where('text', '=', 'Task 2')
			.execute();
		expect((await load(event)).recentIntentions.find((i) => i.text === 'Task 2')?.status).toBe(
			'done'
		);
	}
);

test('returns saved drafts without auto-inserting them into today intentions', async () => {
	setDb(createDb(':memory:'));
	const db = getDb();
	await runMigrations(db);
	await seedTestUser(db);
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-10-20T12:00:00.000Z'));
	await db
		.insertInto('goals')
		.values({
			id: 1,
			userId: DEFAULT_USER_ID,
			title: 'Ship',
			description: '',
			color: 'navy',
			active: 1,
			orderNumber: 1
		})
		.execute();
	await db
		.insertInto('intention_drafts')
		.values({
			userId: DEFAULT_USER_ID,
			goalId: 1,
			orderNumber: 1,
			text: 'Draft task for tomorrow',
			subIntentionQualifier: 'a',
			createdAt: '2026-10-19T23:00:00.000Z',
			updatedAt: '2026-10-19T23:00:00.000Z'
		})
		.execute();

	const event = mockEvent();
	const emptyDay = await load(event);
	expect(emptyDay.intentions).toEqual([]);
	expect(emptyDay.drafts).toMatchObject([
		{
			goalId: 1,
			orderNumber: 1,
			text: 'Draft task for tomorrow',
			subIntentionQualifier: 'a'
		}
	]);

	await db
		.insertInto('intentions')
		.values({
			userId: DEFAULT_USER_ID,
			goalId: 1,
			orderNumber: 1,
			status: 'pending',
			text: 'Already set today',
			day: '2026-10-20',
			date: '2026-10-20T12:00:00.000Z'
		})
		.execute();

	const setDay = await load(event);
	expect(setDay.intentions.map((i) => i.text)).toEqual(['Already set today']);
	expect(setDay.drafts).toHaveLength(1);
	expect(setDay.drafts[0].text).toBe('Draft task for tomorrow');
});
