import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Kysely, sql } from 'kysely';
import { Migrator } from 'kysely/migration';
import { DatabaseSync } from 'node:sqlite';
import type { DB } from '../types/data';
import { DEFAULT_USER_ID } from '../types/auth';
import { seedTestUser } from '../server/auth/test-helpers.ts';
import { createNodeSqliteDialect } from './node-sqlite.ts';
import { configureSqlite } from './db.ts';
import { runMigrations } from './migrate-to-latest.ts';
import * as initial from './migrations/001_initial.ts';
import * as intentionDrafts from './migrations/002_intention_drafts.ts';

const APP_TABLES = [
	'api_tokens',
	'focus_sessions',
	'goal_logs',
	'goals',
	'intention_drafts',
	'intentions',
	'oauth_accounts',
	'outcome_verdicts',
	'outcomes',
	'priorities',
	'sessions',
	'user_settings',
	'users'
].sort();
const APP_INDEXES = [
	'idx_api_tokens_userId',
	'idx_focus_sessions_intentionId',
	'idx_focus_sessions_userId_day',
	'idx_focus_sessions_userId_startedAt',
	'idx_goal_logs_goalId_id',
	'idx_goals_userId_active_orderNumber',
	'idx_intention_drafts_goalId',
	'idx_intentions_goalId',
	'idx_oauth_accounts_userId',
	'idx_outcome_verdicts_goalId',
	'idx_priorities_completed',
	'idx_sessions_expiresAt',
	'idx_sessions_userId_expiresAt',
	'uq_focus_sessions_active',
	'uq_goals_active_orderNumber',
	'uq_intention_drafts_userId_orderNumber',
	'uq_intentions_userId_day_orderNumber',
	'uq_outcome_verdicts_outcomeId_goalId',
	'uq_priorities_active_goalId'
].sort();

const listObjects = async (db: Kysely<DB>, type: 'table' | 'index') =>
	(
		await sql<{ name: string }>`
		select name from sqlite_master
		where type = ${type} and name not like 'sqlite_%' and name not like 'kysely_%'
	`.execute(db)
	).rows.map((r) => r.name);

