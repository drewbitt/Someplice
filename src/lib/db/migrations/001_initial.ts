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

	await db.schema
		.createTable('user_settings')
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		.addColumn('key', 'text', (col) => col.notNull())
		.addColumn('value', 'text', (col) => col.notNull())
		.addPrimaryKeyConstraint('user_settings_pk', ['userId', 'key'])
		.modifyEnd(sql`strict, without rowid`)
		.execute();

	await db.schema
		.createTable('goals')
		// autoIncrement after the primaryKey prevents reuse of the id after deletion
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		// 0 (false) or 1 (true)
		.addColumn('active', 'integer', (col) => col.notNull().check(sql`"active" IN (0, 1)`))
		.addColumn('orderNumber', 'integer', (col) => col.notNull().check(sql`"orderNumber" >= 0`))
		.addColumn('title', 'text', (col) => col.notNull())
		.addColumn('description', 'text')
		.addColumn('color', 'text', (col) => col.notNull())
		.modifyEnd(sql`strict`)
		.execute();

	await db.schema
		.createTable('intentions')
		// autoIncrement after the primaryKey prevents reuse of the id after deletion
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		.addColumn('goalId', 'integer', (col) => col.notNull())
		.addColumn('orderNumber', 'integer', (col) => col.notNull().check(sql`"orderNumber" >= 0`))
		.addColumn('status', 'text', (col) =>
			col
				.notNull()
				.defaultTo('pending')
				.check(sql`"status" IN ('pending', 'done', 'not_today')`)
		)
		.addColumn('text', 'text', (col) => col.notNull())
		// lowercase letters like a, ab, abc - the sub intention of a goal e.g. 2a), 2b), 2abc)
		.addColumn('subIntentionQualifier', 'text', (col) =>
			col.check(
				sql`"subIntentionQualifier" IS NULL OR (length("subIntentionQualifier") <= 3 AND "subIntentionQualifier" NOT GLOB '*[^a-z]*')`
			)
		)
		.addColumn('day', 'text', (col) =>
			col.notNull().check(sql`COALESCE("day" = strftime('%Y-%m-%d', "day"), 0)`)
		)
		// ISO 8601 date string. COALESCE turns strftime's NULL (unparseable input)
		// into a CHECK failure instead of a NULL that silently passes.
		.addColumn('date', 'text', (col) =>
			col.notNull().check(sql`COALESCE("date" = strftime('%Y-%m-%dT%H:%M:%fZ', "date"), 0)`)
		)
		.addCheckConstraint('intentions_day_matches_date', sql`"day" = substr("date", 1, 10)`)
		.addForeignKeyConstraint('intentions_goalId_fk', ['goalId'], 'goals', ['id'], (fk) =>
			fk.deferrable().initiallyDeferred().onDelete('cascade')
		)
		.modifyEnd(sql`strict`)
		.execute();

	await db.schema
		.createTable('goal_logs')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('goalId', 'integer', (col) =>
			col.notNull().references('goals.id').onDelete('cascade')
		)
		.addColumn('orderNumber', 'integer')
		.addColumn('type', 'text', (col) =>
			col.notNull().check(sql`"type" IN ('start', 'end', 'reorder')`)
		)
		// ISO 8601 date string
		.addColumn('date', 'text', (col) =>
			col.notNull().check(sql`COALESCE("date" = strftime('%Y-%m-%dT%H:%M:%fZ', "date"), 0)`)
		)
		.modifyEnd(sql`strict`)
		.execute();

	await db.schema
		.createTable('outcomes')
		// autoIncrement after the primaryKey prevents reuse of the id after deletion
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		// 0 (false) or 1 (true)
		.addColumn('reviewed', 'integer', (col) => col.notNull().check(sql`"reviewed" IN (0, 1)`))
		// ISO 8601 date string without the time
		.addColumn('date', 'text', (col) =>
			col.notNull().check(sql`COALESCE("date" = strftime('%Y-%m-%d', "date"), 0)`)
		)
		.addUniqueConstraint('uq_outcomes_userId_date', ['userId', 'date'])
		.modifyEnd(sql`strict`)
		.execute();

	await db.schema
		.createTable('outcome_verdicts')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('outcomeId', 'integer', (col) =>
			col.notNull().references('outcomes.id').onDelete('cascade')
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

	await db.schema
		.createTable('priorities')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('goalId', 'integer', (col) =>
			col.notNull().references('goals.id').onDelete('cascade')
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

	await db.schema
		.createTable('focus_sessions')
		.addColumn('id', 'text', (c) => c.primaryKey())
		.addColumn('userId', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
		.addColumn('kind', 'text', (c) =>
			c.notNull().check(sql`kind IN ('pomodoro', 'hourglass', 'break')`)
		)
		.addColumn('status', 'text', (c) =>
			c.notNull().check(sql`status IN ('running', 'paused', 'completed', 'cancelled')`)
		)
		.addColumn('day', 'text', (c) =>
			c.notNull().check(sql`COALESCE("day" = strftime('%Y-%m-%d', "day"), 0)`)
		)
		.addColumn('intentionId', 'integer', (c) => c.references('intentions.id').onDelete('set null'))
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
		.createIndex('idx_oauth_accounts_userId')
		.on('oauth_accounts')
		.column('userId')
		.execute();
	await db.schema.createIndex('idx_api_tokens_userId').on('api_tokens').column('userId').execute();

	// Partial unique index: orderNumber must be unique among *active* goals per user.
	await sql`
		CREATE UNIQUE INDEX uq_goals_active_orderNumber
		ON goals (userId, orderNumber) WHERE active = 1
	`.execute(db);
	await db.schema
		.createIndex('idx_goals_userId_active_orderNumber')
		.on('goals')
		.columns(['userId', 'active', 'orderNumber'])
		.execute();

	// One slot per orderNumber per day per user, also serving day lookups in display order.
	await sql`
		CREATE UNIQUE INDEX uq_intentions_userId_day_orderNumber
		ON intentions (userId, day, orderNumber)
	`.execute(db);
	await db.schema.createIndex('idx_intentions_goalId').on('intentions').column('goalId').execute();

	await db.schema
		.createIndex('idx_goal_logs_goalId_id')
		.on('goal_logs')
		.columns(['goalId', 'id'])
		.execute();

	await sql`
		CREATE UNIQUE INDEX uq_outcome_verdicts_outcomeId_goalId
		ON outcome_verdicts (outcomeId, goalId)
	`.execute(db);
	await db.schema
		.createIndex('idx_outcome_verdicts_goalId')
		.on('outcome_verdicts')
		.column('goalId')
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
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable('focus_sessions').execute();
	await db.schema.dropTable('priorities').execute();
	await db.schema.dropTable('outcome_verdicts').execute();
	await db.schema.dropTable('outcomes').execute();
	await db.schema.dropTable('goal_logs').execute();
	await db.schema.dropTable('intentions').execute();
	await db.schema.dropTable('goals').execute();
	await db.schema.dropTable('user_settings').execute();
	await db.schema.dropTable('api_tokens').execute();
	await db.schema.dropTable('oauth_accounts').execute();
	await db.schema.dropTable('sessions').execute();
	await db.schema.dropTable('users').execute();
}
