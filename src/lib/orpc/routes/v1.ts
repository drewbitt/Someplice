import { randomUUID } from 'node:crypto';
import { createRouterClient, ORPCError } from '@orpc/server';
import { sql } from 'kysely';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import {
	configuredZoneNow,
	getConfiguredDayKey,
	MAX_DAY_START_HOUR,
	resolveDaySettings
} from '#lib/db/queries.js';
import { elapsedSeconds, FOCUS_DEFAULTS, FOCUS_KINDS, MAX_FOCUS_MINUTES } from '#lib/focus.js';
import { dateKeyInZone } from '#lib/utils/index.js';
import { authed, scoped } from '../base.js';
import type { Context } from '../context.js';
import { INTENTION_STATUSES, VERDICTS } from '../enums.js';
import type { JourneyWindow } from '#lib/components/journey/windows.js';
import { goals } from './goals.js';
import { intentions, IntentionsSchema } from './intentions.js';
import { journey } from './journey.js';
import { outcomes } from './outcomes.js';
import { priorities, PrioritySchema } from './priorities.js';
import { focus, loadTimerPreferences, TimerPreferences } from './focus.js';
import { buildUserExport, UserExportSchema } from '#lib/server/export.js';
import { parseIntentionDraft } from '#lib/utils/intentions-parser.js';
import { groupNotDones, intentionMatchKey } from '#lib/utils/notDones.js';

const internalRouter = { goals, intentions, priorities, focus, outcomes, journey };
const internal = (context: Context) => createRouterClient(internalRouter, { context });

const PUBLIC_INTENTION_COLUMNS = [
	'id',
	'goalId',
	'orderNumber',
	'status',
	'text',
	'subIntentionQualifier',
	'date'
] as const;

const PUBLIC_PRIORITY_COLUMNS = [
	'id',
	'goalId',
	'text',
	'description',
	'checkInDate',
	'createdAt',
	'completedAt',
	'reflection'
] as const;

const PersistedId = z.number().int().positive();

const PublicGoalSchema = z.object({
	id: PersistedId,
	active: z.number().int(),
	orderNumber: z.number().int(),
	title: z.string(),
	description: z.string().nullable(),
	color: z.string()
});

const PublicIntentionSchema = IntentionsSchema.extend({
	id: PersistedId,
	date: z.string(),
	day: z.string()
});

const PublicPrioritySchema = PrioritySchema.extend({
	id: PersistedId,
	checkInDate: z.string().nullable()
});

const GoalWithPrioritySchema = PublicGoalSchema.extend({
	priority: PublicPrioritySchema.nullable()
});

const PublicVerdictSchema = z.object({
	goalId: PersistedId,
	verdict: z.enum(VERDICTS),
	note: z.string().nullable()
});

const PublicOutcomeSummarySchema = z.object({
	id: PersistedId,
	date: z.string(),
	reviewed: z.boolean()
});

const PublicOutcomeSchema = PublicOutcomeSummarySchema.extend({
	verdicts: z.array(PublicVerdictSchema)
});

const PublicJourneyFocusSessionSchema = z.object({
	id: z.string(),
	kind: z.enum(['pomodoro', 'hourglass']),
	intentionText: z.string().nullable(),
	elapsedSeconds: z.number().int()
});

const PublicJourneyWindowSchema = z.object({
	intentionsByDate: z.record(z.string(), z.array(PublicIntentionSchema)),
	goalsByDate: z.record(z.string(), z.array(PublicGoalSchema)),
	outcomes: z.array(PublicOutcomeSummarySchema),
	verdicts: z.array(
		PublicVerdictSchema.extend({
			id: PersistedId,
			outcomeId: PersistedId
		})
	),
	completedPriorities: z.array(PublicPrioritySchema),
	focusByDate: z.record(z.string(), z.array(PublicJourneyFocusSessionSchema))
});

function toPublicJourneyWindow(window: JourneyWindow) {
	return {
		intentionsByDate: Object.fromEntries(
			Object.entries(window.intentionsByDate).map(([day, rows]) => [
				day,
				rows.map(toPublicIntention)
			])
		),
		goalsByDate: Object.fromEntries(
			Object.entries(window.goalsByDate).map(([day, rows]) => [
				day,
				rows.map((g) => ({
					id: g.id!,
					active: g.active,
					orderNumber: g.orderNumber,
					title: g.title,
					description: g.description,
					color: g.color
				}))
			])
		),
		outcomes: window.outcomes.map((o) => ({
			id: o.id!,
			date: o.date,
			reviewed: Boolean(o.reviewed)
		})),
		verdicts: window.verdicts.map((v) => ({
			id: v.id!,
			outcomeId: v.outcomeId,
			goalId: v.goalId,
			verdict: v.verdict,
			note: v.note
		})),
		completedPriorities: window.completedPriorities.map((p) => ({ ...p, id: p.id! })),
		focusByDate: window.focusByDate
	};
}

function toPublicIntention<
	T extends {
		id: number | null;
		goalId: number;
		orderNumber: number;
		status: (typeof INTENTION_STATUSES)[number];
		text: string;
		subIntentionQualifier: string | null;
		date: string;
	}
>(row: T) {
	return { ...row, id: row.id!, day: row.date.slice(0, 10) };
}

const FocusSessionOutputSchema = z.object({
	id: z.string(),
	kind: z.enum(FOCUS_KINDS),
	status: z.string(),
	day: z.string(),
	intentionId: z.number().int().nullable(),
	intentionText: z.string().nullable(),
	plannedSeconds: z.number().int(),
	elapsedSeconds: z.number().int(),
	startedAt: z.number().int(),
	lastStartedAt: z.number().int().nullable(),
	endedAt: z.number().int().nullable(),
	revision: z.number().int()
});

