import { building } from '$app/env';
import { getDb } from '#lib/db/db.js';
import { resolveRequestDaySettings } from '#lib/db/queries.js';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
	if (building || !locals.user) {
		return {
			user: locals.user ?? null,
			authMode: locals.authMode ?? 'none',
			timeZone: null,
			dayStartHour: 0,
			needsBrowserTimeZone: false
		};
	}
	const daySettings = await resolveRequestDaySettings(locals, getDb());
	return {
		user: locals.user,
		authMode: locals.authMode,
		...daySettings
	};
};
