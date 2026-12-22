import { TRPCError } from '@trpc/server';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import {
	getConfiguredTimeZone,
	getUserSetting,
	isUniqueViolation,
	setUserSetting
} from '#lib/db/queries.js';
import {
	elapsedSeconds,
	FOCUS_DEFAULTS,
	FOCUS_KINDS,
	MAX_FOCUS_MINUTES,
	MAX_POMODOROS_PER_LONG_BREAK,
	type FocusCredits
} from '#lib/focus.js';
import { dateKeyInZone } from '#lib/utils/index.js';
import type { DB } from '#lib/types/data.js';
import type { UserId } from '#lib/types/auth.js';
import { authedProcedure, t } from '../t.js';

const minutes = z.number().int().min(1).max(MAX_FOCUS_MINUTES);
export const TimerPreferences = z.object({
	workMinutes: minutes.default(FOCUS_DEFAULTS.workMinutes),
	hourglassMinutes: minutes.default(FOCUS_DEFAULTS.hourglassMinutes),
	shortBreakMinutes: minutes.default(FOCUS_DEFAULTS.shortBreakMinutes),
	longBreakMinutes: minutes.default(FOCUS_DEFAULTS.longBreakMinutes),
	longBreakEvery: z
		.number()
		.int()
		.min(1)
		.max(MAX_POMODOROS_PER_LONG_BREAK)
		.default(FOCUS_DEFAULTS.longBreakEvery)
});
const StartTimer = z.object({
	id: z.uuid(),
	kind: z.enum(FOCUS_KINDS),
	intentionId: z.number().int().positive().nullable(),
	minutes,
	preferences: TimerPreferences
});

const focusSessionColumns = [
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
] as const;

export async function reconcileFocusSession(db: Kysely<DB>, userId: UserId, now: number) {
	const active = await db
		.selectFrom('focus_sessions')
		.select(focusSessionColumns)
		.where('userId', '=', userId)
		.where(sql<boolean>`status IN ('running', 'paused')`)
		.executeTakeFirst();
	if (active?.status !== 'running' || elapsedSeconds(active, now) < active.plannedSeconds) {
		return active ?? null;
	}
	await db
		.updateTable('focus_sessions')
		.set({
			status: 'completed',
			elapsedSeconds: active.plannedSeconds,
			endedAt: active.lastStartedAt! + (active.plannedSeconds - active.elapsedSeconds) * 1000,
			lastStartedAt: null,
			revision: active.revision + 1
		})
		.where('id', '=', active.id)
		.where('userId', '=', userId)
		.where('revision', '=', active.revision)
		.execute();
	return null;
}

async function timerActivity(db: Kysely<DB>, userId: UserId, now: number) {
	const active = await reconcileFocusSession(db, userId, now);
	const latest = await db
		.selectFrom('focus_sessions')
		.select(focusSessionColumns)
		.where('userId', '=', userId)
		.orderBy('startedAt', 'desc')
		.orderBy(sql`rowid`, 'desc')
		.executeTakeFirst();
	return { now, active, latest: latest ?? null };
}