describe('migrations', () => {
	let dir: string;
	let db: Kysely<DB>;
	let migrationDb: Kysely<unknown>;

	beforeAll(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'someplice-'));
		const sqlite = new DatabaseSync(path.join(dir, 'test.sqlite'));
		configureSqlite(sqlite);
		db = new Kysely<DB>({ dialect: createNodeSqliteDialect(sqlite) });
		migrationDb = db as unknown as Kysely<unknown>;
		await runMigrations(db);
	});

	afterAll(async () => {
		await db.destroy();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('creates all app tables and indexes on a fresh database', async () => {
		expect((await listObjects(db, 'table')).sort()).toEqual(APP_TABLES);
		expect((await listObjects(db, 'index')).sort()).toEqual(APP_INDEXES);
	});

	it('runMigrations is idempotent on a fresh in-memory database', async () => {
		const memSqlite = new DatabaseSync(':memory:');
		configureSqlite(memSqlite);
		const memDb = new Kysely<DB>({ dialect: createNodeSqliteDialect(memSqlite) });
		try {
			await runMigrations(memDb);
			expect((await listObjects(memDb, 'table')).sort()).toEqual(APP_TABLES);
			await runMigrations(memDb);
			expect((await listObjects(memDb, 'table')).sort()).toEqual(APP_TABLES);
		} finally {
			await memDb.destroy();
		}
	});

	it('creates the current status schema with 001_initial and 002_intention_drafts', async () => {
		const columns = await sql<{
			name: string;
			dflt_value: string | null;
		}>`PRAGMA table_info(intentions)`.execute(db);
		expect(columns.rows.some((column) => column.name === 'completed')).toBe(false);
		expect(columns.rows.some((column) => column.name === 'day')).toBe(true);
		expect(columns.rows.find((column) => column.name === 'status')?.dflt_value).toBe("'pending'");
		expect((await sql`SELECT * FROM kysely_migration`.execute(db)).rows).toHaveLength(2);
	});

	it('refuses obsolete migration metadata without rewriting user data', async () => {
		await seedTestUser(db);
		const goal = {
			userId: DEFAULT_USER_ID,
			active: 1,
			orderNumber: 1,
			title: 'Keep my data',
			description: null,
			color: 'red'
		};
		await db.insertInto('goals').values(goal).execute();
		await sql`UPDATE kysely_migration SET name = '001_schema' WHERE name = '001_initial'`.execute(
			db
		);
		try {
			await expect(runMigrations(db)).rejects.toThrow();
			expect(await db.selectFrom('goals').selectAll().execute()).toMatchObject([goal]);
			expect((await listObjects(db, 'table')).sort()).toEqual(APP_TABLES);
		} finally {
			await sql`UPDATE kysely_migration SET name = '001_initial' WHERE name = '001_schema'`.execute(
				db
			);
			await db.deleteFrom('goals').execute();
			await db.deleteFrom('users').execute();
		}
	});

	it('a failing migration rolls back and the database stays migratable', async () => {
		const memSqlite = new DatabaseSync(':memory:');
		configureSqlite(memSqlite);
		const memDb = new Kysely<DB>({ dialect: createNodeSqliteDialect(memSqlite) });
		try {
			const badProvider = {
				getMigrations: async () => ({
					'001_bad': {
						up: async (migDb: Kysely<unknown>) => {
							await migDb.schema.createTable('partial').addColumn('id', 'integer').execute();
							throw new Error('mid-migration failure');
						}
					}
				})
			};
			const { error } = await new Migrator({
				db: memDb as unknown as Kysely<never>,
				provider: badProvider
			}).migrateToLatest();
			expect(String(error)).toContain('mid-migration failure');
			expect(await listObjects(memDb, 'table')).toEqual([]);

			await runMigrations(memDb);
			expect((await listObjects(memDb, 'table')).sort()).toEqual(APP_TABLES);
		} finally {
			await memDb.destroy();
		}
	});

	it('the baseline rolls back and rebuilds cleanly', async () => {
		await intentionDrafts.down(migrationDb);
		await initial.down(migrationDb);
		expect(await listObjects(db, 'table')).toEqual([]);
		expect(await listObjects(db, 'index')).toEqual([]);

		await initial.up(migrationDb);
		await intentionDrafts.up(migrationDb);
		expect((await listObjects(db, 'table')).sort()).toEqual(APP_TABLES);
		expect((await listObjects(db, 'index')).sort()).toEqual(APP_INDEXES);
	});

	it('migrates from 001_initial to 002_intention_drafts and enforces draft checks and cascades', async () => {
		const sqlite = new DatabaseSync(':memory:');
		configureSqlite(sqlite);
		const testDb = new Kysely<DB>({ dialect: createNodeSqliteDialect(sqlite) });
		try {
			const v1Migrator = new Migrator({
				db: testDb as unknown as Kysely<never>,
				provider: {
					getMigrations: async () => ({ '001_initial': initial })
				}
			});
			expect((await v1Migrator.migrateToLatest()).error).toBeUndefined();
			await seedTestUser(testDb);
			const g1 = await testDb
				.insertInto('goals')
				.values({
					userId: DEFAULT_USER_ID,
					active: 1,
					orderNumber: 1,
					title: 'Keep',
					color: 'navy'
				})
				.returning('id')
				.executeTakeFirstOrThrow();
			const g2 = await testDb
				.insertInto('goals')
				.values({
					userId: DEFAULT_USER_ID,
					active: 1,
					orderNumber: 2,
					title: 'Drop',
					color: 'teal'
				})
				.returning('id')
				.executeTakeFirstOrThrow();

			await runMigrations(testDb);
			expect((await listObjects(testDb, 'table')).sort()).toEqual(APP_TABLES);
			expect(await testDb.selectFrom('goals').selectAll().execute()).toHaveLength(2);

			const ts = '2026-10-01T12:00:00.000Z';
			await testDb
				.insertInto('intention_drafts')
				.values([
					{
						userId: DEFAULT_USER_ID,
						goalId: g1.id!,
						orderNumber: 1,
						text: 'Valid draft',
						subIntentionQualifier: 'ab',
						createdAt: ts,
						updatedAt: ts
					},
					{
						userId: DEFAULT_USER_ID,
						goalId: g2.id!,
						orderNumber: 2,
						text: 'Goal cascade draft',
						subIntentionQualifier: null,
						createdAt: ts,
						updatedAt: ts
					}
				])
				.execute();

			// CHECK constraints reject orderNumber < 1, bad qualifier, bad timestamp
			await expect(
				testDb
					.insertInto('intention_drafts')
					.values({
						userId: DEFAULT_USER_ID,
						goalId: g1.id!,
						orderNumber: 0,
						text: 'Bad order',
						createdAt: ts,
						updatedAt: ts
					})
					.execute()
			).rejects.toThrow();
			await expect(
				testDb
					.insertInto('intention_drafts')
					.values({
						userId: DEFAULT_USER_ID,
						goalId: g1.id!,
						orderNumber: 3,
						text: 'Bad qual',
						subIntentionQualifier: 'A',
						createdAt: ts,
						updatedAt: ts
					})
					.execute()
			).rejects.toThrow();
			await expect(
				testDb
					.insertInto('intention_drafts')
					.values({
						userId: DEFAULT_USER_ID,
						goalId: g1.id!,
						orderNumber: 3,
						text: 'Bad ts',
						createdAt: '2026-10-01',
						updatedAt: ts
					})
					.execute()
			).rejects.toThrow();

			// Goal delete cascades to drafts
			await testDb.deleteFrom('goals').where('id', '=', g2.id!).execute();
			expect(await testDb.selectFrom('intention_drafts').select('text').execute()).toEqual([
				{ text: 'Valid draft' }
			]);

			// User delete cascades to drafts
			await testDb.deleteFrom('users').where('id', '=', DEFAULT_USER_ID).execute();
			expect(await testDb.selectFrom('intention_drafts').selectAll().execute()).toEqual([]);
		} finally {
			await testDb.destroy();
		}
	});

	it('enforces pure-SQLite subIntentionQualifier and day-matches-date checks', async () => {
		const sqlite = new DatabaseSync(':memory:');
		configureSqlite(sqlite);
		const testDb = new Kysely<DB>({ dialect: createNodeSqliteDialect(sqlite) });
		try {
			await runMigrations(testDb);
			await seedTestUser(testDb);
			const goal = await testDb
				.insertInto('goals')
				.values({
					userId: DEFAULT_USER_ID,
					active: 1,
					orderNumber: 1,
					title: 'Checks',
					color: 'navy'
				})
				.returning('id')
				.executeTakeFirstOrThrow();

			await testDb
				.insertInto('intentions')
				.values([
					{
						userId: DEFAULT_USER_ID,
						goalId: goal.id!,
						orderNumber: 1,
						status: 'pending',
						text: 'Null qualifier',
						subIntentionQualifier: null,
						day: '2026-10-01',
						date: '2026-10-01T12:00:00.000Z'
					},
					{
						userId: DEFAULT_USER_ID,
						goalId: goal.id!,
						orderNumber: 2,
						status: 'pending',
						text: 'Single letter',
						subIntentionQualifier: 'a',
						day: '2026-10-01',
						date: '2026-10-01T12:00:00.000Z'
					},
					{
						userId: DEFAULT_USER_ID,
						goalId: goal.id!,
						orderNumber: 3,
						status: 'pending',
						text: 'Three letters',
						subIntentionQualifier: 'abc',
						day: '2026-10-01',
						date: '2026-10-01T12:00:00.000Z'
					}
				])
				.execute();

			for (const bad of ['A', 'abcd', '1', 'a-']) {
				await expect(
					testDb
						.insertInto('intentions')
						.values({
							userId: DEFAULT_USER_ID,
							goalId: goal.id!,
							orderNumber: 10,
							status: 'pending',
							text: 'Bad qualifier',
							subIntentionQualifier: bad,
							day: '2026-10-01',
							date: '2026-10-01T12:00:00.000Z'
						})
						.execute()
				).rejects.toThrow();
			}

			await expect(
				testDb
					.insertInto('intentions')
					.values({
						userId: DEFAULT_USER_ID,
						goalId: goal.id!,
						orderNumber: 11,
						status: 'pending',
						text: 'Mismatched day',
						subIntentionQualifier: null,
						day: '2026-10-02',
						date: '2026-10-01T12:00:00.000Z'
					})
					.execute()
			).rejects.toThrow();
		} finally {
			await testDb.destroy();
		}
	});

	it('enforces user cascade deletes across tenant tables', async () => {
		const sqlite = new DatabaseSync(':memory:');
		configureSqlite(sqlite);
		const testDb = new Kysely<DB>({ dialect: createNodeSqliteDialect(sqlite) });
		try {
			await runMigrations(testDb);
			await seedTestUser(testDb);
			await testDb
				.insertInto('user_settings')
				.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: 'America/New_York' })
				.execute();
			const goal = await testDb
				.insertInto('goals')
				.values({
					userId: DEFAULT_USER_ID,
					active: 1,
					orderNumber: 1,
					title: 'Keep me',
					color: 'navy'
				})
				.returning('id')
				.executeTakeFirstOrThrow();
			await testDb
				.insertInto('intentions')
				.values({
					userId: DEFAULT_USER_ID,
					goalId: goal.id!,
					orderNumber: 1,
					status: 'pending',
					text: 'Act',
					day: '2026-10-01',
					date: '2026-10-01T12:00:00.000Z'
				})
				.execute();
			const outcome = await testDb
				.insertInto('outcomes')
				.values({ userId: DEFAULT_USER_ID, reviewed: 1, date: '2026-10-01' })
				.returning('id')
				.executeTakeFirstOrThrow();
			await testDb
				.insertInto('outcome_verdicts')
				.values({ outcomeId: outcome.id!, goalId: goal.id!, verdict: 'enough' })
				.execute();

			// Deleting a user must cascade across every tenant table without leaving orphans.
			await testDb.deleteFrom('users').where('id', '=', DEFAULT_USER_ID).execute();
			expect(await testDb.selectFrom('goals').selectAll().execute()).toEqual([]);
			expect(await testDb.selectFrom('intentions').selectAll().execute()).toEqual([]);
			expect(await testDb.selectFrom('outcomes').selectAll().execute()).toEqual([]);
			expect(await testDb.selectFrom('outcome_verdicts').selectAll().execute()).toEqual([]);
			expect(await testDb.selectFrom('user_settings').selectAll().execute()).toEqual([]);
		} finally {
			await testDb.destroy();
		}
	});
});
