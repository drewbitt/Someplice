import { dbLogger } from '../utils/logger.ts';
import { createNodeSqliteDialect } from './node-sqlite.ts';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { HandleEmptyInListsPlugin, Kysely, replaceWithNoncontingentExpression, sql } from 'kysely';
import type { DB } from '../types/data';
import fs from 'node:fs';
import path from 'node:path';

const dbFilePath = () => process.env.DATABASE_PATH ?? './data/db.sqlite';

const regexCache = new Map<string, RegExp>();

// Shared by the app and tests: REGEXP must exist before any intentions writes
// (the table has a CHECK that uses it)
export const configureSqlite = (sqlite: DatabaseSync): void => {
	sqlite.enableDefensive(true);
	sqlite.exec('PRAGMA journal_mode = WAL');
	sqlite.exec('PRAGMA synchronous = NORMAL');
	sqlite.exec('PRAGMA busy_timeout = 5000');
	sqlite.exec('PRAGMA temp_store = MEMORY');
	sqlite.exec('PRAGMA cache_size = -16000');
	sqlite.exec('PRAGMA foreign_keys = ON');
	sqlite.exec('PRAGMA optimize = 0x10002');
	sqlite.function(
		'regexp',
		{ deterministic: true },
		(regex: SQLOutputValue, text: SQLOutputValue) => {
			if (typeof regex === 'string' && typeof text === 'string') {
				let compiled = regexCache.get(regex);
				if (!compiled) {
					compiled = new RegExp(regex);
					regexCache.set(regex, compiled);
				}
				return compiled.test(text) ? 1 : 0;
			}
			return null;
		}
	);
};

export const createDb = (filePath: string): Kysely<DB> => {
	if (filePath !== ':memory:') {
		const dirPath = path.dirname(filePath);
		if (!fs.existsSync(dirPath)) {
			try {
				fs.mkdirSync(dirPath, { recursive: true });
				dbLogger.info('data directory created');
			} catch (err) {
				dbLogger.fatal('Failed to create data directory', err);
			}
		}
	}

	dbLogger.debug('Initializing db instance');
	const sqlite = new DatabaseSync(filePath);
	configureSqlite(sqlite);

	return new Kysely<DB>({
		dialect: createNodeSqliteDialect(sqlite),
		plugins: [new HandleEmptyInListsPlugin({ strategy: replaceWithNoncontingentExpression })]
	});
};

let db: Kysely<DB> | null = null;
let shutdownRegistered = false;

async function closeDbOnShutdown(): Promise<void> {
	const current = db;
	if (!current) return;
	db = null;
	try {
		await sql`PRAGMA optimize`.execute(current);
	} catch {
		// Best-effort planner stats refresh before closing.
	}
	await current.destroy();
}

export const getDb = (): Kysely<DB> => {
	if (!db) {
		if (process.env.NODE_ENV === 'test') {
			db = createDb(':memory:');
		} else {
			const filePath = dbFilePath();
			if (!fs.existsSync(filePath)) {
				dbLogger.info('No database file found; it will be created and migrated on startup');
			}
			db = createDb(filePath);
			if (!shutdownRegistered) {
				shutdownRegistered = true;
				process.once('sveltekit:shutdown', () => {
					void closeDbOnShutdown();
				});
			}
		}
	}
	return db;
};

// Tests only: point getDb() at a fresh database (usually createDb(':memory:'))
export const setDb = (newDb: Kysely<DB>): void => {
	db = newDb;
};
