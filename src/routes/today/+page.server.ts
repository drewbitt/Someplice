import { getDb } from '#lib/db/db.js';
import { resolveRequestDaySettings } from '#lib/db/queries.js';
import { wallClockInZone } from '#lib/utils/index.js';
import type { PageServerLoad } from './$types';
import { loadRecentIntentions } from '#lib/server/today.js';
import { orpcLoad } from '#lib/orpc/load.js';

export const load = (async (event) => {
	const { timeZone, dayStartHour } = await resolveRequestDaySettings(event.locals, getDb());
	const now = wallClockInZone(timeZone, new Date(), dayStartHour);
	const startOfZoneDay = new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
	);
	return await orpcLoad(event, async (t) => {
		const [goals, intentions, intentionsOnLatestDate, priorities, inactiveGoals, recent] =
			await Promise.all([
				t.goals.list(1),
				t.intentions.list({ startDate: now, endDate: now }),
				t.intentions.intentionsOnLatestDate({ before: startOfZoneDay.toISOString() }),
				t.priorities.list({ activeOnly: true }),
				// Intentions on inactive goals still render (greyed); without them the
				// day list silently hides pending rows. listGoalsSortedByDate recovers
				// the orderNumber an archived goal had (archive resets it to 0).
				t.goals.listGoalsSortedByDate(0),
				loadRecentIntentions(t, startOfZoneDay)
			]);
		let hasOutstandingOutcome = false;
		if (intentionsOnLatestDate.length > 0) {
			const date = new Date(intentionsOnLatestDate[0].date);
			const outcomes = await t.outcomes.list({ startDate: date, endDate: date });
			hasOutstandingOutcome = !outcomes[0]?.reviewed;
		}
		return {
			today: now.toISOString().slice(0, 10),
			goals,
			intentions,
			intentionsOnLatestDate,
			priorities,
			inactiveGoals,
			recentIntentions: recent,
			hasOutstandingOutcome
		};
	});
}) satisfies PageServerLoad;
