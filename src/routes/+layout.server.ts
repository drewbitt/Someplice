import { building } from '$app/env';
import { getDb } from '#lib/db/db.js';
import { resolveDaySettings } from '#lib/db/queries.js';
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
	const daySettings = await resolveDaySettings(getDb(), locals.user.id);
	return {
		user: locals.user,
		authMode: locals.authMode,
		...daySettings
	};
};
