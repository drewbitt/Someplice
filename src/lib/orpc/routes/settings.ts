import { authed } from '#lib/orpc/base.js';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import {
	getConfiguredTimeZone,
	isValidTimeZone,
	setUserSetting,
	setUserSettingIfAbsent
} from '#lib/db/queries.js';

const TimeZoneSchema = z.object({
	timeZone: z.string()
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
	})
};
