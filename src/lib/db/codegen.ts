import { generate, SqliteDialect } from 'kysely-codegen';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDb } from './db.ts';
import { runMigrations } from './migrate-to-latest.ts';
import { INTENTION_STATUSES, VERDICTS } from '../trpc/enums.ts';
import { FOCUS_KINDS, FOCUS_STATUSES } from '../focus.ts';

const OUT_FILE = './src/lib/types/data.d.ts';

/**
 * Regenerate `src/lib/types/data.d.ts` by introspecting an in-memory database
 * built from the migrations, so no real database file (or better-sqlite3) is
 * needed. Verify mode compares the formatted output with the committed file.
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
		const input = await generate({ db, dialect, outFile: null, overrides });
		const formatted = execFileSync(
			process.execPath,
			[fileURLToPath(import.meta.resolve('vite-plus/bin')), 'fmt', '--stdin-filepath', OUT_FILE],
			{ input, encoding: 'utf8' }
		);
		if (verify) {
			if (formatted !== (await readFile(OUT_FILE, 'utf8'))) {
				throw new Error(`${OUT_FILE} is stale. Regenerate it with: pnpm run db:codegen`);
			}
		} else {
			await writeFile(OUT_FILE, formatted);
		}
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
