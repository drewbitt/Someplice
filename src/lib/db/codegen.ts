import { generate, SqliteDialect } from 'kysely-codegen';
import { createDb } from './db.ts';
import { runMigrations } from './migrate-to-latest.ts';
import { INTENTION_STATUSES, VERDICTS } from '../trpc/enums.ts';
import { FOCUS_KINDS, FOCUS_STATUSES } from '../focus.ts';

const OUT_FILE = './src/lib/types/data.d.ts';

/**
 * Regenerate `src/lib/types/data.d.ts` by introspecting an in-memory database
 * built from the migrations, so no real database file (or better-sqlite3) is
 * needed. Verify mode checks the committed file against the generated schema.
 */
export async function generateDbTypes(verify: boolean): Promise<void> {
	const db = createDb(':memory:');
	try {
		await runMigrations(db);
		const dialect = new SqliteDialect();
		const overrides = {
			columns: {
				'focus_sessions.kind': FOCUS_KINDS.map((kind) => `'${kind}'`).join(' | '),
				'focus_sessions.status': FOCUS_STATUSES.map((status) => `'${status}'`).join(' | '),
				'intentions.status': INTENTION_STATUSES.map((status) => `'${status}'`).join(' | '),
				'outcome_verdicts.verdict': VERDICTS.map((verdict) => `'${verdict}'`).join(' | ')
			}
		};
		await generate({ db, dialect, outFile: OUT_FILE, overrides, verify });
	} finally {
		await db.destroy();
	}
}

if (import.meta.main) {
	generateDbTypes(process.argv.includes('--verify')).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	});
}
