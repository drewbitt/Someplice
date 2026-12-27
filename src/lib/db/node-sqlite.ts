import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
	CompiledQuery,
	SqliteAdapter,
	type DatabaseConnection,
	type TransactionSettings
} from 'kysely';
import { BaseSqliteDialect, GenericSqliteDriver } from 'kysely-generic-sqlite';

class NodeSqliteAdapter extends SqliteAdapter {
	// SQLite DDL is transactional. Let the Migrator wrap migrations so a
	// mid-DDL failure rolls back instead of leaving partial tables.
	override get supportsTransactionalDdl(): boolean {
		return true;
	}
}

/**
 * Serializes connection acquisition across concurrent async transactions so two
 * requests on the singleton SQLite connection never collide with
 * "cannot start a transaction within a transaction".
 */
class ConnectionMutex {
	#promise?: Promise<void>;
	#resolve?: () => void;

	async lock(): Promise<void> {
		while (this.#promise) {
			await this.#promise;
		}
		({ promise: this.#promise, resolve: this.#resolve } = Promise.withResolvers<void>());
	}

	unlock(): void {
		const resolve = this.#resolve;
		this.#promise = undefined;
		this.#resolve = undefined;
		resolve?.();
	}
}

class NodeSqliteDriver extends GenericSqliteDriver {
	readonly #mutex = new ConnectionMutex();

	override async acquireConnection(): Promise<DatabaseConnection> {
		await this.#mutex.lock();
		return super.acquireConnection();
	}

	override async releaseConnection(): Promise<void> {
		this.#mutex.unlock();
	}

	override async beginTransaction(
		connection: DatabaseConnection,
		settings?: TransactionSettings
	): Promise<void> {
		// Use BEGIN IMMEDIATE for write transactions so WAL lock-upgrade contention
		// honors busy_timeout instead of immediately throwing SQLITE_BUSY.
		const statement = settings?.accessMode === 'read only' ? 'begin deferred' : 'begin immediate';
		await connection.executeQuery(CompiledQuery.raw(statement));
	}
}

class NodeSqliteDialect extends BaseSqliteDialect {
	constructor(executor: ConstructorParameters<typeof GenericSqliteDriver>[0]) {
		super(() => new NodeSqliteDriver(executor));
	}

	override createAdapter(): NodeSqliteAdapter {
		return new NodeSqliteAdapter();
	}
}

// The supported Node runtime has statement disposal since v26.8.0.
// The current @types/node declarations still lack it.
declare module 'node:sqlite' {
	interface StatementSync {
		[Symbol.dispose](): void;
	}
}

// node:sqlite's StatementSync differs from better-sqlite3: bind params are
// spread into statement calls rather than passed as an array, and there is no
// `stmt.reader` flag, so read-vs-write is derived from `stmt.columns()`.
// Rows are spread into plain objects since node:sqlite returns
// null-prototype records.
export function createNodeSqliteDialect(database: DatabaseSync) {
	return new NodeSqliteDialect(() => ({
		db: database,
		query: (_isSelect, sql, parameters) => {
			using stmt = database.prepare(sql);
			const params = parameters as SQLInputValue[];
			if (stmt.columns().length > 0) {
				return { rows: stmt.all(...params).map((row) => ({ ...row })) };
			}
			const { changes, lastInsertRowid } = stmt.run(...params);
			return {
				rows: [],
				insertId: BigInt(lastInsertRowid),
				numAffectedRows: BigInt(changes)
			};
		},
		iterator: (_isSelect, sql, parameters) => {
			const params = parameters as SQLInputValue[];
			return (function* () {
				using stmt = database.prepare(sql);
				for (const row of stmt.iterate(...params)) {
					yield { ...row };
				}
			})();
		},
		close: () => database.close()
	}));
}
