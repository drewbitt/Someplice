import { createDb, getDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { getConfiguredTimeZone, resolveDaySettings } from '#lib/db/queries.js';
import type { DB } from '#lib/types/data.js';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { createServerClient } from '../router.js';
import { seedTestUser, testContext } from '#lib/server/auth/test-helpers.js';
import { actions } from '../../../routes/settings/+page.server.js';

type SetTimeZoneArgs = Parameters<NonNullable<typeof actions.setTimeZone>>[0];
const saveSettings = (values: Record<string, string>) =>
	actions.setTimeZone!({
		request: new Request('http://localhost/settings?/setTimeZone', {
			method: 'POST',
			body: new URLSearchParams(values)
		}),
		locals: testContext()
	} as unknown as SetTimeZoneArgs);

describe('settings', () => {
	let db: Kysely<DB>;
	const caller = createServerClient(testContext());

	beforeEach(async () => {
		setDb(createDb(':memory:'));
		db = getDb();
		await runMigrations(db);
		await seedTestUser(db);
	});

	afterEach(async () => {
		await db.destroy();
	});

	it('defaults to UTC and midnight rollover with no stored zone', async () => {
		expect(await getConfiguredTimeZone(db)).toBe('UTC');
		expect((await resolveDaySettings(db)).dayStartHour).toBe(0);
	});

	it('ensureTimeZone writes the browser zone once', async () => {
		expect(await caller.settings.ensureTimeZone({ timeZone: 'America/New_York' })).toBe(
			'America/New_York'
		);
		// a second browser with a different zone must not overwrite the stored one
		expect(await caller.settings.ensureTimeZone({ timeZone: 'Pacific/Kiritimati' })).toBe(
			'America/New_York'
		);
	});

	it('settings form action validates and overrides the stored zone', async () => {
		expect(await saveSettings({ timeZone: 'not-a-zone' })).toMatchObject({ status: 400 });
		expect(await getConfiguredTimeZone(db)).toBe('UTC');
		expect(await saveSettings({ timeZone: 'Asia/Tokyo' })).toEqual({
			savedTimeZone: 'Asia/Tokyo',
			savedDayStartHour: 0
		});
		expect(await getConfiguredTimeZone(db)).toBe('Asia/Tokyo');
	});

	it('SOMEPLICE_TIMEZONE stays authoritative until an explicit settings save', async () => {
		process.env.SOMEPLICE_TIMEZONE = 'Europe/Berlin';
		try {
			expect(await getConfiguredTimeZone(db)).toBe('Europe/Berlin');
			// browser auto-detect must not clobber the operator's env zone
			expect(await caller.settings.ensureTimeZone({ timeZone: 'America/Chicago' })).toBe(
				'Europe/Berlin'
			);
			await saveSettings({ timeZone: 'America/Chicago' });
			expect(await getConfiguredTimeZone(db)).toBe('America/Chicago');
		} finally {
			delete process.env.SOMEPLICE_TIMEZONE;
		}
	});

	it('an invalid SOMEPLICE_TIMEZONE does not block browser auto-detect', async () => {
		process.env.SOMEPLICE_TIMEZONE = 'Europe/Unknown';
		try {
			expect(await caller.settings.ensureTimeZone({ timeZone: 'America/Chicago' })).toBe(
				'America/Chicago'
			);
			expect(await getConfiguredTimeZone(db)).toBe('America/Chicago');
		} finally {
			delete process.env.SOMEPLICE_TIMEZONE;
		}
	});

	it('settings form action validates dayStartHour and preserves omitted hours', async () => {
		expect(await saveSettings({ timeZone: 'UTC', dayStartHour: '-1' })).toMatchObject({
			status: 400
		});
		expect(await saveSettings({ timeZone: 'UTC', dayStartHour: '12' })).toMatchObject({
			status: 400
		});
		expect(await saveSettings({ timeZone: 'UTC', dayStartHour: '5' })).toEqual({
			savedTimeZone: 'UTC',
			savedDayStartHour: 5
		});
		// A partial timezone-only submission must not reset rollover hour to 0.
		expect(await saveSettings({ timeZone: 'Asia/Tokyo' })).toEqual({
			savedTimeZone: 'Asia/Tokyo',
			savedDayStartHour: 5
		});
	});
});
