import { createDb, getDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import type { DB } from '#lib/types/data.js';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { EventEmitter } from 'node:events';
import { scheduledJobs } from 'croner';
import { DEFAULT_USER_ID } from '#lib/types/auth.js';
import { hashSessionToken } from '#lib/server/auth/session.js';
import { seedTestUser } from '#lib/server/auth/test-helpers.js';
import { createCronJobs, runMaintenance, stopCronJobs } from './cron';

describe('maintenance cron', () => {
	let db: Kysely<DB>;

	beforeEach(async () => {
		setDb(createDb(':memory:'));
		db = getDb();
		await runMigrations(db);
		await seedTestUser(db);
	});

	afterEach(async () => {
		stopCronJobs();
		await db.destroy();
	});

	it('prunes expired sessions and keeps active sessions', async () => {
		const now = Date.now();
		const expiredId = hashSessionToken('expired-session');
		const activeId = hashSessionToken('active-session');
		await db
			.insertInto('sessions')
			.values([
				{
					id: expiredId,
					userId: DEFAULT_USER_ID,
					expiresAt: now - 1000,
					createdAt: now - 10_000,
					lastUsedAt: now - 5000
				},
				{
					id: activeId,
					userId: DEFAULT_USER_ID,
					expiresAt: now + 60_000,
					createdAt: now - 10_000,
					lastUsedAt: now
				}
			])
			.execute();

		await runMaintenance(new Date(now));

		const remaining = await db.selectFrom('sessions').select('id').execute();
		expect(remaining).toEqual([{ id: activeId }]);
	});

	it('stops its scheduled job on SvelteKit shutdown', () => {
		createCronJobs();
		const job = scheduledJobs.find((job) => job.name === 'maintenanceCron')!;
		expect(job.isStopped()).toBe(false);
		EventEmitter.prototype.emit.call(process, 'sveltekit:shutdown');
		expect(job.isStopped()).toBe(true);
	});
});
