import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

assert.equal(process.getuid?.(), 1000);
const [nodeMajor, nodeMinor, nodePatch] = process.versions.node.split('.').map(Number);
assert.ok(
	nodeMajor > 26 || (nodeMajor === 26 && (nodeMinor > 15 || (nodeMinor === 15 && nodePatch >= 1))),
	`Expected Node >= 26.15.1, got ${process.versions.node}`
);
assert.match(
	new Intl.DateTimeFormat('en-US', {
		timeZone: 'America/New_York',
		timeZoneName: 'short'
	}).format(new Date('2026-06-01T12:00:00Z')),
	/EDT/
);
assert.ok(process.env.DATABASE_PATH);
using db = new DatabaseSync(process.env.DATABASE_PATH, { timeout: 5000 });
assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
assert.deepEqual(
	db
		.prepare('SELECT name FROM kysely_migration ORDER BY name')
		.all()
		.map((row) => row.name),
	['001_initial', '002_intention_drafts']
);

if (process.argv[2] === 'seed') {
	const statement = db.prepare('SELECT 1 AS value');
	assert.ok(Symbol.dispose in statement);
	const dispose = statement[Symbol.dispose];
	assert.ok(typeof dispose === 'function');
	assert.equal(statement.get()?.value, 1);
	dispose.call(statement);
	assert.throws(() => statement.get(), /statement has been finalized/);
	dispose.call(statement);

	using temp = new DatabaseSync(':memory:');
	temp.exec(`
		CREATE TABLE spill(value TEXT);
		WITH RECURSIVE n(x) AS (
			VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000
		)
		INSERT INTO spill SELECT hex(zeroblob(100)) || x FROM n
	`);
	const sorted = temp.prepare('SELECT value FROM spill ORDER BY substr(value,100) DESC').iterate();
	assert.equal(
		sorted.reduce((count) => count + 1, 0),
		100_000
	);

	db.prepare(
		"INSERT OR IGNORE INTO users (id, username, displayName, role, createdAt) VALUES ('default', 'default', 'Default User', 'admin', '2026-01-01T00:00:00.000Z')"
	).run();
	db.prepare(
		"INSERT INTO goals (userId, active, orderNumber, title, color) VALUES ('default', 1, 1, ?, ?)"
	).run('container-persistence-marker', '#ffffff');
	const token = process.env.SMOKE_API_TOKEN || 'spl_container-smoke-token';
	const tokenHash = createHash('sha256').update(token).digest('hex');
	db.prepare(
		"INSERT INTO api_tokens (id, userId, name, tokenPrefix, tokenHash, scopes, lastUsedAt, expiresAt, createdAt) VALUES ('smoke-token', 'default', 'smoke', ?, ?, 'today:read', NULL, NULL, ?)"
	).run(token.slice(0, 12), tokenHash, Date.now());
}
