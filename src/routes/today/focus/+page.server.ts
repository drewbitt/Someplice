import { getDb } from '#lib/db/db.js';
import { resolveRequestDaySettings } from '#lib/db/queries.js';
import { wallClockInZone } from '#lib/utils/index.js';
import { loadRecentIntentions } from '#lib/server/today.js';
import { orpcLoad } from '#lib/orpc/load.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	event.depends('app:focus-plan');
	const { timeZone, dayStartHour } = await resolveRequestDaySettings(event.locals, getDb());
	const now = wallClockInZone(timeZone, new Date(), dayStartHour);
	const today = now.toISOString().slice(0, 10);
	const [goals, intentions, recent, focusState] = await orpcLoad(event, (caller) =>
		Promise.all([
			caller.goals.list(1),
			caller.intentions.list({ startDate: now, endDate: now }),
			loadRecentIntentions(caller, now),
			caller.focus.state()
		])
	);
	return { today, goals, intentions, recentIntentions: recent, focusState };
};
