import { getDb } from '#lib/db/db.js';
import { configuredZoneNow } from '#lib/db/queries.js';
import { loadRecentIntentions } from '#lib/server/today.js';
import { orpcLoad } from '#lib/orpc/load.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	event.depends('app:focus-plan');
	const now = await configuredZoneNow(getDb(), event.locals.user?.id);
	const today = now.toISOString().slice(0, 10);
	const [goals, intentions, recent] = await orpcLoad(event, (caller) =>
		Promise.all([
			caller.goals.list(1),
			caller.intentions.list({ startDate: now, endDate: now }),
			loadRecentIntentions(caller, now)
		])
	);
	return { today, goals, intentions, recentIntentions: recent };
};
