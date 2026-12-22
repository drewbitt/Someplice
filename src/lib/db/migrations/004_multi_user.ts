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

	// Rebuild tenant tables and their FK children so every tenant table enforces
	// REFERENCES users(id) ON DELETE CASCADE while PRAGMA foreign_keys = ON stays intact.
	await db.schema
		.createTable('goals_new')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('userId', 'text', (col) =>
			col.notNull().defaultTo('default').references('users.id').onDelete('cascade')
		)
		.addColumn('active', 'integer', (col) => col.notNull().check(sql`"active" IN (0, 1)`))
		.addColumn('orderNumber', 'integer', (col) => col.notNull().check(sql`"orderNumber" >= 0`))
		.addColumn('title', 'text', (col) => col.notNull())
		.addColumn('description', 'text')
		.addColumn('color', 'text', (col) => col.notNull())
		.modifyEnd(sql`strict`)
		.execute();

	await sql`
		INSERT INTO goals_new (id, userId, active, orderNumber, title, description, color)
		SELECT id, 'default', active, orderNumber, title, description, color FROM goals
	`.execute(db);

	await db.schema
		.createTable('intentions_new')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('userId', 'text', (col) =>
			col.notNull().defaultTo('default').references('users.id').onDelete('cascade')
		)
		.addColumn('goalId', 'integer', (col) => col.notNull())
		.addColumn('orderNumber', 'integer', (col) => col.notNull().check(sql`"orderNumber" >= 0`))
		.addColumn('status', 'text', (col) =>
			col
				.notNull()
				.defaultTo('pending')
				.check(sql`"status" IN ('pending', 'done', 'not_today')`)
		)
		.addColumn('text', 'text', (col) => col.notNull())
		.addColumn('subIntentionQualifier', 'text', (col) =>
			col.check(sql`"subIntentionQualifier" REGEXP '^[a-z]{0,3}$'`)
		)
		.addColumn('date', 'text', (col) =>
			col.notNull().check(sql`COALESCE("date" = strftime('%Y-%m-%dT%H:%M:%fZ', "date"), 0)`)
		)
		.addForeignKeyConstraint('intentions_goalId_fk', ['goalId'], 'goals_new', ['id'], (fk) =>
			fk.deferrable().initiallyDeferred().onDelete('cascade')
		)
		.modifyEnd(sql`strict`)
		.execute();

	await sql`
		INSERT INTO intentions_new (id, userId, goalId, orderNumber, status, text, subIntentionQualifier, date)
		SELECT id, 'default', goalId, orderNumber, status, text, subIntentionQualifier, date FROM intentions
	`.execute(db);

	await db.schema
		.createTable('goal_logs_new')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('goalId', 'integer', (col) =>
			col.notNull().references('goals_new.id').onDelete('cascade')
		)
		.addColumn('orderNumber', 'integer')
		.addColumn('type', 'text', (col) =>
			col.notNull().check(sql`"type" IN ('start', 'end', 'reorder')`)
		)
		.addColumn('date', 'text', (col) =>
			col.notNull().check(sql`COALESCE("date" = strftime('%Y-%m-%dT%H:%M:%fZ', "date"), 0)`)
		)
		.modifyEnd(sql`strict`)
		.execute();

	await sql`
		INSERT INTO goal_logs_new (id, goalId, orderNumber, type, date)
		SELECT id, goalId, orderNumber, type, date FROM goal_logs
	`.execute(db);

	await db.schema
		.createTable('priorities_new')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('goalId', 'integer', (col) =>
			col.notNull().references('goals_new.id').onDelete('cascade')
		)
		.addColumn('text', 'text', (col) => col.notNull())
		.addColumn('description', 'text')
		.addColumn('checkInDate', 'text', (col) =>
			col.check(
				sql`"checkInDate" IS NULL OR COALESCE("checkInDate" = strftime('%Y-%m-%d', "checkInDate"), 0)`
			)
		)
		.addColumn('createdAt', 'text', (col) =>
			col
				.notNull()
				.check(sql`COALESCE("createdAt" = strftime('%Y-%m-%dT%H:%M:%fZ', "createdAt"), 0)`)
		)
		.addColumn('completedAt', 'text', (col) =>
			col.check(
				sql`"completedAt" IS NULL OR COALESCE("completedAt" = strftime('%Y-%m-%dT%H:%M:%fZ', "completedAt"), 0)`
			)
		)
		.addColumn('reflection', 'text')
		.modifyEnd(sql`strict`)
		.execute();

	await sql`
		INSERT INTO priorities_new (id, goalId, text, description, checkInDate, createdAt, completedAt, reflection)
		SELECT id, goalId, text, description, checkInDate, createdAt, completedAt, reflection FROM priorities
	`.execute(db);

	await db.schema
		.createTable('focus_sessions_new')
		.addColumn('id', 'text', (c) => c.primaryKey())
		.addColumn('userId', 'text', (c) =>
			c.notNull().defaultTo('default').references('users.id').onDelete('cascade')
		)
		.addColumn('kind', 'text', (c) =>
			c.notNull().check(sql`kind IN ('pomodoro', 'hourglass', 'break')`)
		)
		.addColumn('status', 'text', (c) =>
			c.notNull().check(sql`status IN ('running', 'paused', 'completed', 'cancelled')`)
		)
		.addColumn('day', 'text', (c) => c.notNull())
		.addColumn('intentionId', 'integer', (c) =>
			c.references('intentions_new.id').onDelete('set null')
		)
		.addColumn('intentionText', 'text')
		.addColumn('plannedSeconds', 'integer', (c) =>
			c.notNull().check(sql`plannedSeconds BETWEEN 60 AND 10800`)
		)
		.addColumn('elapsedSeconds', 'integer', (c) =>
			c
				.notNull()
				.defaultTo(0)
				.check(sql`elapsedSeconds >= 0 AND elapsedSeconds <= plannedSeconds`)
		)
		.addColumn('startedAt', 'integer', (c) => c.notNull())
		.addColumn('lastStartedAt', 'integer')
		.addColumn('endedAt', 'integer')
		.addColumn('revision', 'integer', (c) => c.notNull().defaultTo(0))
		.addCheckConstraint(
			'focus_session_state',
			sql`(status = 'running' AND lastStartedAt IS NOT NULL AND endedAt IS NULL) OR (status = 'paused' AND kind = 'hourglass' AND lastStartedAt IS NULL AND endedAt IS NULL) OR (status IN ('completed', 'cancelled') AND lastStartedAt IS NULL AND endedAt IS NOT NULL)`
		)
		.modifyEnd(sql`strict`)
		.execute();

	await sql`
		INSERT INTO focus_sessions_new (
			id, userId, kind, status, day, intentionId, intentionText,
			plannedSeconds, elapsedSeconds, startedAt, lastStartedAt, endedAt, revision
		)
		SELECT
			id, 'default', kind, status, day, intentionId, intentionText,
			plannedSeconds, elapsedSeconds, startedAt, lastStartedAt, endedAt, revision
		FROM focus_sessions
	`.execute(db);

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
			col.notNull().references('intentions_new.id').onDelete('cascade')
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
			col.notNull().references('goals_new.id').onDelete('cascade')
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

	// Drop old child tables before parents, then rename rebuilt tables into place.
	await db.schema.dropTable('outcomes_intentions').execute();
	await db.schema.dropTable('outcome_verdicts').execute();
	await db.schema.dropTable('outcomes').execute();
	await db.schema.dropTable('focus_sessions').execute();
	await db.schema.dropTable('goal_logs').execute();
	await db.schema.dropTable('priorities').execute();
	await db.schema.dropTable('intentions').execute();
	await db.schema.dropTable('goals').execute();

	await db.schema.alterTable('goals_new').renameTo('goals').execute();
	await db.schema.alterTable('intentions_new').renameTo('intentions').execute();
	await db.schema.alterTable('goal_logs_new').renameTo('goal_logs').execute();
	await db.schema.alterTable('priorities_new').renameTo('priorities').execute();
	await db.schema.alterTable('focus_sessions_new').renameTo('focus_sessions').execute();
	await db.schema.alterTable('outcomes_new').renameTo('outcomes').execute();
	await db.schema.alterTable('outcomes_intentions_new').renameTo('outcomes_intentions').execute();
	await db.schema.alterTable('outcome_verdicts_new').renameTo('outcome_verdicts').execute();

	// Recreate tenant-scoped & FK indexes (dropping obsolete single-user indexes).
	await sql`
		CREATE UNIQUE INDEX uq_goals_active_orderNumber
		ON goals (userId, orderNumber) WHERE active = 1
	`.execute(db);
	await db.schema
		.createIndex('idx_goals_userId_active_orderNumber')
		.on('goals')
		.columns(['userId', 'active', 'orderNumber'])
		.execute();

	await sql`
		CREATE UNIQUE INDEX uq_intentions_date_orderNumber
		ON intentions (userId, DATE(date), orderNumber)
	`.execute(db);
	await db.schema
		.createIndex('idx_intentions_userId_date')
		.on('intentions')
		.columns(['userId', 'date'])
		.execute();
	await db.schema.createIndex('idx_intentions_goalId').on('intentions').column('goalId').execute();

	await db.schema
		.createIndex('idx_goal_logs_goalId_date')
		.on('goal_logs')
		.columns(['goalId', 'date'])
		.execute();

	await sql`
		CREATE UNIQUE INDEX uq_priorities_active_goalId
		ON priorities (goalId) WHERE completedAt IS NULL
	`.execute(db);
	await sql`
		CREATE INDEX idx_priorities_completed
		ON priorities (goalId, completedAt DESC) WHERE completedAt IS NOT NULL
	`.execute(db);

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
	await sql`
		CREATE INDEX idx_focus_sessions_intentionId
		ON focus_sessions (intentionId) WHERE intentionId IS NOT NULL
	`.execute(db);

	await sql`
		CREATE UNIQUE INDEX uq_outcome_verdicts_outcomeId_goalId
		ON outcome_verdicts (outcomeId, goalId)
	`.execute(db);
	await db.schema
		.createIndex('idx_outcome_verdicts_goalId')
		.on('outcome_verdicts')
		.column('goalId')
		.execute();
	await db.schema
		.createIndex('idx_outcomes_intentions_intentionId')
		.on('outcomes_intentions')
		.column('intentionId')
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	// Restore pre-004 index names expected by 003/001 down migrations before dropping multi-user tables.
	await db.schema.dropIndex('idx_priorities_completed').ifExists().execute();
	await db.schema.dropIndex('idx_outcome_verdicts_goalId').ifExists().execute();
	await db.schema.dropIndex('idx_focus_sessions_intentionId').ifExists().execute();
	await db.schema.dropIndex('idx_focus_sessions_userId_startedAt').ifExists().execute();
	await db.schema.dropIndex('idx_focus_sessions_userId_day').ifExists().execute();
	await db.schema.dropIndex('idx_intentions_userId_date').ifExists().execute();
	await db.schema.dropIndex('idx_goals_userId_active_orderNumber').ifExists().execute();
	await db.schema
		.createIndex('idx_intentions_date')
		.ifNotExists()
		.on('intentions')
		.column('date')
		.execute();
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
	// Note: down() assumes tenant tables are empty (or dropped by prior down steps);
	// delete remaining rows before dropping users to satisfy foreign keys cleanly.
	await sql`DELETE FROM users`.execute(db);
	await db.schema.dropTable('users').execute();
}
