import type { Kysely } from 'kysely';
import { z } from 'zod';
import { FOCUS_KINDS, FOCUS_STATUSES } from '#lib/focus.js';
import { GOAL_LOG_TYPES, INTENTION_STATUSES, VERDICTS } from '#lib/orpc/enums.js';
import { MAX_DAY_START_HOUR, resolveDaySettings } from '#lib/db/queries.js';
import { loadTimerPreferences, TimerPreferences } from '#lib/orpc/routes/focus.js';
import type { AuthUser } from '#lib/types/auth.js';
import type { DB } from '#lib/types/data.js';

export const UserExportSchema = z.object({
	version: z.literal(1),
	exportedAt: z.string(),
	user: z.object({
		username: z.string(),
		displayName: z.string().nullable(),
		timeZone: z.string(),
		dayStartHour: z.number().int().min(0).max(MAX_DAY_START_HOUR)
	}),
	timerPreferences: TimerPreferences,
	goals: z.array(
		z.object({
			id: z.number().int(),
			active: z.number().int(),
			orderNumber: z.number().int(),
			title: z.string(),
			description: z.string().nullable(),
			color: z.string()
		})
	),
	goalLogs: z.array(
		z.object({
			id: z.number().int(),
			goalId: z.number().int(),
			orderNumber: z.number().int().nullable(),
			type: z.enum(GOAL_LOG_TYPES),
			date: z.string()
		})
	),
	intentions: z.array(
		z.object({
			id: z.number().int(),
			goalId: z.number().int(),
			orderNumber: z.number().int(),
			status: z.enum(INTENTION_STATUSES),
			text: z.string(),
			subIntentionQualifier: z.string().nullable(),
			day: z.string(),
			date: z.string()
		})
	),
	outcomes: z.array(
		z.object({
			id: z.number().int(),
			date: z.string(),
			reviewed: z.boolean()
		})
	),
	outcomeVerdicts: z.array(
		z.object({
			id: z.number().int(),
			outcomeId: z.number().int(),
			goalId: z.number().int(),
			verdict: z.enum(VERDICTS),
			note: z.string().nullable()
		})
	),
	priorities: z.array(
		z.object({
			id: z.number().int(),
			goalId: z.number().int(),
			text: z.string(),
			description: z.string().nullable(),
			checkInDate: z.string().nullable(),
			createdAt: z.string(),
			completedAt: z.string().nullable(),
			reflection: z.string().nullable()
		})
	),
	focusSessions: z.array(
		z.object({
			id: z.string(),
			kind: z.enum(FOCUS_KINDS),
			status: z.enum(FOCUS_STATUSES),
			day: z.string(),
			intentionId: z.number().int().nullable(),
			intentionText: z.string().nullable(),
			plannedSeconds: z.number().int(),
			elapsedSeconds: z.number().int(),
			startedAt: z.number().int(),
			lastStartedAt: z.number().int().nullable(),
			endedAt: z.number().int().nullable(),
			revision: z.number().int()
		})
	),
	intentionDrafts: z.array(
		z.object({
			id: z.number().int(),
			goalId: z.number().int(),
			orderNumber: z.number().int(),
			text: z.string(),
			subIntentionQualifier: z.string().nullable(),
			createdAt: z.string(),
			updatedAt: z.string()
		})
	)
});

export type UserExport = z.output<typeof UserExportSchema>;

/** Builds a portable, secret-free JSON export of a single user's Someplice data in one consistent snapshot. */
export async function buildUserExport(db: Kysely<DB>, user: AuthUser): Promise<UserExport> {
	return db
		.transaction()
		.setAccessMode('read only')
		.execute(async (trx) => {
			const [
				{ timeZone, dayStartHour },
				timerPreferences,
				goals,
				goalLogs,
				intentions,
				outcomes,
				outcomeVerdicts,
				priorities,
				focusSessions,
				intentionDrafts
			] = await Promise.all([
				resolveDaySettings(trx, user.id),
				loadTimerPreferences(trx, user.id),
				trx
					.selectFrom('goals')
					.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
					.where('userId', '=', user.id)
					.orderBy('id', 'asc')
					.execute(),
				trx
					.selectFrom('goal_logs')
					.innerJoin('goals', 'goals.id', 'goal_logs.goalId')
					.select([
						'goal_logs.id',
						'goal_logs.goalId',
						'goal_logs.orderNumber',
						'goal_logs.type',
						'goal_logs.date'
					])
					.where('goals.userId', '=', user.id)
					.orderBy('goal_logs.id', 'asc')
					.execute(),
				trx
					.selectFrom('intentions')
					.select([
						'id',
						'goalId',
						'orderNumber',
						'status',
						'text',
						'subIntentionQualifier',
						'day',
						'date'
					])
					.where('userId', '=', user.id)
					.orderBy('day', 'asc')
					.orderBy('orderNumber', 'asc')
					.execute(),
				trx
					.selectFrom('outcomes')
					.select(['id', 'date', 'reviewed'])
					.where('userId', '=', user.id)
					.orderBy('date', 'asc')
					.execute(),
				trx
					.selectFrom('outcome_verdicts')
					.innerJoin('outcomes', 'outcomes.id', 'outcome_verdicts.outcomeId')
					.select([
						'outcome_verdicts.id',
						'outcome_verdicts.outcomeId',
						'outcome_verdicts.goalId',
						'outcome_verdicts.verdict',
						'outcome_verdicts.note'
					])
					.where('outcomes.userId', '=', user.id)
					.orderBy('outcome_verdicts.id', 'asc')
					.execute(),
				trx
					.selectFrom('priorities')
					.innerJoin('goals', 'goals.id', 'priorities.goalId')
					.select([
						'priorities.id',
						'priorities.goalId',
						'priorities.text',
						'priorities.description',
						'priorities.checkInDate',
						'priorities.createdAt',
						'priorities.completedAt',
						'priorities.reflection'
					])
					.where('goals.userId', '=', user.id)
					.orderBy('priorities.id', 'asc')
					.execute(),
				trx
					.selectFrom('focus_sessions')
					.select([
						'id',
						'kind',
						'status',
						'day',
						'intentionId',
						'intentionText',
						'plannedSeconds',
						'elapsedSeconds',
						'startedAt',
						'lastStartedAt',
						'endedAt',
						'revision'
					])
					.where('userId', '=', user.id)
					.orderBy('startedAt', 'asc')
					.execute(),
				trx
					.selectFrom('intention_drafts')
					.select([
						'id',
						'goalId',
						'orderNumber',
						'text',
						'subIntentionQualifier',
						'createdAt',
						'updatedAt'
					])
					.where('userId', '=', user.id)
					.orderBy('orderNumber', 'asc')
					.execute()
			]);

			return {
				version: 1,
				exportedAt: new Date().toISOString(),
				user: {
					username: user.username,
					displayName: user.displayName,
					timeZone,
					dayStartHour
				},
				timerPreferences,
				goals: goals.map((g) => ({ ...g, id: g.id! })),
				goalLogs: goalLogs.map((l) => ({ ...l, id: l.id! })),
				intentions: intentions.map((i) => ({ ...i, id: i.id! })),
				outcomes: outcomes.map((o) => ({
					id: o.id!,
					date: o.date,
					reviewed: Boolean(o.reviewed)
				})),
				outcomeVerdicts: outcomeVerdicts.map((v) => ({ ...v, id: v.id! })),
				priorities: priorities.map((p) => ({ ...p, id: p.id! })),
				focusSessions,
				intentionDrafts: intentionDrafts.map((d) => ({ ...d, id: d.id! }))
			};
		});
}