const FocusStateOutputSchema = z.object({
	now: z.number().int(),
	day: z.string(),
	active: FocusSessionOutputSchema.nullable(),
	latest: FocusSessionOutputSchema.nullable(),
	recent: z.array(FocusSessionOutputSchema),
	totals: z.object({
		pomodoros: z.number().int(),
		seconds: z.number().int()
	}),
	credits: z.object({
		day: z.string(),
		byIntention: z.record(
			z.string(),
			z.object({ pomodoros: z.number().int(), seconds: z.number().int() })
		)
	}),
	intentions: z.array(
		z.object({
			id: PersistedId,
			goalId: PersistedId,
			text: z.string(),
			goalTitle: z.string(),
			goalColor: z.string()
		})
	),
	creditIntentions: z.array(
		z.object({
			id: PersistedId,
			text: z.string(),
			goalTitle: z.string()
		})
	),
	preferences: TimerPreferences
});

export const MeOutputSchema = z.object({
	id: z.string(),
	username: z.string(),
	displayName: z.string().nullable(),
	role: z.enum(['admin', 'user']),
	timeZone: z.string(),
	dayStartHour: z.number().int().min(0).max(MAX_DAY_START_HOUR),
	day: z.string(),
	scopes: z.array(z.string())
});

export const TodayOutputSchema = z.object({
	day: z.string().describe('Current calendar day in the user timezone (YYYY-MM-DD).'),
	goals: z.array(
		z.object({
			id: PersistedId,
			title: z.string(),
			color: z.string(),
			orderNumber: z.number().int()
		})
	),
	intentions: z.array(
		z.object({
			id: PersistedId,
			goalId: PersistedId,
			text: z.string(),
			status: z.enum(INTENTION_STATUSES),
			orderNumber: z.number().int(),
			subIntentionQualifier: z.string().nullable()
		})
	),
	nextAction: z
		.object({
			id: PersistedId,
			goalId: PersistedId,
			text: z.string(),
			status: z.enum(INTENTION_STATUSES),
			orderNumber: z.number().int(),
			subIntentionQualifier: z.string().nullable()
		})
		.nullable()
		.describe('First pending intention for today, or null if none.'),
	timer: z
		.object({
			kind: z.enum(FOCUS_KINDS),
			status: z.string(),
			startedOn: z.string(),
			intentionId: z.number().int().nullable(),
			intentionText: z.string().nullable(),
			remainingSeconds: z.number().int(),
			endsAt: z.string().nullable()
		})
		.nullable(),
	hasOutstandingReview: z
		.boolean()
		.describe('True when the most recent prior day with intentions has not been reviewed yet.'),
	outstandingReviewDate: z
		.string()
		.nullable()
		.describe('YYYY-MM-DD date awaiting review, or null.'),
	notDones: z
		.array(
			z.object({
				id: PersistedId,
				goalId: PersistedId,
				text: z.string(),
				status: z.enum(INTENTION_STATUSES),
				day: z.string(),
				subIntentionQualifier: z.string().nullable(),
				missCount: z
					.number()
					.int()
					.nonnegative()
					.describe('Consecutive unfinished days (pending only; deferred items do not increment).')
			})
		)
		.describe('Unfinished or deferred intentions from the prior 3 days not yet added today.')
});

export type TodaySnapshot = z.output<typeof TodayOutputSchema>;

export function formatTodayPlainText(data: TodaySnapshot): string {
	const goalOrder = new Map(data.goals.map((g) => [g.id, g.orderNumber]));
	const lines: string[] = [`Today (${data.day})`];

	if (data.hasOutstandingReview && data.outstandingReviewDate) {
		lines.push(`Review due: ${data.outstandingReviewDate}`);
	}

	if (data.timer) {
		const mins = Math.floor(data.timer.remainingSeconds / 60);
		const secs = data.timer.remainingSeconds % 60;
		const label = data.timer.intentionText ? ` — ${data.timer.intentionText}` : '';
		lines.push(
			`Timer: ${data.timer.kind} (${data.timer.status}, ${mins}m${String(secs).padStart(2, '0')}s left)${label}`
		);
	} else {
		lines.push('Timer: idle');
	}

	lines.push('', 'Intentions:');
	if (data.intentions.length === 0) {
		lines.push('  (none)');
	} else {
		for (const item of data.intentions) {
			const mark = item.status === 'done' ? '[x]' : item.status === 'not_today' ? '[-]' : '[ ]';
			const slot = goalOrder.get(item.goalId);
			const prefix = slot ? `${slot}${item.subIntentionQualifier ?? ''}) ` : '';
			lines.push(`- ${mark} ${prefix}${item.text}`);
		}
	}

	if (data.notDones.length > 0) {
		lines.push('', 'NotDones:');
		for (const item of data.notDones) {
			const slot = goalOrder.get(item.goalId);
			const parens = ')'.repeat(1 + item.missCount);
			const prefix = slot ? `${slot}${item.subIntentionQualifier ?? ''}${parens} ` : '';
			lines.push(`- ${prefix}${item.text}`);
		}
	}

	lines.push('', 'Goals:');
	if (data.goals.length === 0) {
		lines.push('  (none)');
	} else {
		for (const goal of data.goals) {
			lines.push(`- ${goal.orderNumber}) ${goal.title}`);
		}
	}

	return `${lines.join('\n')}\n`;
}

