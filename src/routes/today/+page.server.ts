import { getDb } from '#lib/db/db.js';
import { resolveRequestDaySettings } from '#lib/db/queries.js';
import { goalsForJourneyDay, wallClockInZone } from '#lib/utils/index.js';
import { getGoalsOnDate } from '#lib/orpc/routes/goals.js';
import type { Goal } from '#lib/orpc/types.js';
import type { PageServerLoad } from './$types';
import { loadRecentIntentions } from '#lib/server/today.js';
import { orpcLoad } from '#lib/orpc/load.js';

export const load = (async (event) => {
	event.depends('app:today');
	const { timeZone, dayStartHour } = await resolveRequestDaySettings(event.locals, getDb());
	const now = wallClockInZone(timeZone, new Date(), dayStartHour);
	const startOfZoneDay = new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
	);
	return await orpcLoad(event, async (t) => {
		const [goals, intentions, intentionsOnLatestDate, priorities, recent, focusState, drafts] =
			await Promise.all([
				t.goals.list(1),
				t.intentions.list({ startDate: now, endDate: now }),
				t.intentions.intentionsOnLatestDate({ before: startOfZoneDay.toISOString() }),
				t.priorities.list({ activeOnly: true }),
				loadRecentIntentions(t, startOfZoneDay),
				t.focus.state(),
				t.drafts.list()
			]);
		const activeGoalIds = new Set(goals.map((g) => g.id));
		const needsInactiveGoals = intentions.some((i) => !activeGoalIds.has(i.goalId));
		const latestDate =
			intentionsOnLatestDate.length > 0 ? new Date(intentionsOnLatestDate[0].date) : null;
		const [inactiveGoals, latestOutcomes] = await Promise.all([
			// Intentions on inactive goals still render (greyed); without them the
			// day list silently hides pending rows. listGoalsSortedByDate recovers
			// the orderNumber an archived goal had (archive resets it to 0).
			needsInactiveGoals ? t.goals.listGoalsSortedByDate(0) : Promise.resolve([]),
			latestDate
				? t.outcomes.list({ startDate: latestDate, endDate: latestDate })
				: Promise.resolve([])
		]);
		const hasOutstandingOutcome = latestDate !== null && !latestOutcomes[0]?.reviewed;
		let reviewGoals: Goal[] = [];
		if (hasOutstandingOutcome && latestDate) {
			const [activeOnDate, archivedOnDate] = await getGoalsOnDate(
				latestDate,
				event.locals.user!.id
			);
			reviewGoals = goalsForJourneyDay(activeOnDate, archivedOnDate, intentionsOnLatestDate);
		}
		return {
			today: now.toISOString().slice(0, 10),
			goals,
			intentions,
			intentionsOnLatestDate,
			priorities,
			inactiveGoals,
			recentIntentions: recent,
			hasOutstandingOutcome,
			reviewGoals,
			focusState,
			drafts
		};
	});
}) satisfies PageServerLoad;
