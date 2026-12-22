import { Kysely } from 'kysely';
import { Migrator } from 'kysely/migration';
import type { DB } from '../types/data';
import { dbLogger } from '../utils/logger.ts';
import { getDb } from './db.ts';
import * as initial from './migrations/001_initial.ts';
import * as focusSessions from './migrations/002_focus_sessions.ts';
import * as focusStartedAtIndex from './migrations/003_focus_started_at_index.ts';
import * as multiUser from './migrations/004_multi_user.ts';

const provider = {
	getMigrations: async () => ({
		'001_initial': initial,
		'002_focus_sessions': focusSessions,
		'003_focus_started_at_index': focusStartedAtIndex,
		'004_multi_user': multiUser
	})
};

export async function runMigrations(db: Kysely<DB>): Promise<void> {
	const { error, results } = await new Migrator({ db, provider }).migrateToLatest();

	results?.forEach((it) => {
		if (it.status === 'Success') {
			dbLogger.debug(`migration "${it.migrationName}" was executed successfully`);
		} else if (it.status === 'Error') {
			dbLogger.error(`failed to execute migration "${it.migrationName}"`);
		}
	});
	dbLogger.info(
		results && results.length > 0 ? `Ran ${results.length} migrations` : 'No new migrations to run.'
	);

	if (error) {
		throw error instanceof Error
			? error
			: new Error(typeof error === 'string' ? error : 'Migration failed', { cause: error });
	}
}

if (import.meta.main) {
	runMigrations(getDb())
		.catch((error: unknown) => {
			console.error(error instanceof Error ? error.message : error);
			process.exitCode = 1;
		})
		.finally(() => getDb().destroy());
}