export const v1 = {
	me: authed
		.route({
			method: 'GET',
			path: '/me',
			summary: 'Get authenticated user profile, timezone, and token scopes',
			description: 'Works with any valid Bearer token regardless of scopes.',
			tags: ['Auth']
		})
		.output(MeOutputSchema)
		.handler(async ({ context }) => {
			const { timeZone, dayStartHour } = await resolveDaySettings(getDb(), context.user.id);
			const day = dateKeyInZone(timeZone, new Date(), dayStartHour);
			return {
				id: context.user.id,
				username: context.user.username,
				displayName: context.user.displayName,
				role: context.user.role,
				timeZone,
				dayStartHour,
				day,
				scopes: context.scopes ? [...context.scopes] : []
			};
		}),

	today: scoped('today:read')
		.route({
			method: 'GET',
			path: '/today',
			summary:
				"Get today's active goals, intentions, nextAction, focus timer, review status, and NotDones",
			description:
				'Supports Accept: text/plain or ?format=text for compact status-bar and terminal output.',
			tags: ['Today']
		})
		.input(z.object({ format: z.enum(['json', 'text']).optional() }).optional())
		.output(TodayOutputSchema)
		.handler(async ({ context }) => {
			const userId = context.user.id;
			return await getDb()
				.transaction()
				.setAccessMode('read only')
				.execute(async (db) => {
					const now = Date.now();
					const day = await getConfiguredDayKey(db, userId, new Date(now));
					const [year, month, dom] = day.split('-').map(Number);
					const dayMinus3 = new Date(Date.UTC(year, month - 1, dom - 3)).toISOString().slice(0, 10);
					const [goalRows, intentionRows, active, recentRows, latestPriorDay] = await Promise.all([
						db
							.selectFrom('goals')
							.select(['id', 'title', 'color', 'orderNumber'])
							.where('userId', '=', userId)
							.where('active', '=', 1)
							.orderBy('orderNumber')
							.execute(),
						db
							.selectFrom('intentions')
							.select(['id', 'goalId', 'text', 'status', 'orderNumber', 'subIntentionQualifier'])
							.where('userId', '=', userId)
							.where('day', '=', day)
							.orderBy('orderNumber')
							.execute(),
						db
							.selectFrom('focus_sessions')
							.select([
								'kind',
								'status',
								'day',
								'intentionId',
								'intentionText',
								'plannedSeconds',
								'elapsedSeconds',
								'lastStartedAt'
							])
							.where('userId', '=', userId)
							.where('status', 'in', ['running', 'paused'])
							.executeTakeFirst(),
						db
							.selectFrom('intentions')
							.select([
								'id',
								'goalId',
								'orderNumber',
								'status',
								'text',
								'subIntentionQualifier',
								'date'
							])
							.where('userId', '=', userId)
							.where('day', '>=', dayMinus3)
							.where('day', '<', day)
							.orderBy('day', 'asc')
							.orderBy('orderNumber', 'asc')
							.execute(),
						db
							.selectFrom('intentions')
							.select('day')
							.where('userId', '=', userId)
							.where('day', '<', day)
							.orderBy('day', 'desc')
							.limit(1)
							.executeTakeFirst()
					]);
					const latestOutcome = latestPriorDay
						? await db
								.selectFrom('outcomes')
								.select('reviewed')
								.where('userId', '=', userId)
								.where('date', '=', latestPriorDay.day)
								.executeTakeFirst()
						: undefined;
					const hasOutstandingReview = Boolean(latestPriorDay && !latestOutcome?.reviewed);
					const outstandingReviewDate = hasOutstandingReview ? latestPriorDay!.day : null;
					const remaining = active ? active.plannedSeconds - elapsedSeconds(active, now) : 0;
					const timer =
						active && remaining > 0
							? {
									kind: active.kind,
									status: active.status,
									startedOn: active.day,
									intentionId: active.intentionId,
									intentionText: active.intentionText,
									remainingSeconds: Math.ceil(remaining),
									endsAt:
										active.lastStartedAt === null
											? null
											: new Date(
													active.lastStartedAt +
														(active.plannedSeconds - active.elapsedSeconds) * 1000
												).toISOString()
								}
							: null;
					const goals = goalRows.map((g) => ({ ...g, id: g.id! }));
					const activeGoalOrder = new Map(
						goals.filter((g) => g.orderNumber > 0).map((g) => [g.id, g.orderNumber])
					);
					const intentions = intentionRows.map((i) => ({ ...i, id: i.id! }));
					const plannedKeys = new Set(intentions.map((i) => intentionMatchKey(i.goalId, i.text)));
					const notDones = groupNotDones(recentRows)
						.filter(
							(group) =>
								activeGoalOrder.has(group.representative.goalId) &&
								!plannedKeys.has(
									intentionMatchKey(group.representative.goalId, group.representative.text)
								)
						)
						.sort(
							(a, b) =>
								b.representative.date.localeCompare(a.representative.date) ||
								(activeGoalOrder.get(a.representative.goalId) ?? 0) -
									(activeGoalOrder.get(b.representative.goalId) ?? 0)
						)
						.map((group) => ({
							id: group.representative.id!,
							goalId: group.representative.goalId,
							text: group.representative.text,
							status: group.representative.status,
							day: group.representative.date.slice(0, 10),
							subIntentionQualifier: group.representative.subIntentionQualifier,
							missCount: group.missCount
						}));
					const nextAction = intentions.find((i) => i.status === 'pending') ?? null;
					return {
						day,
						goals,
						intentions,
						nextAction,
						timer,
						hasOutstandingReview,
						outstandingReviewDate,
						notDones
					};
				});
		}),

	listGoals: scoped('goals:read')
		.route({
			method: 'GET',
			path: '/goals',
			summary: 'List goals with their active priority',
			tags: ['Goals']
		})
		.input(z.object({ active: z.stringbool().optional().default(true) }).optional())
		.output(z.object({ goals: z.array(GoalWithPrioritySchema) }))
		.handler(async ({ context, input }) => {
			const active = input?.active === false ? 0 : 1;
			const client = internal(context);
			const [goalRows, priorityRows] = await Promise.all([
				client.goals.list(active),
				client.priorities.list({ activeOnly: true })
			]);
			const priorityByGoalId = new Map(priorityRows.map((p) => [p.goalId, { ...p, id: p.id! }]));
			return {
				goals: goalRows.map((goal) => ({
					...goal,
					id: goal.id!,
					priority: priorityByGoalId.get(goal.id!) ?? null
				}))
			};
		}),

	createGoal: scoped('goals:write')
		.route({
			method: 'POST',
			path: '/goals',
			summary: 'Create a new active goal',
			tags: ['Goals'],
			successStatus: 201
		})
		.input(
			z.object({
				title: z.string().trim().min(1).max(120),
				description: z.string().trim().max(500).nullable().optional().default(null),
				color: z.string().trim().min(1).max(32).optional().default('#3b82f6')
			})
		)
		.output(z.object({ goal: PublicGoalSchema }))
		.handler(async ({ context, input }) => {
			const created = await internal(context).goals.add({
				active: 1,
				title: input.title,
				description: input.description,
				color: input.color
			});
			const goal = await getDb()
				.selectFrom('goals')
				.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
				.where('id', '=', created.id!)
				.where('userId', '=', context.user.id)
				.executeTakeFirstOrThrow();
			return { goal: { ...goal, id: goal.id! } };
		}),

	patchGoal: scoped('goals:write')
		.route({
			method: 'PATCH',
			path: '/goals/{id}',
			summary: 'Update a goal title, description, or color',
			tags: ['Goals']
		})
		.input(
			z
				.object({
					id: z.coerce.number().int().positive(),
					title: z.string().trim().min(1).max(120).optional(),
					description: z.string().trim().max(500).nullable().optional(),
					color: z.string().trim().min(1).max(32).optional()
				})
				.refine(
					(v) => v.title !== undefined || v.description !== undefined || v.color !== undefined,
					{ message: 'Provide at least one field to update.' }
				)
		)
		.output(z.object({ goal: PublicGoalSchema }))
		.handler(async ({ context, input }) => {
			const updates: { title?: string; description?: string | null; color?: string } = {};
			if (input.title !== undefined) updates.title = input.title;
			if (input.description !== undefined) updates.description = input.description;
			if (input.color !== undefined) updates.color = input.color;

			const updated = await getDb()
				.updateTable('goals')
				.set(updates)
				.where('id', '=', input.id)
				.where('userId', '=', context.user.id)
				.returning(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
				.executeTakeFirst();

			if (!updated) {
				throw new ORPCError('NOT_FOUND', { message: 'Goal not found.' });
			}
			return { goal: { ...updated, id: updated.id! } };
		}),

	listIntentions: scoped('intentions:read')
		.route({
			method: 'GET',
			path: '/intentions',
			summary: 'List intentions for a day (defaults to today in user timezone)',
			tags: ['Intentions']
		})
		.input(z.object({ date: z.iso.date().optional() }).optional())
		.output(z.object({ day: z.string(), intentions: z.array(PublicIntentionSchema) }))
		.handler(async ({ context, input }) => {
			const targetDate = input?.date
				? new Date(`${input.date}T12:00:00.000Z`)
				: await configuredZoneNow(getDb(), context.user.id);
			const rows = await internal(context).intentions.list({
				startDate: targetDate,
				endDate: targetDate
			});
			return {
				day: targetDate.toISOString().slice(0, 10),
				intentions: rows.map(toPublicIntention)
			};
		}),

	createIntention: scoped('intentions:write')
		.route({
			method: 'POST',
			path: '/intentions',
			summary: "Add an intention to today's list",
			tags: ['Intentions'],
			successStatus: 201
		})
		.input(
			z
				.object({
					goalId: z.number().int().positive().optional(),
					goalOrderNumber: z.number().int().min(1).max(9).optional(),
					text: z.string().trim().min(1).max(1000),
					subIntentionQualifier: z
						.string()
						.regex(/^[a-z]{0,3}$/)
						.nullable()
						.optional()
						.default(null)
						.transform((v) => v || null)
				})
				.refine((v) => v.goalId !== undefined || v.goalOrderNumber !== undefined, {
					message: 'Provide either goalId or goalOrderNumber.'
				})
		)
		.output(z.object({ intention: PublicIntentionSchema }))
		.handler(async ({ context, input }) => {
			const userId = context.user.id;
			const created = await getDb()
				.transaction()
				.execute(async (trx) => {
					const now = await configuredZoneNow(trx, userId);
					let goalId = input.goalId;
					if (goalId !== undefined) {
						const owned = await trx
							.selectFrom('goals')
							.select('id')
							.where('userId', '=', userId)
							.where('id', '=', goalId)
							.executeTakeFirst();
						if (!owned) {
							throw new ORPCError('NOT_FOUND', { message: 'Goal not found.' });
						}
					} else {
						const matched = await trx
							.selectFrom('goals')
							.select('id')
							.where('userId', '=', userId)
							.where('active', '=', 1)
							.where('orderNumber', '=', input.goalOrderNumber!)
							.executeTakeFirst();
						if (!matched?.id) {
							throw new ORPCError('NOT_FOUND', {
								message: `No active goal found at orderNumber ${input.goalOrderNumber}.`
							});
						}
						goalId = matched.id;
					}

					const day = now.toISOString().slice(0, 10);
					const maxRow = await trx
						.selectFrom('intentions')
						.select(sql<number>`COALESCE(MAX("orderNumber"), 0)`.as('maxOrder'))
						.where('userId', '=', userId)
						.where('day', '=', day)
						.executeTakeFirst();
					const nextOrder = (maxRow?.maxOrder ?? 0) + 1;

					return await trx
						.insertInto('intentions')
						.values({
							userId,
							goalId,
							orderNumber: nextOrder,
							status: 'pending',
							text: input.text,
							subIntentionQualifier: input.subIntentionQualifier,
							date: now.toISOString(),
							day
						})
						.returning(PUBLIC_INTENTION_COLUMNS)
						.executeTakeFirstOrThrow();
				});
			return { intention: toPublicIntention(created) };
		}),

	patchIntention: scoped('intentions:write')
		.route({
			method: 'PATCH',
			path: '/intentions/{id}',
			summary: 'Update an intention status or text',
			tags: ['Intentions']
		})
		.input(
			z
				.object({
					id: z.coerce.number().int().positive(),
					status: z.enum(INTENTION_STATUSES).optional(),
					text: z.string().trim().min(1).max(1000).optional()
				})
				.refine((v) => v.status !== undefined || v.text !== undefined, {
					message: 'Provide at least one field to update.'
				})
		)
		.output(z.object({ intention: PublicIntentionSchema }))
		.handler(async ({ context, input }) => {
			const updates: { status?: (typeof INTENTION_STATUSES)[number]; text?: string } = {};
			if (input.status !== undefined) updates.status = input.status;
			if (input.text !== undefined) updates.text = input.text;

			const updated = await getDb()
				.updateTable('intentions')
				.set(updates)
				.where('id', '=', input.id)
				.where('userId', '=', context.user.id)
				.returning(PUBLIC_INTENTION_COLUMNS)
				.executeTakeFirst();

			if (!updated) {
				throw new ORPCError('NOT_FOUND', { message: 'Intention not found.' });
			}
			return { intention: toPublicIntention(updated) };
		}),

	deleteIntention: scoped('intentions:write')
		.route({
			method: 'DELETE',
			path: '/intentions/{id}',
			summary: 'Delete an intention by ID',
			tags: ['Intentions'],
			successStatus: 204
		})
		.input(z.object({ id: z.coerce.number().int().positive() }))
		.handler(async ({ context, input }) => {
			await internal(context).intentions.delete(input.id);
		}),

	getFocus: scoped('focus:read')
		.route({
			method: 'GET',
			path: '/focus',
			summary: 'Get current focus timer status and today totals',
			tags: ['Focus']
		})
		.output(FocusStateOutputSchema)
		.handler(async ({ context }) => {
			const state = await internal(context).focus.state();
			return {
				...state,
				intentions: state.intentions.map((i) => ({ ...i, id: i.id! })),
				creditIntentions: state.creditIntentions.map((i) => ({ ...i, id: i.id! }))
			};
		}),

	controlFocus: scoped('focus:write')
		.route({
			method: 'POST',
			path: '/focus',
			summary: 'Start, pause, resume, adjust, stop, or cancel a focus timer',
			tags: ['Focus']
		})
		.input(
			z.discriminatedUnion('action', [
				z.object({
					action: z.literal('start'),
					kind: z.enum(FOCUS_KINDS).default('pomodoro'),
					minutes: z.number().int().min(1).max(MAX_FOCUS_MINUTES).optional(),
					intentionId: z.number().int().positive().nullable().optional().default(null)
				}),
				z.object({
					action: z.literal('adjust'),
					deltaMinutes: z
						.number()
						.int()
						.min(-MAX_FOCUS_MINUTES)
						.max(MAX_FOCUS_MINUTES)
						.refine((n) => n !== 0, { message: 'Adjustment must be non-zero.' })
				}),
				z.object({
					action: z.enum(['pause', 'resume', 'stop', 'cancel'])
				})
			])
		)
		.output(FocusStateOutputSchema)
		.handler(async ({ context, input }) => {
			const client = internal(context);
			let state;
			if (input.action === 'start') {
				const preferences = await loadTimerPreferences(getDb(), context.user.id);
				const defaultMinutes =
					input.kind === 'break'
						? preferences.shortBreakMinutes
						: input.kind === 'hourglass'
							? preferences.hourglassMinutes
							: preferences.workMinutes;
				state = await client.focus.start({
					id: randomUUID(),
					kind: input.kind,
					intentionId: input.intentionId,
					minutes: input.minutes ?? defaultMinutes ?? FOCUS_DEFAULTS.workMinutes,
					preferences
				});
			} else if (input.action === 'adjust') {
				const current = await client.focus.activity();
				if (!current.active) {
					throw new ORPCError('CONFLICT', { message: 'No active focus timer.' });
				}
				state = await client.focus.adjust({
					id: current.active.id,
					revision: current.active.revision,
					deltaMinutes: input.deltaMinutes
				});
			} else {
				const current = await client.focus.activity();
				if (!current.active) {
					throw new ORPCError('CONFLICT', { message: 'No active focus timer.' });
				}
				state = await client.focus.control({
					id: current.active.id,
					revision: current.active.revision,
					action: input.action
				});
			}
			return {
				...state,
				intentions: state.intentions.map((i) => ({ ...i, id: i.id! })),
				creditIntentions: state.creditIntentions.map((i) => ({ ...i, id: i.id! }))
			};
		}),

	upsertGoalPriority: scoped('goals:write')
		.route({
			method: 'PUT',
			path: '/goals/{id}/priority',
			summary: 'Set or update the active top priority for a goal',
			tags: ['Goals']
		})
		.input(
			z.object({
				id: z.coerce.number().int().positive(),
				text: z.string().trim().min(1).max(200),
				description: z.string().trim().max(1000).nullable().optional(),
				checkInDate: z.iso.date().nullable().optional()
			})
		)
		.output(z.object({ priority: PublicPrioritySchema }))
		.handler(async ({ context, input }) => {
			const saved = await internal(context).priorities.upsert({
				goalId: input.id,
				text: input.text,
				description: input.description,
				checkInDate: input.checkInDate
			});
			const row = await getDb()
				.selectFrom('priorities')
				.select(PUBLIC_PRIORITY_COLUMNS)
				.where('id', '=', saved.id!)
				.executeTakeFirstOrThrow();
			return { priority: { ...row, id: row.id! } };
		}),

	completeGoalPriority: scoped('goals:write')
		.route({
			method: 'POST',
			path: '/goals/{id}/priority/complete',
			summary: 'Complete the active top priority for a goal with an optional reflection',
			tags: ['Goals']
		})
		.input(
			z.object({
				id: z.coerce.number().int().positive(),
				reflection: z.string().trim().max(1000).nullable().optional()
			})
		)
		.output(z.object({ priority: PublicPrioritySchema }))
		.handler(async ({ context, input }) => {
			const db = getDb();
			const completedAt = (await configuredZoneNow(db, context.user.id)).toISOString();
			const updated = await db
				.updateTable('priorities')
				.set({
					completedAt,
					reflection: input.reflection?.trim() || null
				})
				.where('goalId', '=', input.id)
				.where('completedAt', 'is', null)
				.where((eb) =>
					eb.exists(
						eb
							.selectFrom('goals')
							.select('id')
							.whereRef('goals.id', '=', 'priorities.goalId')
							.where('goals.userId', '=', context.user.id)
					)
				)
				.returning(PUBLIC_PRIORITY_COLUMNS)
				.executeTakeFirst();
			if (!updated) {
				throw new ORPCError('NOT_FOUND', { message: 'Active priority not found for goal.' });
			}
			return { priority: { ...updated, id: updated.id! } };
		}),

	listOutcomes: scoped('outcomes:read')
		.route({
			method: 'GET',
			path: '/outcomes',
			summary: 'List daily outcomes and goal verdicts, newest first',
			tags: ['Outcomes']
		})
		.input(
			z
				.object({
					startDate: z.iso.date().optional(),
					endDate: z.iso.date().optional(),
					limit: z.coerce.number().int().min(1).max(100).optional().default(15)
				})
				.optional()
		)
		.output(z.object({ outcomes: z.array(PublicOutcomeSchema) }))
		.handler(async ({ context, input }) => {
			const client = internal(context);
			const outcomeRows = await client.outcomes.list({
				startDate: input?.startDate ? new Date(`${input.startDate}T12:00:00.000Z`) : undefined,
				endDate: input?.endDate ? new Date(`${input.endDate}T12:00:00.000Z`) : undefined,
				limit: input?.limit ?? 15,
				order: 'desc',
				orderBy: 'date'
			});
			const outcomeIds = outcomeRows.flatMap((o) => (o.id === null ? [] : [o.id]));
			const verdicts = await client.outcomes.verdictsByOutcomeIds({ outcomeIds });
			const verdictsByOutcome = new Map<number, z.output<typeof PublicVerdictSchema>[]>();
			for (const v of verdicts) {
				const list = verdictsByOutcome.get(v.outcomeId) ?? [];
				list.push({ goalId: v.goalId, verdict: v.verdict, note: v.note });
				verdictsByOutcome.set(v.outcomeId, list);
			}
			return {
				outcomes: outcomeRows.map((o) => ({
					id: o.id!,
					date: o.date,
					reviewed: Boolean(o.reviewed),
					verdicts: verdictsByOutcome.get(o.id!) ?? []
				}))
			};
		}),

	saveOutcomeReview: scoped('outcomes:write')
		.route({
			method: 'PUT',
			path: '/outcomes/{date}',
			summary: 'Save or update a daily outcome review, intention statuses, and goal verdicts',
			tags: ['Outcomes']
		})
		.input(
			z.object({
				date: z.iso.date(),
				reviewed: z.boolean().optional().default(true),
				statuses: z
					.array(
						z.object({
							intentionId: PersistedId,
							status: z.enum(INTENTION_STATUSES)
						})
					)
					.optional()
					.default([]),
				verdicts: z
					.array(
						z.object({
							goalId: PersistedId,
							verdict: z.enum(VERDICTS),
							note: z.string().trim().max(1000).nullable().optional()
						})
					)
					.refine((list) => new Set(list.map((v) => v.goalId)).size === list.length, {
						message: 'Duplicate goalId in verdicts.'
					})
					.optional()
			})
		)
		.output(z.object({ outcome: PublicOutcomeSummarySchema }))
		.handler(async ({ context, input }) => {
			const result = await internal(context).outcomes.saveReview({
				outcome: { date: input.date, reviewed: input.reviewed ? 1 : 0 },
				newIntentions: [],
				statuses: input.statuses,
				// Omit verdictEdits when verdicts is provided (full replace); pass empty verdictEdits when omitted (preserve existing).
				...(input.verdicts === undefined
					? { verdicts: [], verdictEdits: [] }
					: { verdicts: input.verdicts })
			});
			return {
				outcome: {
					id: result.outcomeId!,
					date: input.date,
					reviewed: input.reviewed
				}
			};
		}),

	listJourney: scoped('journey:read')
		.route({
			method: 'GET',
			path: '/journey',
			summary: 'Get a paginated window of Journey day history',
			tags: ['Journey']
		})
		.input(z.object({ before: z.iso.date().optional() }).optional())
		.output(
			z.object({
				oldestLoadedDate: z.string(),
				hasMore: z.boolean(),
				window: PublicJourneyWindowSchema
			})
		)
		.handler(async ({ context, input }) => {
			const page = await internal(context).journey.page(
				input?.before ? { before: input.before } : undefined
			);
			return {
				oldestLoadedDate: page.oldestLoadedDate,
				hasMore: page.hasMore,
				window: toPublicJourneyWindow(page.window)
			};
		}),

	getJourneyDay: scoped('journey:read')
		.route({
			method: 'GET',
			path: '/journey/{date}',
			summary: 'Get Journey history for a single calendar date (YYYY-MM-DD)',
			tags: ['Journey']
		})
		.input(z.object({ date: z.iso.date() }))
		.output(
			z.object({
				day: z.string(),
				window: PublicJourneyWindowSchema
			})
		)
		.handler(async ({ context, input }) => {
			const window = await internal(context).journey.day(input.date);
			return {
				day: input.date,
				window: toPublicJourneyWindow(window)
			};
		}),

	archiveGoal: scoped('goals:write')
		.route({
			method: 'POST',
			path: '/goals/{id}/archive',
			summary: 'Archive an active goal while preserving its history',
			description: 'Compacts remaining active goal slot numbers (1–9) and records an end log.',
			tags: ['Goals']
		})
		.input(z.object({ id: z.coerce.number().int().positive() }))
		.output(z.object({ goal: PublicGoalSchema }))
		.handler(async ({ context, input }) => {
			await internal(context).goals.archive(input.id);
			const goal = await getDb()
				.selectFrom('goals')
				.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
				.where('id', '=', input.id)
				.where('userId', '=', context.user.id)
				.executeTakeFirstOrThrow();
			return { goal: { ...goal, id: goal.id! } };
		}),

	restoreGoal: scoped('goals:write')
		.route({
			method: 'POST',
			path: '/goals/{id}/restore',
			summary: 'Restore an archived goal to the next open active slot',
			description: 'Fails with 400 if 9 active goals already exist or the goal is already active.',
			tags: ['Goals']
		})
		.input(z.object({ id: z.coerce.number().int().positive() }))
		.output(z.object({ goal: PublicGoalSchema }))
		.handler(async ({ context, input }) => {
			await internal(context).goals.restore(input.id);
			const goal = await getDb()
				.selectFrom('goals')
				.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
				.where('id', '=', input.id)
				.where('userId', '=', context.user.id)
				.executeTakeFirstOrThrow();
			return { goal: { ...goal, id: goal.id! } };
		}),

	deleteGoal: scoped('goals:write')
		.route({
			method: 'DELETE',
			path: '/goals/{id}',
			summary: 'Permanently delete a goal and cascade-delete its history',
			description: 'Irreversible. Prefer POST /goals/{id}/archive to retire a goal safely.',
			tags: ['Goals'],
			successStatus: 204
		})
		.input(z.object({ id: z.coerce.number().int().positive() }))
		.handler(async ({ context, input }) => {
			await internal(context).goals.delete(input.id);
		}),

	reorderGoals: scoped('goals:write')
		.route({
			method: 'POST',
			path: '/goals/reorder',
			summary: 'Reorder all active goals',
			description: 'Must include every active goal ID exactly once in the desired slot order.',
			tags: ['Goals']
		})
		.input(
			z.object({
				goalIds: z
					.array(PersistedId)
					.min(1)
					.max(9)
					.describe('Complete ordered list of active goal IDs.')
			})
		)
		.output(z.object({ goals: z.array(PublicGoalSchema) }))
		.handler(async ({ context, input }) => {
			const reordered = await internal(context).goals.reorder(input.goalIds);
			return { goals: reordered.map((g) => ({ ...g, id: g.id! })) };
		}),

	clearGoalPriority: scoped('goals:write')
		.route({
			method: 'DELETE',
			path: '/goals/{id}/priority',
			summary: 'Clear the active top priority for a goal without completing it',
			tags: ['Goals'],
			successStatus: 204
		})
		.input(z.object({ id: z.coerce.number().int().positive() }))
		.handler(async ({ context, input }) => {
			const goal = await getDb()
				.selectFrom('goals')
				.select('id')
				.where('id', '=', input.id)
				.where('userId', '=', context.user.id)
				.executeTakeFirst();
			if (!goal) {
				throw new ORPCError('NOT_FOUND', { message: 'Goal not found.' });
			}
			await internal(context).priorities.clear({ goalId: input.id });
		}),

	batchCreateIntentions: scoped('intentions:write')
		.route({
			method: 'POST',
			path: '/intentions/batch',
			summary: "Add multiple intentions to today's list atomically",
			description:
				'Accepts either multi-line Intend shorthand (`{ text: "1) Ship PR\\n2a) Run 5k" }`) or structured `{ items: [...] }`.',
			tags: ['Intentions'],
			successStatus: 201
		})
		.input(
			z.union([
				z
					.object({
						text: z
							.string()
							.trim()
							.min(1)
							.max(8000)
							.describe('Multi-line Intend shorthand, e.g. "1) Ship PR\\n2a) Run 5k"')
					})
					.strict(),
				z
					.object({
						items: z
							.array(
								z
									.object({
										goalId: z.number().int().positive().optional(),
										goalOrderNumber: z.number().int().min(1).max(9).optional(),
										text: z.string().trim().min(1).max(1000),
										subIntentionQualifier: z
											.string()
											.regex(/^[a-z]{0,3}$/)
											.nullable()
											.optional()
											.default(null)
									})
									.strict()
									.refine((v) => v.goalId !== undefined || v.goalOrderNumber !== undefined, {
										message: 'Provide either goalId or goalOrderNumber.'
									})
							)
							.min(1)
							.max(50)
					})
					.strict()
			])
		)
		.output(z.object({ day: z.string(), intentions: z.array(PublicIntentionSchema) }))
		.handler(async ({ context, input }) => {
			const userId = context.user.id;
			const created = await getDb()
				.transaction()
				.execute(async (trx) => {
					const now = await configuredZoneNow(trx, userId);
					const nowIso = now.toISOString();
					const day = nowIso.slice(0, 10);
					const maxRow = await trx
						.selectFrom('intentions')
						.select(sql<number>`COALESCE(MAX("orderNumber"), 0)`.as('maxOrder'))
						.where('userId', '=', userId)
						.where('day', '=', day)
						.executeTakeFirst();
					const maxOrder = maxRow?.maxOrder ?? 0;

					let rowsToInsert: Array<{
						goalId: number;
						orderNumber: number;
						text: string;
						subIntentionQualifier: string | null;
					}>;

					if ('text' in input) {
						const activeGoals = await trx
							.selectFrom('goals')
							.select(['id', 'active', 'orderNumber', 'title', 'description', 'color'])
							.where('userId', '=', userId)
							.where('active', '=', 1)
							.orderBy('orderNumber', 'asc')
							.execute();
						const parsed = parseIntentionDraft(input.text, activeGoals, maxOrder, nowIso);
						if (!parsed.valid || parsed.rows.length === 0) {
							throw new ORPCError('BAD_REQUEST', {
								message:
									'Invalid intention shorthand. Use lines like "1) Task" or "2a) Subtask" matching active goal numbers.'
							});
						}
						if (parsed.rows.length > 50) {
							throw new ORPCError('BAD_REQUEST', {
								message: 'Batch create supports at most 50 intentions per request.'
							});
						}
						if (parsed.rows.some((r) => r.text.length > 1000)) {
							throw new ORPCError('BAD_REQUEST', {
								message: 'Each intention text must be at most 1000 characters.'
							});
						}
						rowsToInsert = parsed.rows.map((r) => ({
							goalId: r.goalId,
							orderNumber: r.orderNumber,
							text: r.text,
							subIntentionQualifier: r.subIntentionQualifier
						}));
					} else {
						const userGoals = await trx
							.selectFrom('goals')
							.select(['id', 'active', 'orderNumber'])
							.where('userId', '=', userId)
							.execute();
						const ownedGoalIds = new Set(userGoals.flatMap((g) => (g.id === null ? [] : [g.id])));
						const activeByOrder = new Map(
							userGoals
								.filter((g) => g.active === 1 && g.id !== null)
								.map((g) => [g.orderNumber, g.id!])
						);
						rowsToInsert = input.items.map((item, idx) => {
							let goalId = item.goalId;
							if (goalId !== undefined) {
								if (!ownedGoalIds.has(goalId)) {
									throw new ORPCError('NOT_FOUND', { message: 'Goal not found.' });
								}
							} else {
								goalId = activeByOrder.get(item.goalOrderNumber!);
								if (goalId === undefined) {
									throw new ORPCError('NOT_FOUND', {
										message: `No active goal found at orderNumber ${item.goalOrderNumber}.`
									});
								}
							}
							return {
								goalId,
								orderNumber: maxOrder + idx + 1,
								text: item.text,
								subIntentionQualifier: item.subIntentionQualifier || null
							};
						});
					}

					const inserted = await trx
						.insertInto('intentions')
						.values(
							rowsToInsert.map((row) => ({
								userId,
								goalId: row.goalId,
								orderNumber: row.orderNumber,
								status: 'pending' as const,
								text: row.text,
								subIntentionQualifier: row.subIntentionQualifier,
								date: nowIso,
								day
							}))
						)
						.returning(PUBLIC_INTENTION_COLUMNS)
						.execute();
					return { day, intentions: inserted.map(toPublicIntention) };
				});
			return created;
		}),

	appendIntention: scoped('intentions:write')
		.route({
			method: 'POST',
			path: '/intentions/{id}/append',
			summary: 'Append text to an existing intention',
			tags: ['Intentions']
		})
		.input(
			z.object({
				id: z.coerce.number().int().positive(),
				text: z.string().trim().min(1).max(1000)
			})
		)
		.output(z.object({ intention: PublicIntentionSchema }))
		.handler(async ({ context, input }) => {
			await internal(context).intentions.appendText({ id: input.id, text: input.text });
			const updated = await getDb()
				.selectFrom('intentions')
				.select(PUBLIC_INTENTION_COLUMNS)
				.where('id', '=', input.id)
				.where('userId', '=', context.user.id)
				.executeTakeFirstOrThrow();
			return { intention: toPublicIntention(updated) };
		}),

	reorderIntentions: scoped('intentions:write')
		.route({
			method: 'POST',
			path: '/intentions/reorder',
			summary: 'Reorder all intentions for a single day',
			description: 'Must include every intention ID for that calendar day exactly once.',
			tags: ['Intentions']
		})
		.input(
			z.object({
				intentionIds: z
					.array(PersistedId)
					.min(1)
					.describe('Complete ordered list of intention IDs for one day.')
			})
		)
		.output(z.object({ intentions: z.array(PublicIntentionSchema) }))
		.handler(async ({ context, input }) => {
			const rows = await internal(context).intentions.reorder(
				input.intentionIds.map((id, i) => ({ id, orderNumber: i + 1 }))
			);
			return { intentions: rows.map(toPublicIntention) };
		}),

	exportData: scoped('export:read')
		.route({
			method: 'GET',
			path: '/export',
			summary: 'Export all authenticated user data as portable JSON',
			description:
				'Includes goals, goal logs, intentions, outcomes, verdicts, priorities, focus sessions, and timezone settings. Excludes sessions, API tokens, and OAuth links.',
			tags: ['Export']
		})
		.output(UserExportSchema)
		.handler(async ({ context }) => buildUserExport(getDb(), context.user))
};
