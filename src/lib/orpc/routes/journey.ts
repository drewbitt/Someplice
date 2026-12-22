import { createRouterClient } from '@orpc/server';
import { z } from 'zod';
import { sql } from 'kysely';
import { getDb } from '#lib/db/db.js';
import { configuredZoneNow } from '#lib/db/queries.js';
import type { UserId } from '#lib/types/auth.js';
import { loadJourneyGoals, type JourneyWindow } from '#lib/components/journey/windows.js';
import { authed } from '../base.js';
import type { Context } from '../context.js';
import { getGoalsOnDate } from './goals.js';
import { intentions } from './intentions.js';
import { outcomes } from './outcomes.js';
import { priorities } from './priorities.js';

const journeySubRouter = { intentions, outcomes, priorities };
const createSubClient = (context: Context) => createRouterClient(journeySubRouter, { context });
type JourneyClient = ReturnType<typeof createSubClient>;

function completedWork(userId: UserId) {
	return getDb()
		.selectFrom('focus_sessions')
		.where('userId', '=', userId)
		.where('status', '=', 'completed')
		.where('elapsedSeconds', '>', 0)
		.where('kind', 'in', ['pomodoro', 'hourglass']);
}

async function loadWindow(
	client: JourneyClient,
	userId: UserId,
	startDate: Date,
	endDate: Date
): Promise<JourneyWindow> {
	const range = { startDate, endDate };
	const [intentionsByDate, outcomeRows, completedPriorities, focusRows] = await Promise.all([
		client.intentions.listByDate(range),
		client.outcomes.list({ ...range, order: 'desc', orderBy: 'date' }),
		client.priorities.listCompleted(range),
		completedWork(userId)
			.select(['id', 'day', 'intentionText', 'elapsedSeconds', 'kind'])
			.where('day', '>=', startDate.toISOString().slice(0, 10))
			.where('day', '<=', endDate.toISOString().slice(0, 10))
			.orderBy('startedAt', 'desc')
			.orderBy('id')
			.execute()
	]);
	const verdicts = await client.outcomes.verdictsByOutcomeIds({
		outcomeIds: outcomeRows.flatMap((outcome) => (outcome.id === null ? [] : [outcome.id]))
	});
	const focusByDate: JourneyWindow['focusByDate'] = {};
	for (const { day, kind, ...session } of focusRows) {
		if (kind !== 'break') (focusByDate[day] ??= []).push({ kind, ...session });
	}
	const rows = {
		intentionsByDate,
		outcomes: outcomeRows,
		verdicts,
		completedPriorities,
		focusByDate
	};
	return {
		...rows,
		goalsByDate: await loadJourneyGoals(rows, (date) => getGoalsOnDate(date, userId))
	};
}

export const journey = {
	page: authed
		.input(z.object({ before: z.iso.date() }).optional())
		.handler(async ({ context, input }) => {
			const limit = 15;
			const userId = context.user.id;
			const before = input?.before;
			const db = getDb();
			const endDate = before ? new Date(before) : await configuredZoneNow(db, userId);
			if (before) endDate.setUTCDate(endDate.getUTCDate() - 1);
			const dates = await db
				.selectFrom(
					db
						.selectFrom('intentions')
						.select(sql<string>`DATE(date)`.as('day'))
						.where('userId', '=', userId)
						.union(db.selectFrom('outcomes').select('date as day').where('userId', '=', userId))
						.union(
							db
								.selectFrom('priorities')
								.innerJoin('goals', 'goals.id', 'priorities.goalId')
								.select(sql<string>`DATE(priorities.completedAt)`.as('day'))
								.where('goals.userId', '=', userId)
								.where('priorities.completedAt', 'is not', null)
						)
						.union(completedWork(userId).select('day'))
						.as('journey_days')
				)
				.select('day')
				.$if(before !== undefined, (query) => query.where('day', '<', before!))
				.orderBy('day', 'desc')
				.limit(limit + 1)
				.execute();

			const oldest = dates.slice(0, limit).at(-1)?.day;
			const newest = dates[0] ? new Date(dates[0].day) : endDate;
			const windowEnd = newest > endDate ? newest : endDate;
			return {
				window: await loadWindow(
					createSubClient(context),
					userId,
					oldest ? new Date(oldest) : endDate,
					windowEnd
				),
				oldestLoadedDate: oldest ?? before ?? endDate.toISOString().slice(0, 10),
				hasMore: dates.length > limit
			};
		}),
	day: authed.input(z.iso.date()).handler(({ context, input }) => {
		const date = new Date(input);
		return loadWindow(createSubClient(context), context.user.id, date, date);
	})
};
