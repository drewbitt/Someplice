import { building } from '$app/env';
import { resolveTimeZone } from '#lib/db/queries.js';
import type { LayoutServerLoad } from './$types';

// The installation timezone the client renders day boundaries in — the same
// zone the server's day math uses. Prerendering runs with no migrated
// database, so the client resolves the zone on mount instead.
export const load: LayoutServerLoad = async () => {
	return building ? { timeZone: null, needsBrowserTimeZone: true } : resolveTimeZone();
};
