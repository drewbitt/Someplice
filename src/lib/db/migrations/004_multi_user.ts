import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('users')
		.addColumn('id', 'text', (col) => col.primaryKey())
		.addColumn('username', 'text', (col) => col.notNull().unique())
		.addColumn('displayName', 'text')
		.addColumn('role', 'text', (col) =>
			col
				.notNull()
				.defaultTo('user')
				.check(sql`"role" IN ('admin', 'user')`)
		)
		.addColumn('createdAt', 'text', (col) =>
			col
				.notNull()
				.check(sql`COALESCE("createdAt" = strftime('%Y-%m-%dT%H:%M:%fZ', "createdAt"), 0)`)
		)
		.modifyEnd(sql`strict`)
		.execute();

	await db.schema
		.createTable('sessions')
		.addColumn('id', 'text', (col) => col.primaryKey())
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		.addColumn('expiresAt', 'integer', (col) => col.notNull())
		.addColumn('createdAt', 'integer', (col) => col.notNull())
		.addColumn('lastUsedAt', 'integer', (col) => col.notNull())
		.modifyEnd(sql`strict`)
		.execute();

	await db.schema
		.createIndex('idx_sessions_userId_expiresAt')
		.on('sessions')
		.columns(['userId', 'expiresAt'])
		.execute();
	await db.schema
		.createIndex('idx_sessions_expiresAt')
		.on('sessions')
		.column('expiresAt')
		.execute();

	await db.schema
		.createTable('oauth_accounts')
		.addColumn('provider', 'text', (col) => col.notNull())
		.addColumn('providerUserId', 'text', (col) => col.notNull())
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		.addColumn('createdAt', 'text', (col) =>
			col
				.notNull()
				.check(sql`COALESCE("createdAt" = strftime('%Y-%m-%dT%H:%M:%fZ', "createdAt"), 0)`)
		)
		.addPrimaryKeyConstraint('oauth_accounts_pk', ['provider', 'providerUserId'])
		.modifyEnd(sql`strict, without rowid`)
		.execute();

	await db.schema
		.createIndex('idx_oauth_accounts_userId')
		.on('oauth_accounts')
		.column('userId')
		.execute();

	await db.schema
		.createTable('api_tokens')
		.addColumn('id', 'text', (col) => col.primaryKey())
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		.addColumn('name', 'text', (col) => col.notNull())
		.addColumn('tokenPrefix', 'text', (col) => col.notNull())
		.addColumn('tokenHash', 'text', (col) => col.notNull().unique())
		.addColumn('scopes', 'text', (col) => col.notNull())
		.addColumn('lastUsedAt', 'integer')
		.addColumn('expiresAt', 'integer')
		.addColumn('createdAt', 'integer', (col) => col.notNull())
		.modifyEnd(sql`strict`)
		.execute();

	await db.schema.createIndex('idx_api_tokens_userId').on('api_tokens').column('userId').execute();

	await db.schema
		.createTable('user_settings')
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		.addColumn('key', 'text', (col) => col.notNull())
		.addColumn('value', 'text', (col) => col.notNull())
		.addPrimaryKeyConstraint('user_settings_pk', ['userId', 'key'])
		.modifyEnd(sql`strict, without rowid`)
		.execute();

	// If an existing single-user database has data, bootstrap the 'default' user
	// so every existing row satisfies the new userId foreign keys.
	const { rows: existingCounts } = await sql<{ hasData: number }>`
		SELECT (
			EXISTS (SELECT 1 FROM goals)
			OR EXISTS (SELECT 1 FROM intentions)
			OR EXISTS (SELECT 1 FROM outcomes)
			OR EXISTS (SELECT 1 FROM focus_sessions)
			OR EXISTS (SELECT 1 FROM settings WHERE "key" IN ('timezone', 'timer.preferences'))
		) AS hasData
	`.execute(db);

	if (existingCounts[0]?.hasData === 1) {
		const now = new Date().toISOString();
		await sql`
			INSERT OR IGNORE INTO users (id, username, displayName, role, createdAt)
			VALUES ('default', 'default', 'Default User', 'admin', ${now})
		`.execute(db);

		await sql`
			INSERT OR IGNORE INTO user_settings (userId, "key", value)
			SELECT 'default', "key", value FROM settings
			WHERE "key" IN ('timezone', 'timer.preferences')
		`.execute(db);

		await sql`
			DELETE FROM settings WHERE "key" IN ('timezone', 'timer.preferences')
		`.execute(db);
	}

	// Scope goals by userId (SQLite forbids REFERENCES on ALTER TABLE ADD COLUMN with a non-NULL default)
	await sql`
		ALTER TABLE goals
		ADD COLUMN userId TEXT NOT NULL DEFAULT 'default'
	`.execute(db);
	await db.schema.dropIndex('uq_goals_active_orderNumber').execute();
	await sql`
		CREATE UNIQUE INDEX uq_goals_active_orderNumber
		ON goals (userId, orderNumber) WHERE active = 1
	`.execute(db);
	await db.schema
		.createIndex('idx_goals_userId_active_orderNumber')
		.on('goals')
		.columns(['userId', 'active', 'orderNumber'])
		.execute();

	// Scope intentions by userId
	await sql`
		ALTER TABLE intentions
		ADD COLUMN userId TEXT NOT NULL DEFAULT 'default'
	`.execute(db);
	await db.schema.dropIndex('uq_intentions_date_orderNumber').execute();
	await sql`
		CREATE UNIQUE INDEX uq_intentions_date_orderNumber
		ON intentions (userId, DATE(date), orderNumber)
	`.execute(db);
	await db.schema
		.createIndex('idx_intentions_userId_date')
		.on('intentions')
		.columns(['userId', 'date'])
		.execute();

	// Scope focus_sessions by userId and replace obsolete single-user indexes
	await sql`
		ALTER TABLE focus_sessions
		ADD COLUMN userId TEXT NOT NULL DEFAULT 'default'
	`.execute(db);
	await db.schema.dropIndex('uq_focus_sessions_active').execute();
	await db.schema.dropIndex('idx_focus_sessions_day').execute();
	await db.schema.dropIndex('idx_focus_sessions_startedAt').execute();
	await sql`
		CREATE UNIQUE INDEX uq_focus_sessions_active
		ON focus_sessions (userId) WHERE status IN ('running', 'paused')
	`.execute(db);
	await db.schema
		.createIndex('idx_focus_sessions_userId_day')
		.on('focus_sessions')
		.columns(['userId', 'day', 'startedAt'])
		.execute();
	await db.schema
		.createIndex('idx_focus_sessions_userId_startedAt')
		.on('focus_sessions')
		.columns(['userId', 'startedAt'])
		.execute();

	// Rebuild outcomes (and its FK children) to replace global UNIQUE(date) with UNIQUE(userId, date)
	// while keeping PRAGMA foreign_keys = ON intact inside the migration transaction.
	await db.schema
		.createTable('outcomes_new')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('userId', 'text', (col) =>
			col.notNull().defaultTo('default').references('users.id').onDelete('cascade')
		)
		.addColumn('reviewed', 'integer', (col) => col.notNull().check(sql`"reviewed" IN (0, 1)`))
		.addColumn('date', 'text', (col) =>
			col.notNull().check(sql`COALESCE("date" = strftime('%Y-%m-%d', "date"), 0)`)
		)
		.addUniqueConstraint('uq_outcomes_userId_date', ['userId', 'date'])
		.modifyEnd(sql`strict`)
		.execute();

	await sql`
		INSERT INTO outcomes_new (id, userId, reviewed, date)
		SELECT id, 'default', reviewed, date FROM outcomes
	`.execute(db);

	await db.schema
		.createTable('outcomes_intentions_new')
		.addColumn('outcomeId', 'integer', (col) =>
			col.notNull().references('outcomes_new.id').onDelete('cascade')
		)
		.addColumn('intentionId', 'integer', (col) =>
			col.notNull().references('intentions.id').onDelete('cascade')
		)
		.addPrimaryKeyConstraint('outcomes_intentions_pk', ['outcomeId', 'intentionId'])
		.modifyEnd(sql`strict, without rowid`)
		.execute();

	await sql`
		INSERT INTO outcomes_intentions_new (outcomeId, intentionId)
		SELECT outcomeId, intentionId FROM outcomes_intentions
	`.execute(db);

	await db.schema
		.createTable('outcome_verdicts_new')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('outcomeId', 'integer', (col) =>
			col.notNull().references('outcomes_new.id').onDelete('cascade')
		)
		.addColumn('goalId', 'integer', (col) =>
			col.notNull().references('goals.id').onDelete('cascade')
		)
		.addColumn('verdict', 'text', (col) =>
			col.notNull().check(sql`"verdict" IN ('enough', 'not_enough', 'day_off')`)
		)
		.addColumn('note', 'text')
		.modifyEnd(sql`strict`)
		.execute();

	await sql`
		INSERT INTO outcome_verdicts_new (id, outcomeId, goalId, verdict, note)
		SELECT id, outcomeId, goalId, verdict, note FROM outcome_verdicts
	`.execute(db);

	await db.schema.dropTable('outcomes_intentions').execute();
	await db.schema.dropTable('outcome_verdicts').execute();
	await db.schema.dropTable('outcomes').execute();

	await db.schema.alterTable('outcomes_new').renameTo('outcomes').execute();
	await db.schema.alterTable('outcomes_intentions_new').renameTo('outcomes_intentions').execute();
	await db.schema.alterTable('outcome_verdicts_new').renameTo('outcome_verdicts').execute();

	await sql`
		CREATE UNIQUE INDEX uq_outcome_verdicts_outcomeId_goalId
		ON outcome_verdicts (outcomeId, goalId)
	`.execute(db);
	await db.schema
		.createIndex('idx_outcomes_intentions_intentionId')
		.on('outcomes_intentions')
		.column('intentionId')
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropIndex('idx_focus_sessions_userId_startedAt').ifExists().execute();
	await db.schema.dropIndex('idx_focus_sessions_userId_day').ifExists().execute();
	await db.schema
		.createIndex('idx_focus_sessions_day')
		.ifNotExists()
		.on('focus_sessions')
		.columns(['day', 'startedAt'])
		.execute();
	await db.schema
		.createIndex('idx_focus_sessions_startedAt')
		.ifNotExists()
		.on('focus_sessions')
		.column('startedAt')
		.execute();
	await db.schema.dropTable('user_settings').execute();
	await db.schema.dropTable('api_tokens').execute();
	await db.schema.dropTable('oauth_accounts').execute();
	await db.schema.dropTable('sessions').execute();
	await db.schema.dropTable('users').execute();
}
