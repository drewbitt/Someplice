import { getDb } from '#lib/db/db.js';
import { configuredZoneNow } from '#lib/db/queries.js';
import { recentIntentions } from '#lib/server/today.js';
import { trpcLoad } from '#lib/trpc/middleware/trpc-load.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	event.depends('app:focus-plan');
	const now = await configuredZoneNow(getDb(), event.locals.user?.id);
	const today = now.toISOString().slice(0, 10);
	const [goals, intentions, recent] = await Promise.all([
		trpcLoad(event, (caller) => caller.goals.list(1)),
		trpcLoad(event, (caller) => caller.intentions.list({ startDate: now, endDate: now })),
		recentIntentions(event, now)
	]);
	return { today, goals, intentions, recentIntentions: recent };
};
