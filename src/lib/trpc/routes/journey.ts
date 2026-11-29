import { z } from 'zod';
import { sql } from 'kysely';
import { getDb } from '#lib/db/db.js';
import { configuredZoneNow } from '#lib/db/queries.js';
import { loadJourneyGoals, type JourneyWindow } from '#lib/components/journey/windows.js';
import { procedure, t } from '../t.js';
import { getGoalsOnDate } from './goals.js';
import { intentions } from './intentions.js';
import { outcomes } from './outcomes.js';
import { priorities } from './priorities.js';

const createCaller = t.createCallerFactory(t.router({ intentions, outcomes, priorities }));
type JourneyCaller = ReturnType<typeof createCaller>;

function completedWork() {
	return getDb()
		.selectFrom('focus_sessions')
		.where('status', '=', 'completed')
		.where('elapsedSeconds', '>', 0)
		.where('kind', 'in', ['pomodoro', 'hourglass']);
}

async function loadWindow(
	caller: JourneyCaller,
	startDate: Date,
	endDate: Date
): Promise<JourneyWindow> {
	const range = { startDate, endDate };
	const [intentionsByDate, outcomes, completedPriorities, focusRows] = await Promise.all([
		caller.intentions.listByDate(range),
		caller.outcomes.list({ ...range, order: 'desc', orderBy: 'date' }),
		caller.priorities.listCompleted(range),
		completedWork()
			.select(['id', 'day', 'intentionText', 'elapsedSeconds', 'kind'])
			.where('day', '>=', startDate.toISOString().slice(0, 10))
			.where('day', '<=', endDate.toISOString().slice(0, 10))
			.orderBy('startedAt', 'desc')
			.orderBy('id')
			.execute()
	]);
	const verdicts = await caller.outcomes.verdictsByOutcomeIds({
		outcomeIds: outcomes.flatMap((outcome) => (outcome.id === null ? [] : [outcome.id]))
	});
	const focusByDate: JourneyWindow['focusByDate'] = {};
	for (const { day, kind, ...session } of focusRows) {
		if (kind !== 'break') (focusByDate[day] ??= []).push({ kind, ...session });
	}
	const rows = { intentionsByDate, outcomes, verdicts, completedPriorities, focusByDate };
	return { ...rows, goalsByDate: await loadJourneyGoals(rows, getGoalsOnDate) };
}

export const journey = t.router({
	page: procedure
		.input(z.object({ before: z.iso.date() }).optional())
		.query(async ({ ctx, input }) => {
			const limit = 15;
			const before = input?.before;
			const endDate = before ? new Date(before) : await configuredZoneNow();
			if (before) endDate.setUTCDate(endDate.getUTCDate() - 1);
			const db = getDb();
			const dates = await db
				.selectFrom(
					db
						.selectFrom('intentions')
						.select(sql<string>`DATE(date)`.as('day'))
						.union(db.selectFrom('outcomes').select('date as day'))
						.union(
							db
								.selectFrom('priorities')
								.select(sql<string>`DATE(completedAt)`.as('day'))
								.where('completedAt', 'is not', null)
						)
						.union(completedWork().select('day'))
						.as('journey_days')
				)
				.select('day')
				.$if(before !== undefined, (query) => query.where('day', '<', before!))
				.orderBy('day', 'desc')
				.limit(limit + 1)
				.execute();

			const oldest = dates.slice(0, limit).at(-1)?.day;
			const newest = dates[0] ? new Date(dates[0].day) : endDate;
			// The first page includes today and any later intention day. Older pages
			// include the entire span up to the cursor, including days without intentions.
			const windowEnd = newest > endDate ? newest : endDate;
			return {
				window: await loadWindow(createCaller(ctx), oldest ? new Date(oldest) : endDate, windowEnd),
				oldestLoadedDate: oldest ?? before ?? endDate.toISOString().slice(0, 10),
				hasMore: dates.length > limit
			};
		}),
	day: procedure.input(z.iso.date()).query(({ ctx, input }) => {
		const date = new Date(input);
		return loadWindow(createCaller(ctx), date, date);
	})
});
