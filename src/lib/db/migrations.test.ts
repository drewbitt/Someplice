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
import * as focus from './migrations/002_focus_sessions.ts';
import * as focusIndex from './migrations/003_focus_started_at_index.ts';
import * as multiUser from './migrations/004_multi_user.ts';

const APP_TABLES = [
	'api_tokens',
	'focus_sessions',
	'goal_logs',
	'goals',
	'intentions',
	'oauth_accounts',
	'outcome_verdicts',
	'outcomes',
	'outcomes_intentions',
	'priorities',
	'sessions',
	'settings',
	'user_settings',
	'users'
].sort();
const APP_INDEXES = [
	'idx_api_tokens_userId',
	'idx_focus_sessions_intentionId',
	'idx_focus_sessions_userId_day',
	'idx_focus_sessions_userId_startedAt',
	'idx_goal_logs_goalId_date',
	'idx_goals_userId_active_orderNumber',
	'idx_intentions_goalId',
	'idx_intentions_userId_date',
	'idx_oauth_accounts_userId',
	'idx_outcome_verdicts_goalId',
	'idx_outcomes_intentions_intentionId',
	'idx_priorities_completed',
	'idx_sessions_expiresAt',
	'idx_sessions_userId_expiresAt',
	'uq_focus_sessions_active',
	'uq_goals_active_orderNumber',
	'uq_intentions_date_orderNumber',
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

	it('creates the current status schema without the obsolete completed field', async () => {
		const columns = await sql<{
			name: string;
			dflt_value: string | null;
		}>`PRAGMA table_info(intentions)`.execute(db);
		expect(columns.rows.some((column) => column.name === 'completed')).toBe(false);
		expect(columns.rows.find((column) => column.name === 'status')?.dflt_value).toBe("'pending'");
		expect((await sql`SELECT * FROM kysely_migration`.execute(db)).rows).toHaveLength(4);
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
		await multiUser.down(migrationDb);
		await focusIndex.down(migrationDb);
		await focus.down(migrationDb);
		await initial.down(migrationDb);
		expect(await listObjects(db, 'table')).toEqual([]);
		expect(await listObjects(db, 'index')).toEqual([]);

		await initial.up(migrationDb);
		await focus.up(migrationDb);
		await focusIndex.up(migrationDb);
		await multiUser.up(migrationDb);
		expect((await listObjects(db, 'table')).sort()).toEqual(APP_TABLES);
		expect((await listObjects(db, 'index')).sort()).toEqual(APP_INDEXES);
	});

	it('upgrades a populated v1 baseline to multi-user and enforces user cascade deletes', async () => {
		const sqlite = new DatabaseSync(':memory:');
		configureSqlite(sqlite);
		const baseline = new Kysely<DB>({ dialect: createNodeSqliteDialect(sqlite) });
		try {
			const { error } = await new Migrator({
				db: baseline,
				provider: { getMigrations: async () => ({ '001_initial': initial }) }
			}).migrateToLatest();
			expect(error).toBeUndefined();
			await sql`INSERT INTO settings ("key", value) VALUES ('timezone', 'America/New_York')`.execute(
				baseline
			);
			await sql`INSERT INTO goals (active, orderNumber, title, color) VALUES (1, 1, 'Keep me', 'navy')`.execute(
				baseline
			);
			await sql`INSERT INTO intentions (goalId, orderNumber, status, text, date) VALUES (1, 1, 'pending', 'Act', '2026-10-01T12:00:00.000Z')`.execute(
				baseline
			);
			await sql`INSERT INTO outcomes (reviewed, date) VALUES (1, '2026-10-01')`.execute(baseline);
			await sql`INSERT INTO outcome_verdicts (outcomeId, goalId, verdict) VALUES (1, 1, 'enough')`.execute(
				baseline
			);

			await runMigrations(baseline);

			expect(await baseline.selectFrom('goals').selectAll().execute()).toMatchObject([
				{ userId: DEFAULT_USER_ID, title: 'Keep me' }
			]);
			expect(await baseline.selectFrom('intentions').selectAll().execute()).toMatchObject([
				{ userId: DEFAULT_USER_ID, text: 'Act' }
			]);
			expect(await baseline.selectFrom('outcomes').selectAll().execute()).toMatchObject([
				{ userId: DEFAULT_USER_ID, date: '2026-10-01', reviewed: 1 }
			]);
			expect(await baseline.selectFrom('outcome_verdicts').selectAll().execute()).toHaveLength(1);
			expect(await baseline.selectFrom('user_settings').selectAll().execute()).toEqual([
				{ userId: DEFAULT_USER_ID, key: 'timezone', value: 'America/New_York' }
			]);
			expect(await baseline.selectFrom('focus_sessions').selectAll().execute()).toEqual([]);

			// Deleting a user must cascade across every tenant table without leaving orphans.
			await baseline.deleteFrom('users').where('id', '=', DEFAULT_USER_ID).execute();
			expect(await baseline.selectFrom('goals').selectAll().execute()).toEqual([]);
			expect(await baseline.selectFrom('intentions').selectAll().execute()).toEqual([]);
			expect(await baseline.selectFrom('outcomes').selectAll().execute()).toEqual([]);
			expect(await baseline.selectFrom('outcome_verdicts').selectAll().execute()).toEqual([]);
			expect(await baseline.selectFrom('user_settings').selectAll().execute()).toEqual([]);
		} finally {
			await baseline.destroy();
		}
	});
});
