import { createRouterClient } from '@orpc/server';
import { z } from 'zod';
import { sql } from 'kysely';
import { getDb } from '#lib/db/db.js';
import { configuredZoneNow } from '#lib/db/queries.js';
import type { UserId } from '#lib/types/auth.js';
import {
	journeyDates,
	loadJourneyGoals,
	type JourneyWindow
} from '#lib/components/journey/windows.js';
import { authed } from '../base.js';
import type { Context } from '../context.js';
import { getGoalsForDates } from './goals.js';
import { intentions } from './intentions.js';
import { outcomes } from './outcomes.js';
import { priorities } from './priorities.js';

const journeySubRouter = { intentions, outcomes, priorities };
const createSubClient = (context: Context) => createRouterClient(journeySubRouter, { context });
type JourneyClient = ReturnType<typeof createSubClient>;

function completedWork(userId: UserId) {
	return getDb()
		.selectFrom('focus_sessions')
		.where('focus_sessions.userId', '=', userId)
		.where('focus_sessions.status', '=', 'completed')
		.where('focus_sessions.elapsedSeconds', '>', 0)
		.where('focus_sessions.kind', 'in', ['pomodoro', 'hourglass']);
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
			.leftJoin('intentions', 'intentions.id', 'focus_sessions.intentionId')
			.select([
				'focus_sessions.id',
				'focus_sessions.day',
				'focus_sessions.intentionText',
				'focus_sessions.elapsedSeconds',
				'focus_sessions.kind',
				'intentions.goalId'
			])
			.where('focus_sessions.day', '>=', startDate.toISOString().slice(0, 10))
			.where('focus_sessions.day', '<=', endDate.toISOString().slice(0, 10))
			.orderBy('focus_sessions.startedAt', 'desc')
			.orderBy('focus_sessions.id')
			.execute()
	]);
	const focusByDate: JourneyWindow['focusByDate'] = {};
	for (const { day, kind, goalId, ...session } of focusRows) {
		if (kind !== 'break') {
			(focusByDate[day] ??= []).push({ kind, goalId: goalId ?? null, ...session });
		}
	}
	const [verdicts, goalsByDay] = await Promise.all([
		client.outcomes.verdictsByOutcomeIds({
			outcomeIds: outcomeRows.flatMap((outcome) => (outcome.id === null ? [] : [outcome.id]))
		}),
		getGoalsForDates(
			journeyDates({
				intentionsByDate,
				outcomes: outcomeRows,
				completedPriorities,
				focusByDate
			}).map((date) => new Date(date)),
			userId
		)
	]);
	const rows = {
		intentionsByDate,
		outcomes: outcomeRows,
		verdicts,
		completedPriorities,
		focusByDate
	};
	return {
		...rows,
		goalsByDate: await loadJourneyGoals(rows, (date) =>
			Promise.resolve(goalsByDay.get(date.toISOString().slice(0, 10)) ?? [[], []])
		)
	};
}

export const journey = {
	page: authed
		.input(z.object({ before: z.iso.date() }).optional())
		.handler(async ({ context, input }) => {
			const limit = 15;
			const branchLimit = limit + 1;
			const userId = context.user.id;
			const before = input?.before;
			const db = getDb();
			const endDate = before ? new Date(before) : await configuredZoneNow(db, userId);
			if (before) endDate.setUTCDate(endDate.getUTCDate() - 1);
			const intentionsBefore = before !== undefined ? sql`AND "day" < ${before}` : sql``;
			const outcomesBefore = before !== undefined ? sql`AND "date" < ${before}` : sql``;
			const prioritiesBefore =
				before !== undefined ? sql`AND "priorities"."completedAt" < ${before}` : sql``;
			const focusBefore = before !== undefined ? sql`AND "day" < ${before}` : sql``;

			const { rows: dates } = await sql<{ day: string }>`
				SELECT day FROM (
					SELECT day FROM (
						SELECT "day"
						FROM "intentions"
						WHERE "userId" = ${userId} ${intentionsBefore}
						GROUP BY "day"
						ORDER BY "day" DESC
						LIMIT ${branchLimit}
					)
					UNION
					SELECT day FROM (
						SELECT "date" AS day
						FROM "outcomes"
						WHERE "userId" = ${userId} ${outcomesBefore}
						ORDER BY "date" DESC
						LIMIT ${branchLimit}
					)
					UNION
					SELECT day FROM (
						SELECT DISTINCT substr("priorities"."completedAt", 1, 10) AS day
						FROM "priorities"
						INNER JOIN "goals" ON "goals"."id" = "priorities"."goalId"
						WHERE "goals"."userId" = ${userId}
						  AND "priorities"."completedAt" IS NOT NULL
						  ${prioritiesBefore}
						ORDER BY day DESC
						LIMIT ${branchLimit}
					)
					UNION
					SELECT day FROM (
						SELECT DISTINCT "day"
						FROM "focus_sessions"
						WHERE "userId" = ${userId}
						  AND "status" = 'completed'
						  AND "elapsedSeconds" > 0
						  AND "kind" IN ('pomodoro', 'hourglass')
						  ${focusBefore}
						ORDER BY "day" DESC
						LIMIT ${branchLimit}
					)
				) AS journey_days
				ORDER BY day DESC
				LIMIT ${branchLimit}
			`.execute(db);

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
