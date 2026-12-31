import { createDb, getDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { seedTestUser, testContext } from '#lib/server/auth/test-helpers.js';
import { DEFAULT_USER_ID } from '#lib/types/auth.js';
import type { DB } from '#lib/types/data.js';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import type { Outcome } from '../types';
import { createServerClient } from '../router.js';

const TEST_GOAL = {
	userId: DEFAULT_USER_ID,
	active: 1,
	title: 'Test Goal',
	description: 'A goal for testing purposes.',
	color: 'hsl(0, 0%, 50%)',
	orderNumber: 1
};

const TEST_INTENTION = {
	userId: DEFAULT_USER_ID,
	goalId: 1,
	orderNumber: 1,
	status: 'pending' as const,
	text: 'Test intention',
	subIntentionQualifier: null,
	day: new Date().toISOString().slice(0, 10),
	date: new Date().toISOString()
};

describe('outcomes', () => {
	let db: Kysely<DB>;
	const caller = createServerClient(testContext());

	beforeEach(async () => {
		setDb(createDb(':memory:'));
		db = getDb();
		await runMigrations(db);
		await seedTestUser(db);

		await db.insertInto('goals').values(TEST_GOAL).execute();
		await db.insertInto('intentions').values(TEST_INTENTION).execute();
	});

	afterEach(async () => {
		await db.destroy();
	});

	it('list returns an empty array when there are no outcomes', async () => {
		const result = (await caller.outcomes.list()) as Outcome[];
		expect(result).toEqual([]);
	});

	it('saveReview inserts new intentions and applies statuses', async () => {
		const date = new Date().toISOString().split('T')[0];
		await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [{ ...TEST_INTENTION, orderNumber: 2, text: 'new outcome text' }],
			statuses: [{ intentionId: 1, status: 'done' }]
		});

		const intentions = await db.selectFrom('intentions').selectAll().orderBy('id', 'asc').execute();
		expect(intentions.length).toBe(2);
		expect(intentions[0].status).toBe('done');
		expect(intentions[1].text).toBe('new outcome text');
		expect(intentions[1].day).toBe(date);
	});

	it('saveReview on an existing date updates reviewed idempotently', async () => {
		const date = new Date().toISOString().split('T')[0];
		await caller.outcomes.saveReview({
			outcome: { reviewed: 0, date },
			newIntentions: [],
			statuses: [{ intentionId: 1, status: 'pending' }]
		});
		const result = (await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [],
			statuses: [{ intentionId: 1, status: 'done' }]
		})) as { outcomeId: number };

		const outcomes = (await caller.outcomes.list()) as Outcome[];
		expect(outcomes.length).toBe(1);
		expect(outcomes[0].reviewed).toBe(1);
		expect(outcomes[0].id).toBe(result.outcomeId);
	});

	it('saveReview rolls back everything when a step fails, so a retry is clean', async () => {
		const date = new Date().toISOString().split('T')[0];

		await expect(
			caller.outcomes.saveReview({
				outcome: { reviewed: 1, date },
				newIntentions: [{ ...TEST_INTENTION, orderNumber: 2, text: 'new outcome text' }],
				statuses: [{ intentionId: 9999, status: 'done' }] // does not exist
			})
		).rejects.toThrow();

		// Nothing persisted — the new intention rolled back with the failed status update
		const intentions = await db.selectFrom('intentions').selectAll().execute();
		expect(intentions.length).toBe(1);
		expect(await db.selectFrom('outcomes').selectAll().execute()).toHaveLength(0);

		// And a retry with a valid status succeeds, including the new insert
		await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [{ ...TEST_INTENTION, orderNumber: 2, text: 'new outcome text' }],
			statuses: [{ intentionId: 1, status: 'done' }]
		});
		expect(await db.selectFrom('intentions').selectAll().execute()).toHaveLength(2);
		expect(await db.selectFrom('outcomes').selectAll().execute()).toHaveLength(1);
	});

	it('saveReview persists verdicts and rewrites them idempotently on re-save', async () => {
		const date = new Date().toISOString().split('T')[0];
		const first = (await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [],
			statuses: [{ intentionId: 1, status: 'done' }],
			verdicts: [{ goalId: 1, verdict: 'enough', note: 'read a bunch' }]
		})) as { outcomeId: number };

		let rows = await db.selectFrom('outcome_verdicts').selectAll().execute();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			outcomeId: first.outcomeId,
			goalId: 1,
			verdict: 'enough',
			note: 'read a bunch'
		});

		// re-saving the same day replaces the verdict set rather than duplicating it
		const second = (await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [],
			statuses: [],
			verdicts: [{ goalId: 1, verdict: 'day_off', note: null }]
		})) as { outcomeId: number };
		expect(second.outcomeId).toBe(first.outcomeId);

		rows = await db.selectFrom('outcome_verdicts').selectAll().execute();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			outcomeId: first.outcomeId,
			goalId: 1,
			verdict: 'day_off',
			note: null
		});
	});

	it('saveReview without verdicts clears the outcome’s prior verdicts', async () => {
		const date = new Date().toISOString().split('T')[0];
		await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [],
			statuses: [],
			verdicts: [{ goalId: 1, verdict: 'enough', note: null }]
		});
		await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [],
			statuses: []
		});
		expect(await db.selectFrom('outcome_verdicts').selectAll().execute()).toHaveLength(0);
	});

	it('review patches update and remove only the named verdicts', async () => {
		await db
			.insertInto('goals')
			.values({ ...TEST_GOAL, orderNumber: 2, title: 'Write' })
			.execute();
		const outcome = { reviewed: 1, date: TEST_INTENTION.date.slice(0, 10) };
		const empty = { outcome, newIntentions: [], statuses: [] };
		await caller.outcomes.saveReview({
			...empty,
			verdictEdits: [
				{ goalId: 1, verdict: 'enough', note: 'Read' },
				{ goalId: 2, verdict: 'day_off', note: null }
			]
		});
		await caller.outcomes.saveReview({
			...empty,
			verdictEdits: [{ goalId: 2, verdict: 'enough', note: 'Wrote' }]
		});
		await caller.outcomes.saveReview({
			...empty,
			verdictEdits: [{ goalId: 1, verdict: null, note: null }]
		});
		expect(await db.selectFrom('outcome_verdicts').selectAll().execute()).toMatchObject([
			{ goalId: 2, verdict: 'enough', note: 'Wrote' }
		]);
	});

	it('saveReview persists a verdict for a goal with no intentions', async () => {
		await db
			.insertInto('goals')
			.values({ ...TEST_GOAL, orderNumber: 2, title: 'Empty goal' })
			.execute();
		const date = new Date().toISOString().split('T')[0];

		const result = (await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [],
			statuses: [{ intentionId: 1, status: 'done' }],
			verdicts: [{ goalId: 2, verdict: 'day_off', note: null }]
		})) as { outcomeId: number };

		await expect(
			db
				.selectFrom('outcome_verdicts')
				.selectAll()
				.where('outcomeId', '=', result.outcomeId)
				.execute()
		).resolves.toMatchObject([{ goalId: 2, verdict: 'day_off' }]);
	});

	it('saveReview preserves not_today when an existing intention is unchecked', async () => {
		const date = new Date().toISOString().split('T')[0];
		await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [],
			statuses: [{ intentionId: 1, status: 'not_today' }],
			verdicts: []
		});

		const intention = await db
			.selectFrom('intentions')
			.select('status')
			.where('id', '=', 1)
			.executeTakeFirstOrThrow();
		expect(intention.status).toBe('not_today');
	});

	it('keeps an outcome and verdict when its last intention is deleted', async () => {
		await db
			.insertInto('goals')
			.values({ ...TEST_GOAL, orderNumber: 2, title: 'Archived goal' })
			.execute();
		const date = new Date().toISOString().split('T')[0];
		const result = (await caller.outcomes.saveReview({
			outcome: { reviewed: 1, date },
			newIntentions: [],
			statuses: [{ intentionId: 1, status: 'done' }],
			verdicts: [{ goalId: 2, verdict: 'day_off', note: null }]
		})) as { outcomeId: number };

		await caller.intentions.delete(1);

		expect(
			await db.selectFrom('outcomes').selectAll().where('id', '=', result.outcomeId).execute()
		).toHaveLength(1);
		expect(
			await db
				.selectFrom('outcome_verdicts')
				.selectAll()
				.where('outcomeId', '=', result.outcomeId)
				.execute()
		).toMatchObject([{ goalId: 2, verdict: 'day_off' }]);
	});

	it('verdictsByOutcomeIds returns verdicts only for the requested outcomes', async () => {
		await db
			.insertInto('outcomes')
			.values({ userId: DEFAULT_USER_ID, reviewed: 1, date: '2026-01-01' })
			.execute();
		await db
			.insertInto('outcomes')
			.values({ userId: DEFAULT_USER_ID, reviewed: 1, date: '2026-01-02' })
			.execute();
		await db
			.insertInto('outcome_verdicts')
			.values([
				{ outcomeId: 1, goalId: 1, verdict: 'enough', note: 'a' },
				{ outcomeId: 2, goalId: 1, verdict: 'not_enough', note: null }
			])
			.execute();

		const result = (await caller.outcomes.verdictsByOutcomeIds({ outcomeIds: [2] })) as {
			outcomeId: number;
			verdict: string;
			note: string | null;
		}[];
		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({ outcomeId: 2, verdict: 'not_enough', note: null });

		expect(await caller.outcomes.verdictsByOutcomeIds({ outcomeIds: [] })).toEqual([]);
	});

	it('list filters by date range', async () => {
		await db
			.insertInto('outcomes')
			.values({ userId: DEFAULT_USER_ID, reviewed: 0, date: '2026-01-01' })
			.execute();
		await db
			.insertInto('outcomes')
			.values({ userId: DEFAULT_USER_ID, reviewed: 0, date: '2026-02-01' })
			.execute();
		await db
			.insertInto('outcomes')
			.values({ userId: DEFAULT_USER_ID, reviewed: 0, date: '2026-03-01' })
			.execute();

		const result = (await caller.outcomes.list({
			startDate: new Date('2026-01-15T00:00:00Z'),
			endDate: new Date('2026-02-15T00:00:00Z')
		})) as Outcome[];
		expect(result.length).toBe(1);
		expect(result[0].date).toBe('2026-02-01');
	});

	it.each(['2023-02-30', '2023-13-01', '1900-02-29', '2026-04-31', '2026-01-01\n'])(
		'saveReview rejects the invalid outcome date %s with BAD_REQUEST, not a 500',
		async (date) => {
			// 2023-02-30 rolls over to March 2; 2023-13-01 is unparseable — a bare
			// toISOString() call would throw RangeError and surface as a 500.
			await expect(
				caller.outcomes.saveReview({
					outcome: { date, reviewed: 1 },
					newIntentions: [],
					statuses: []
				})
			).rejects.toMatchObject({ code: 'BAD_REQUEST' });
		}
	);

	it('saveReview rejects statuses for intentions on a different day', async () => {
		await db
			.insertInto('intentions')
			.values({
				...TEST_INTENTION,
				orderNumber: 2,
				day: '2020-01-01',
				date: '2020-01-01T00:01:00.000Z'
			})
			.execute();
		const date = new Date().toISOString().split('T')[0];

		await expect(
			caller.outcomes.saveReview({
				outcome: { date, reviewed: 1 },
				newIntentions: [],
				statuses: [{ intentionId: 2, status: 'done' }]
			})
		).rejects.toMatchObject({ code: 'BAD_REQUEST' });
	});

	it('saveReview assigns sequential orderNumbers server-side even when client values collide', async () => {
		const date = '2026-10-15';
		await db
			.insertInto('intentions')
			.values([
				{ ...TEST_INTENTION, id: 2, orderNumber: 1, day: date, date: `${date}T12:00:00.000Z` },
				{ ...TEST_INTENTION, id: 3, orderNumber: 2, day: date, date: `${date}T12:01:00.000Z` }
			])
			.execute();

		await caller.outcomes.saveReview({
			outcome: { date, reviewed: 1 },
			newIntentions: [
				{
					...TEST_INTENTION,
					orderNumber: 1,
					text: 'Added under filtered view',
					date: `${date}T12:02:00.000Z`
				},
				{
					...TEST_INTENTION,
					orderNumber: 1,
					text: 'Second added item',
					date: `${date}T12:03:00.000Z`
				}
			],
			statuses: []
		});

		const rows = await db
			.selectFrom('intentions')
			.select(['orderNumber', 'text'])
			.where('day', '=', date)
			.orderBy('orderNumber', 'asc')
			.execute();
		expect(rows.slice(2)).toEqual([
			{ orderNumber: 3, text: 'Added under filtered view' },
			{ orderNumber: 4, text: 'Second added item' }
		]);
	});
});
