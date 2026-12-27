import { sql, type Kysely } from 'kysely';
import type { DB } from '../types/data';
import { DEFAULT_USER_ID, type UserId } from '../types/auth';
import { getDb } from './db';
import { dateKeyInZone, wallClockInZone } from '../utils';
import { dbLogger } from '../utils/logger';

/**
 * Link an intention to an outcome, ignoring an already-existing link.
 * @returns true when the link was inserted.
 */
export const linkIntentionToOutcome = async (
	db: Kysely<DB>,
	outcomeId: number,
	intentionId: number
): Promise<boolean> => {
	const row = await db
		.insertInto('outcomes_intentions')
		.values({ outcomeId, intentionId })
		.onConflict((oc) => oc.doNothing())
		.returning('outcomeId')
		.executeTakeFirst();
	return row !== undefined;
};

/**
 * Delete any of the given outcomes (owned by `userId`) that no longer have intentions or verdicts linked.
 */
export const deleteOrphanedOutcomes = async (
	db: Kysely<DB>,
	outcomeIds: number[],
	userId?: UserId
): Promise<void> => {
	const ids = [...new Set(outcomeIds)];
	if (ids.length === 0) return;
	await db
		.deleteFrom('outcomes')
		.where(sql<boolean>`"id" IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`)
		.$if(userId !== undefined, (qb) => qb.where('userId', '=', userId!))
		.where((eb) =>
			eb.and([
				eb.not(
					eb.exists(
						eb
							.selectFrom('outcomes_intentions')
							.select('outcomeId')
							.whereRef('outcomes_intentions.outcomeId', '=', 'outcomes.id')
					)
				),
				eb.not(
					eb.exists(
						eb
							.selectFrom('outcome_verdicts')
							.select('outcomeId')
							.whereRef('outcome_verdicts.outcomeId', '=', 'outcomes.id')
					)
				)
			])
		)
		.execute();
};

export const isValidTimeZone = (timeZone: string): boolean => {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone });
		return true;
	} catch {
		return false;
	}
};

export const getSetting = async (db: Kysely<DB>, key: string): Promise<string | null> => {
	const row = await db
		.selectFrom('settings')
		.select('value')
		.where('key', '=', key)
		.executeTakeFirst();
	return row?.value ?? null;
};

export const setSetting = async (db: Kysely<DB>, key: string, value: string): Promise<void> => {
	await db
		.insertInto('settings')
		.values({ key, value })
		.onConflict((oc) => oc.column('key').doUpdateSet({ value }))
		.execute();
};

export const getUserSetting = async (
	db: Kysely<DB>,
	userId: UserId,
	key: string
): Promise<string | null> => {
	const row = await db
		.selectFrom('user_settings')
		.select('value')
		.where('userId', '=', userId)
		.where('key', '=', key)
		.executeTakeFirst();
	return row?.value ?? null;
};

export const setUserSetting = async (
	db: Kysely<DB>,
	userId: UserId,
	key: string,
	value: string
): Promise<void> => {
	await db
		.insertInto('user_settings')
		.values({ userId, key, value })
		.onConflict((oc) => oc.columns(['userId', 'key']).doUpdateSet({ value }))
		.execute();
};

/** Write-once per-user setting insert: keeps the existing row on conflict. */
export const setUserSettingIfAbsent = async (
	db: Kysely<DB>,
	userId: UserId,
	key: string,
	value: string
): Promise<void> => {
	await db
		.insertInto('user_settings')
		.values({ userId, key, value })
		.onConflict((oc) => oc.columns(['userId', 'key']).doNothing())
		.execute();
};

/**
 * The timezone every day boundary uses for a user, server and client alike:
 * the stored per-user `timezone` setting (written once from the browser's
 * `Intl.DateTimeFormat().resolvedOptions().timeZone`, changeable via the
 * settings API), then the `SOMEPLICE_TIMEZONE` env var for headless
 * operators, then UTC. `TZ` is deliberately NOT read — it is exactly the
 * server-vs-browser mismatch this setting replaces.
 */
export function defaultTimeZone(): string {
	const envZone = process.env.SOMEPLICE_TIMEZONE;
	if (envZone && isValidTimeZone(envZone)) {
		return envZone;
	}
	if (envZone) dbLogger.error(`SOMEPLICE_TIMEZONE is not a valid IANA zone: ${envZone}; using UTC`);
	return 'UTC';
}

