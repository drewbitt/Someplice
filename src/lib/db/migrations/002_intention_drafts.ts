import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('intention_drafts')
		.addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
		.addColumn('userId', 'text', (col) => col.notNull().references('users.id').onDelete('cascade'))
		.addColumn('goalId', 'integer', (col) =>
			col.notNull().references('goals.id').onDelete('cascade')
		)
		.addColumn('orderNumber', 'integer', (col) => col.notNull().check(sql`"orderNumber" >= 1`))
		.addColumn('text', 'text', (col) => col.notNull())
		.addColumn('subIntentionQualifier', 'text', (col) =>
			col.check(
				sql`"subIntentionQualifier" IS NULL OR (length("subIntentionQualifier") <= 3 AND "subIntentionQualifier" NOT GLOB '*[^a-z]*')`
			)
		)
		.addColumn('createdAt', 'text', (col) =>
			col
				.notNull()
				.check(sql`COALESCE("createdAt" = strftime('%Y-%m-%dT%H:%M:%fZ', "createdAt"), 0)`)
		)
		.addColumn('updatedAt', 'text', (col) =>
			col
				.notNull()
				.check(sql`COALESCE("updatedAt" = strftime('%Y-%m-%dT%H:%M:%fZ', "updatedAt"), 0)`)
		)
		.modifyEnd(sql`strict`)
		.execute();

	await db.schema
		.createIndex('uq_intention_drafts_userId_orderNumber')
		.unique()
		.on('intention_drafts')
		.columns(['userId', 'orderNumber'])
		.execute();

	await db.schema
		.createIndex('idx_intention_drafts_goalId')
		.on('intention_drafts')
		.column('goalId')
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable('intention_drafts').ifExists().execute();
}