async function snapshot(db: Kysely<DB>, userId: UserId, now: number) {
	const activity = await timerActivity(db, userId, now);
	const day = dateKeyInZone(await getConfiguredTimeZone(db, userId), new Date(now));
	const recent = await db
		.selectFrom('focus_sessions')
		.select(focusSessionColumns)
		.where('userId', '=', userId)
		.where('day', '=', day)
		.where('status', 'in', ['completed', 'cancelled'])
		.orderBy('startedAt', 'desc')
		.orderBy(sql`rowid`, 'desc')
		.limit(20)
		.execute();
	const recordedWork = await db
		.selectFrom('focus_sessions')
		.select([
			'intentionId',
			sql<number>`SUM(CASE WHEN kind = 'pomodoro' THEN 1 ELSE 0 END)`.as('pomodoros'),
			sql<number>`SUM(elapsedSeconds)`.as('seconds')
		])
		.where('userId', '=', userId)
		.where('day', '=', day)
		.where('status', '=', 'completed')
		.where('kind', '!=', 'break')
		.groupBy('intentionId')
		.execute();
	const totals = { pomodoros: 0, seconds: 0 };
	const credits: FocusCredits = { day, byIntention: {} };
	for (const { intentionId, pomodoros, seconds } of recordedWork) {
		totals.pomodoros += pomodoros;
		totals.seconds += seconds;
		if (intentionId !== null) credits.byIntention[intentionId] = { pomodoros, seconds };
	}
	const dayIntentions = await db
		.selectFrom('intentions')
		.innerJoin('goals', 'goals.id', 'intentions.goalId')
		.select([
			'intentions.id',
			'intentions.goalId',
			'intentions.text',
			'intentions.status',
			'goals.title as goalTitle',
			'goals.color as goalColor',
			'goals.active'
		])
		.where('intentions.userId', '=', userId)
		.where(sql`DATE(intentions.date)`, '=', day)
		.orderBy('intentions.orderNumber')
		.execute();
	let preferences = TimerPreferences.parse({});
	const stored = await getUserSetting(db, userId, 'timer.preferences');
	if (stored) {
		try {
			preferences = TimerPreferences.parse(JSON.parse(stored));
		} catch {
			/* use defaults */
		}
	}
	return {
		...activity,
		day,
		recent,
		totals,
		credits,
		intentions: dayIntentions
			.filter(({ active, status }) => active === 1 && status === 'pending')
			.map(({ id, goalId, text, goalTitle, goalColor }) => ({
				id,
				goalId,
				text,
				goalTitle,
				goalColor
			})),
		creditIntentions: dayIntentions.map(({ id, text, goalTitle }) => ({ id, text, goalTitle })),
		preferences
	};
}

const conflict = () =>
	new TRPCError({
		code: 'CONFLICT',
		message: 'The timer changed elsewhere. Its current state has been refreshed.'
	});

