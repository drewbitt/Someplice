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
	day: z.string(),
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
		.nullable(),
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
		.nullable()
});

export type TodaySnapshot = z.output<typeof TodayOutputSchema>;

export function formatTodayPlainText(data: TodaySnapshot): string {
	const goalOrder = new Map(data.goals.map((g) => [g.id, g.orderNumber]));
	const lines: string[] = [`Today (${data.day})`];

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
			const prefix = slot ? `${slot}) ` : '';
			lines.push(`- ${mark} ${prefix}${item.text}`);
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
				"Get today's active goals, intentions, nextAction, and focus timer (supports Accept: text/plain or ?format=text)",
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
					const [goalRows, intentionRows, active] = await Promise.all([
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
							.where('date', '>=', `${day}T00:00:00.000Z`)
							.where('date', '<=', `${day}T23:59:59.999Z`)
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
							.executeTakeFirst()
					]);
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
					const intentions = intentionRows.map((i) => ({ ...i, id: i.id! }));
					const nextAction = intentions.find((i) => i.status === 'pending') ?? null;
					return { day, goals, intentions, nextAction, timer };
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
						.where('date', '>=', `${day}T00:00:00.000Z`)
						.where('date', '<=', `${day}T23:59:59.999Z`)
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
							date: now.toISOString()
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
					reflection: input.reflection ?? null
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
		})
};
