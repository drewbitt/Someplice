import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	// SQLite's implicit rowid tie-breaker also supports the timer's latest-session order.
	await db.schema
		.createIndex('idx_focus_sessions_startedAt')
		.on('focus_sessions')
		.column('startedAt')
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropIndex('idx_focus_sessions_startedAt').execute();
}
