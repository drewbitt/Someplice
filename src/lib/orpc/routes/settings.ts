import { authed } from '#lib/orpc/base.js';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import {
	getConfiguredTimeZone,
	isValidDayStartHour,
	isValidTimeZone,
	MAX_DAY_START_HOUR,
	resolveDaySettings,
	setUserSetting,
	setUserSettingIfAbsent
} from '#lib/db/queries.js';

const TimeZoneSchema = z.object({
	timeZone: z.string()
});

const DayStartHourSchema = z.object({
	dayStartHour: z.number().int().min(0).max(MAX_DAY_START_HOUR)
});

export const settings = {
	/**
	 * The effective timezone used for every day boundary (stored user setting →
	 * SOMEPLICE_TIMEZONE → UTC).
	 */
	getTimeZone: authed.route({ method: 'GET' }).handler(async ({ context }) => {
		return getConfiguredTimeZone(getDb(), context.user.id);
	}),
	/**
	 * Set the user's timezone. The browser's zone is written once via
	 * `ensureTimeZone`; this is the explicit override.
	 */
	setTimeZone: authed.input(TimeZoneSchema).handler(async ({ context, input }) => {
		if (!isValidTimeZone(input.timeZone)) {
			throw new ORPCError('BAD_REQUEST', {
				message: `"${input.timeZone}" is not a valid IANA timezone`
			});
		}
		await setUserSetting(getDb(), context.user.id, 'timezone', input.timeZone);
		return input.timeZone;
	}),
	/**
	 * Persist the browser's timezone when none is stored and no valid
	 * SOMEPLICE_TIMEZONE is configured — auto-detection on first load.
	 */
	ensureTimeZone: authed.input(TimeZoneSchema).handler(async ({ context, input }) => {
		if (!isValidTimeZone(input.timeZone)) {
			throw new ORPCError('BAD_REQUEST', {
				message: `"${input.timeZone}" is not a valid IANA timezone`
			});
		}
		const db = getDb();
		const envZone = process.env.SOMEPLICE_TIMEZONE;
		if (!envZone || !isValidTimeZone(envZone)) {
			await setUserSettingIfAbsent(db, context.user.id, 'timezone', input.timeZone);
		}
		return getConfiguredTimeZone(db, context.user.id);
	}),
	/** Hour of day (0–11) at which a new logical day begins in the user's timezone. */
	getDayStartHour: authed.route({ method: 'GET' }).handler(async ({ context }) => {
		return (await resolveDaySettings(getDb(), context.user.id)).dayStartHour;
	}),
	/** Set the user's day rollover hour (0 = midnight, 5 = 5:00 AM, etc.). */
	setDayStartHour: authed.input(DayStartHourSchema).handler(async ({ context, input }) => {
		if (!isValidDayStartHour(input.dayStartHour)) {
			throw new ORPCError('BAD_REQUEST', {
				message: `Day start hour must be an integer between 0 and ${MAX_DAY_START_HOUR}`
			});
		}
		await setUserSetting(getDb(), context.user.id, 'dayStartHour', String(input.dayStartHour));
		return input.dayStartHour;
	})
};