export const MAX_DAY_START_HOUR = 11;

export const isValidDayStartHour = (hour: number): boolean =>
	Number.isInteger(hour) && hour >= 0 && hour <= MAX_DAY_START_HOUR;

export const parseDayStartHour = (raw: string | null | undefined): number => {
	if (raw == null || raw.trim() === '') return 0;
	const parsed = Number(raw);
	if (isValidDayStartHour(parsed)) return parsed;
	dbLogger.error(`user_settings.dayStartHour holds an invalid hour: ${raw}; using 0`);
	return 0;
};

export interface DaySettings {
	timeZone: string;
	dayStartHour: number;
	needsBrowserTimeZone: boolean;
}

export async function resolveDaySettings(
	db: Kysely<DB> = getDb(),
	userId: UserId = DEFAULT_USER_ID
): Promise<DaySettings> {
	const rows = await db
		.selectFrom('user_settings')
		.select(['key', 'value'])
		.where('userId', '=', userId)
		.where('key', 'in', ['timezone', 'dayStartHour'])
		.execute();
	const storedTz = rows.find((r) => r.key === 'timezone')?.value ?? null;
	const dayStartHour = parseDayStartHour(rows.find((r) => r.key === 'dayStartHour')?.value);

	if (storedTz !== null) {
		if (isValidTimeZone(storedTz)) {
			return { timeZone: storedTz, dayStartHour, needsBrowserTimeZone: false };
		}
		dbLogger.error(`user_settings.timezone holds an invalid IANA zone: ${storedTz}; using UTC`);
		return { timeZone: 'UTC', dayStartHour, needsBrowserTimeZone: false };
	}
	const envZone = process.env.SOMEPLICE_TIMEZONE;
	if (envZone && isValidTimeZone(envZone)) {
		return { timeZone: envZone, dayStartHour, needsBrowserTimeZone: false };
	}
	return { timeZone: defaultTimeZone(), dayStartHour, needsBrowserTimeZone: true };
}

/** Memoize day settings per request on `event.locals` so layout and page loaders share one query. */
export function resolveRequestDaySettings(
	locals: App.Locals,
	db: Kysely<DB> = getDb()
): Promise<DaySettings> {
	if (!locals.user) {
		return Promise.resolve({
			timeZone: defaultTimeZone(),
			dayStartHour: 0,
			needsBrowserTimeZone: false
		});
	}
	return (locals.daySettings ??= resolveDaySettings(db, locals.user.id));
}

export async function resolveTimeZone(db: Kysely<DB> = getDb(), userId: UserId = DEFAULT_USER_ID) {
	const { timeZone, needsBrowserTimeZone } = await resolveDaySettings(db, userId);
	return { timeZone, needsBrowserTimeZone };
}

export const getConfiguredTimeZone = async (
	db: Kysely<DB> = getDb(),
	userId: UserId = DEFAULT_USER_ID
): Promise<string> => (await resolveDaySettings(db, userId)).timeZone;

export const getConfiguredDayKey = async (
	db: Kysely<DB> = getDb(),
	userId: UserId = DEFAULT_USER_ID,
	instant: Date = new Date()
): Promise<string> => {
	const { timeZone, dayStartHour } = await resolveDaySettings(db, userId);
	return dateKeyInZone(timeZone, instant, dayStartHour);
};

/** node:sqlite throws plain Errors for constraint violations — detect unique/PK kinds. */
export const isUniqueViolation = (error: unknown): boolean => {
	if (!(error instanceof Error)) return false;
	const errcode = (error as { errcode?: number }).errcode;
	return (
		errcode === 2067 ||
		errcode === 1555 ||
		error.message.includes('UNIQUE constraint failed') ||
		error.message.includes('PRIMARY KEY constraint failed')
	);
};

/** Wall-clock "now" in the user's configured zone & dayStartHour (fake-Z Date convention). */
export const configuredZoneNow = async (
	db: Kysely<DB> = getDb(),
	userId: UserId = DEFAULT_USER_ID
): Promise<Date> => {
	const { timeZone, dayStartHour } = await resolveDaySettings(db, userId);
	return wallClockInZone(timeZone, new Date(), dayStartHour);
};