export const focus = t.router({
	activity: authedProcedure.query(({ ctx }) =>
		getDb()
			.transaction()
			.execute((db) => timerActivity(db, ctx.user.id, Date.now()))
	),
	state: authedProcedure.query(({ ctx }) =>
		getDb()
			.transaction()
			.execute((db) => snapshot(db, ctx.user.id, Date.now()))
	),
	start: authedProcedure.input(StartTimer).mutation(async ({ ctx, input }) => {
		const userId = ctx.user.id;
		try {
			return await getDb()
				.transaction()
				.execute(async (db) => {
					const now = Date.now();
					const active = await reconcileFocusSession(db, userId, now);
					const existing = await db
						.selectFrom('focus_sessions')
						.select('id')
						.where('id', '=', input.id)
						.where('userId', '=', userId)
						.executeTakeFirst();
					if (existing) return snapshot(db, userId, now);
					if (active) throw conflict();
					const day = dateKeyInZone(await getConfiguredTimeZone(db, userId), new Date(now));
					let intentionText: string | null = null;
					if (input.kind !== 'break' && input.intentionId !== null) {
						const intention = await db
							.selectFrom('intentions')
							.innerJoin('goals', 'goals.id', 'intentions.goalId')
							.select('intentions.text')
							.where('intentions.id', '=', input.intentionId)
							.where('intentions.userId', '=', userId)
							.where('intentions.status', '=', 'pending')
							.where('goals.active', '=', 1)
							.where(sql`DATE(intentions.date)`, '=', day)
							.executeTakeFirst();
						if (!intention)
							throw new TRPCError({
								code: 'CONFLICT',
								message: 'Choose a pending intention for today, or start unassigned.'
							});
						intentionText = intention.text;
					}
					await db
						.insertInto('focus_sessions')
						.values({
							id: input.id,
							userId,
							kind: input.kind,
							status: 'running',
							day,
							intentionId: input.kind === 'break' ? null : input.intentionId,
							intentionText,
							plannedSeconds: input.minutes * 60,
							startedAt: now,
							lastStartedAt: now,
							endedAt: null
						})
						.execute();
					await setUserSetting(db, userId, 'timer.preferences', JSON.stringify(input.preferences));
					return snapshot(db, userId, now);
				});
		} catch (error) {
			if (isUniqueViolation(error)) throw conflict();
			throw error;
		}
	}),
	assign: authedProcedure
		.input(
			z.object({
				id: z.uuid(),
				revision: z.number().int().nonnegative(),
				intentionId: z.number().int().positive().nullable()
			})
		)
		.mutation(({ ctx, input }) => {
			const userId = ctx.user.id;
			return getDb()
				.transaction()
				.execute(async (db) => {
					const now = Date.now();
					await reconcileFocusSession(db, userId, now);
					const session = await db
						.selectFrom('focus_sessions')
						.select(focusSessionColumns)
						.where('id', '=', input.id)
						.where('userId', '=', userId)
						.executeTakeFirst();
					if (!session || session.status !== 'completed' || session.kind === 'break') {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message: 'Only completed focus sessions can be assigned.'
						});
					}
					if (
						session.intentionId === input.intentionId &&
						(input.intentionId !== null || session.intentionText === null)
					) {
						return snapshot(db, userId, now);
					}
					if (session.revision !== input.revision) {
						throw new TRPCError({
							code: 'CONFLICT',
							message: 'This session changed. Close and reopen the assignment to try again.'
						});
					}
					let intentionText: string | null = null;
					if (input.intentionId !== null) {
						const intention = await db
							.selectFrom('intentions')
							.select('text')
							.where('id', '=', input.intentionId)
							.where('userId', '=', userId)
							.where(sql`DATE(date)`, '=', session.day)
							.executeTakeFirst();
						if (!intention) {
							throw new TRPCError({
								code: 'CONFLICT',
								message: 'Choose an intention from the day this session started.'
							});
						}
						intentionText = intention.text;
					}
					await db
						.updateTable('focus_sessions')
						.set({ intentionId: input.intentionId, intentionText, revision: session.revision + 1 })
						.where('id', '=', session.id)
						.where('userId', '=', userId)
						.execute();
					return snapshot(db, userId, now);
				});
		}),
	control: authedProcedure
		.input(
			z.object({
				id: z.uuid(),
				revision: z.number().int().nonnegative(),
				action: z.enum(['pause', 'resume', 'stop', 'cancel'])
			})
		)
		.mutation(({ ctx, input }) => {
			const userId = ctx.user.id;
			return getDb()
				.transaction()
				.execute(async (db) => {
					const now = Date.now();
					await reconcileFocusSession(db, userId, now);
					const session = await db
						.selectFrom('focus_sessions')
						.select(focusSessionColumns)
						.where('id', '=', input.id)
						.where('userId', '=', userId)
						.executeTakeFirstOrThrow();
					if (session.status === 'completed' || session.status === 'cancelled')
						return snapshot(db, userId, now);
					if (session.revision !== input.revision) throw conflict();
					const elapsed = Math.floor(elapsedSeconds(session, now));
					const revision = session.revision + 1;
					if (
						input.action === 'pause' &&
						session.kind === 'hourglass' &&
						session.status === 'running'
					) {
						await db
							.updateTable('focus_sessions')
							.set({ status: 'paused', elapsedSeconds: elapsed, lastStartedAt: null, revision })
							.where('id', '=', session.id)
							.where('userId', '=', userId)
							.execute();
					} else if (input.action === 'resume' && session.status === 'paused') {
						await db
							.updateTable('focus_sessions')
							.set({ status: 'running', lastStartedAt: now, revision })
							.where('id', '=', session.id)
							.where('userId', '=', userId)
							.execute();
					} else if (
						(input.action === 'stop' && session.kind === 'hourglass') ||
						input.action === 'cancel'
					) {
						await db
							.updateTable('focus_sessions')
							.set({
								status: input.action === 'stop' ? 'completed' : 'cancelled',
								elapsedSeconds: elapsed,
								lastStartedAt: null,
								endedAt: now,
								revision
							})
							.where('id', '=', session.id)
							.where('userId', '=', userId)
							.execute();
					} else {
						throw new TRPCError({
							code: 'BAD_REQUEST',
							message: 'That action is not available for this timer.'
						});
					}
					return snapshot(db, userId, now);
				});
		})
});
