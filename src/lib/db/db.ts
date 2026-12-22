import { dbLogger } from '../utils/logger.ts';
import { createNodeSqliteDialect } from './node-sqlite.ts';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { HandleEmptyInListsPlugin, Kysely, replaceWithNoncontingentExpression } from 'kysely';
import type { DB } from '../types/data';
import fs from 'node:fs';
import path from 'node:path';

const dbFilePath = () => process.env.DATABASE_PATH ?? './data/db.sqlite';

const MAX_REGEX_CACHE = 64;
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
	sqlite.exec('PRAGMA analysis_limit = 400');
	sqlite.exec('PRAGMA optimize = 0x10002');
	sqlite.function(
		'regexp',
		{ deterministic: true },
		(regex: SQLOutputValue, text: SQLOutputValue) => {
			if (typeof regex === 'string' && typeof text === 'string') {
				let compiled = regexCache.get(regex);
				if (!compiled) {
					if (regexCache.size >= MAX_REGEX_CACHE) {
						regexCache.clear();
					}
					compiled = new RegExp(regex);
					regexCache.set(regex, compiled);
				}
				return compiled.test(text) ? 1 : 0;
			}
			return null;
		}
	);
};

interface DbHandle {
	kysely: Kysely<DB>;
	sqlite: DatabaseSync;
}

const createDbHandle = (filePath: string): DbHandle => {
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
	const sqlite = new DatabaseSync(filePath, { timeout: 5000, defensive: true });
	configureSqlite(sqlite);

	const kysely = new Kysely<DB>({
		dialect: createNodeSqliteDialect(sqlite),
		plugins: [new HandleEmptyInListsPlugin({ strategy: replaceWithNoncontingentExpression })]
	});
	return { kysely, sqlite };
};

export const createDb = (filePath: string): Kysely<DB> => createDbHandle(filePath).kysely;

let db: Kysely<DB> | null = null;
let activeSqlite: DatabaseSync | null = null;
let shutdownRegistered = false;

function closeDbOnShutdown(): void {
	const sqlite = activeSqlite;
	activeSqlite = null;
	db = null;
	if (!sqlite) return;
	// Run synchronously because @sveltejs/adapter-node does not await sveltekit:shutdown listeners.
	try {
		sqlite.exec('PRAGMA optimize');
		sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	} catch {
		// Best-effort planner stats refresh and WAL flush before closing.
	}
	try {
		sqlite.close();
	} catch {
		// Ignore if already closed.
	}
}

export const getDb = (): Kysely<DB> => {
	if (!db) {
		if (process.env.NODE_ENV === 'test') {
			const handle = createDbHandle(':memory:');
			db = handle.kysely;
			activeSqlite = handle.sqlite;
		} else {
			const filePath = dbFilePath();
			if (!fs.existsSync(filePath)) {
				dbLogger.info('No database file found; it will be created and migrated on startup');
			}
			const handle = createDbHandle(filePath);
			db = handle.kysely;
			activeSqlite = handle.sqlite;
			if (!shutdownRegistered) {
				shutdownRegistered = true;
				process.once('sveltekit:shutdown', closeDbOnShutdown);
			}
		}
	}
	return db;
};

// Tests only: point getDb() at a fresh database (usually createDb(':memory:'))
export const setDb = (newDb: Kysely<DB>): void => {
	db = newDb;
	activeSqlite = null;
};
