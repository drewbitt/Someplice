import { logger } from '#lib/trpc/middleware/logger.js';
import { authedProcedure, t } from '#lib/trpc/t.js';
import { TRPCError } from '@trpc/server';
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

export const settings = t.router({
	/**
	 * The effective timezone used for every day boundary (stored user setting →
	 * SOMEPLICE_TIMEZONE → UTC).
	 */
	getTimeZone: authedProcedure.use(logger).query(async ({ ctx }) => {
		return getConfiguredTimeZone(getDb(), ctx.user.id);
	}),
	/**
	 * Set the user's timezone. The browser's zone is written once via
	 * `ensureTimeZone`; this is the explicit override.
	 */
	setTimeZone: authedProcedure
		.use(logger)
		.input(TimeZoneSchema)
		.mutation(async ({ ctx, input }) => {
			if (!isValidTimeZone(input.timeZone)) {
				throw new TRPCError({
					code: 'BAD_REQUEST',
					message: `"${input.timeZone}" is not a valid IANA timezone`
				});
			}
			await setUserSetting(getDb(), ctx.user.id, 'timezone', input.timeZone);
			return input.timeZone;
		}),
	/**
	 * Persist the browser's timezone when none is stored and no valid
	 * SOMEPLICE_TIMEZONE is configured — auto-detection on first load.
	 */
	ensureTimeZone: authedProcedure
		.use(logger)
		.input(TimeZoneSchema)
		.mutation(async ({ ctx, input }) => {
			if (!isValidTimeZone(input.timeZone)) {
				throw new TRPCError({
					code: 'BAD_REQUEST',
					message: `"${input.timeZone}" is not a valid IANA timezone`
				});
			}
			const db = getDb();
			const envZone = process.env.SOMEPLICE_TIMEZONE;
			if (!envZone || !isValidTimeZone(envZone)) {
				await setUserSettingIfAbsent(db, ctx.user.id, 'timezone', input.timeZone);
			}
			return getConfiguredTimeZone(db, ctx.user.id);
		})
});
