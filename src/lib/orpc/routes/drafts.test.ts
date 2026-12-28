import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { createDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { createServerClient } from '#lib/orpc/router.js';
import { createTestUser, seedTestUser, testContext } from '#lib/server/auth/test-helpers.js';

describe('drafts router', () => {
	let aliceCaller: ReturnType<typeof createServerClient>;
	let bobCaller: ReturnType<typeof createServerClient>;
	let aliceGoal1: number;
	let aliceGoal2: number;
	let bobGoal: number;

	beforeEach(async () => {
		const db = createDb(':memory:');
		setDb(db);
		await runMigrations(db);
		const alice = await seedTestUser(db, createTestUser('alice-drafts', 'alice'));
		const bob = await seedTestUser(db, createTestUser('bob-drafts', 'bob'));
		aliceCaller = createServerClient(testContext(alice));
		bobCaller = createServerClient(testContext(bob));
		aliceGoal1 = (
			await aliceCaller.goals.add({ active: 1, title: 'Ship', description: null, color: 'navy' })
		).id!;
		aliceGoal2 = (
			await aliceCaller.goals.add({ active: 1, title: 'Health', description: null, color: 'teal' })
		).id!;
		bobGoal = (
			await bobCaller.goals.add({ active: 1, title: 'Bob', description: null, color: 'amber' })
		).id!;
	});

	it('lists, replaces contiguously, clears, and isolates drafts per user', async () => {
		expect(await aliceCaller.drafts.list()).toEqual([]);

		const replaced = await aliceCaller.drafts.replaceAll({
			items: [
				{ goalId: aliceGoal1, orderNumber: 9, text: 'First draft', subIntentionQualifier: null },
				{ goalId: aliceGoal2, orderNumber: 4, text: 'Second draft', subIntentionQualifier: 'a' }
			]
		});
		expect(replaced).toMatchObject([
			{ goalId: aliceGoal1, orderNumber: 1, text: 'First draft', subIntentionQualifier: null },
			{ goalId: aliceGoal2, orderNumber: 2, text: 'Second draft', subIntentionQualifier: 'a' }
		]);
		expect('userId' in replaced[0]).toBe(false);

		expect(await aliceCaller.drafts.list()).toHaveLength(2);
		expect(await bobCaller.drafts.list()).toEqual([]);

		// Bob clearing drafts does not affect Alice
		expect(await bobCaller.drafts.clear()).toEqual({ cleared: 0 });
		expect(await aliceCaller.drafts.list()).toHaveLength(2);

		// Empty replaceAll clears Alice's drafts
		expect(await aliceCaller.drafts.replaceAll({ items: [] })).toEqual([]);
		expect(await aliceCaller.drafts.list()).toEqual([]);

		await aliceCaller.drafts.replaceAll({
			items: [{ goalId: aliceGoal1, orderNumber: 1, text: 'Clear me', subIntentionQualifier: null }]
		});
		expect(await aliceCaller.drafts.clear()).toEqual({ cleared: 1 });
		expect(await aliceCaller.drafts.list()).toEqual([]);
	});

	it('rejects cross-tenant or nonexistent goalIds with NOT_FOUND without wiping existing drafts', async () => {
		await aliceCaller.drafts.replaceAll({
			items: [{ goalId: aliceGoal1, orderNumber: 1, text: 'Keep me', subIntentionQualifier: null }]
		});

		await expect(
			aliceCaller.drafts.replaceAll({
				items: [{ goalId: bobGoal, orderNumber: 1, text: 'Steal', subIntentionQualifier: null }]
			})
		).rejects.toMatchObject({ code: 'NOT_FOUND' });

		await expect(
			aliceCaller.drafts.replaceAll({
				items: [{ goalId: 9999, orderNumber: 1, text: 'Missing', subIntentionQualifier: null }]
			})
		).rejects.toMatchObject({ code: 'NOT_FOUND' });

		expect(await aliceCaller.drafts.list()).toMatchObject([{ text: 'Keep me' }]);
	});
});
