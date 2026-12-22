import { DatabaseSync } from 'node:sqlite';
import { expect, test as base, type Page } from '@playwright/test';

export { expect };

export const test = base.extend<{
	allowExpectedErrors: (pattern: RegExp) => void;
}>({
	allowExpectedErrors: [
		async ({ context }, use) => {
			const allowed: RegExp[] = [];
			const unexpected: string[] = [];
			const isAllowed = (entry: string) => allowed.some((pattern) => pattern.test(entry));
			const attach = (page: Page) => {
				page.on('pageerror', (error) => {
					const entry = `pageerror: ${error.message}`;
					if (!isAllowed(entry)) unexpected.push(entry);
				});
				page.on('console', (message) => {
					if (message.type() !== 'error') return;
					const entry = `console.error: ${message.text()}`;
					if (!isAllowed(entry)) unexpected.push(entry);
				});
				page.on('response', (response) => {
					if (response.status() < 500) return;
					const entry = `http ${response.status()}: ${response.url()}`;
					if (!isAllowed(entry)) unexpected.push(entry);
				});
			};
			for (const existing of context.pages()) attach(existing);
			context.on('page', attach);
			await use((pattern) => {
				allowed.push(pattern);
			});
			expect(unexpected, 'Unexpected browser or server errors').toEqual([]);
		},
		{ auto: true }
	]
});

export function openTestDb() {
	const db = new DatabaseSync(process.env.DATABASE_PATH!);
	db.exec('PRAGMA foreign_keys = ON');
	db.function('regexp', { deterministic: true }, (regex, text) =>
		typeof regex === 'string' && typeof text === 'string'
			? new RegExp(regex).test(text)
				? 1
				: 0
			: null
	);
	return db;
}

export function resetTestDb() {
	const db = openTestDb();
	try {
		db.exec(
			`DELETE FROM focus_sessions;
			 DELETE FROM goals;
			 DELETE FROM outcomes;
			 DELETE FROM settings;
			 DELETE FROM user_settings;
			 DELETE FROM api_tokens;
			 DELETE FROM sessions;
			 DELETE FROM oauth_accounts;
			 INSERT OR IGNORE INTO users (id, username, displayName, role, createdAt)
			 VALUES ('default', 'default', 'Default User', 'admin', '2026-01-01T00:00:00.000Z');`
		);
	} finally {
		db.close();
	}
}
