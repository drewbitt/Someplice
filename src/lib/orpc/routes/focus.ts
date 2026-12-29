import { ORPCError } from '@orpc/server';
import { sql, type Kysely, type Selectable } from 'kysely';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import {
	getConfiguredDayKey,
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
import type { DB, FocusSessions } from '#lib/types/data.js';
import type { UserId } from '#lib/types/auth.js';
import { authed } from '../base.js';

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
		.default(FOCUS_DEFAULTS.longBreakEvery),
	defaultMode: z.enum(['pomodoro', 'hourglass']).default(FOCUS_DEFAULTS.defaultMode),
	soundEnabled: z.boolean().default(FOCUS_DEFAULTS.soundEnabled)
});
const StartTimer = z.object({
	id: z.uuid(),
	kind: z.enum(FOCUS_KINDS),
	intentionId: z.number().int().positive().nullable(),
	minutes,
	preferences: TimerPreferences.optional()
});

export async function loadTimerPreferences(db: Kysely<DB>, userId: UserId) {
	const stored = await getUserSetting(db, userId, 'timer.preferences');
	if (stored) {
		try {
			return TimerPreferences.parse(JSON.parse(stored));
		} catch {
			/* use defaults */
		}
	}
	return TimerPreferences.parse({});
}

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

type FocusSessionRow = Omit<Selectable<FocusSessions>, 'userId'>;

const isExpiredRunning = (active: FocusSessionRow | undefined, now: number): boolean =>
	active?.status === 'running' && elapsedSeconds(active, now) >= active.plannedSeconds;

async function findActiveSession(
	db: Kysely<DB>,
	userId: UserId
): Promise<FocusSessionRow | undefined> {
	return db
		.selectFrom('focus_sessions')
		.select(focusSessionColumns)
		.where('userId', '=', userId)
		.where(sql<boolean>`status IN ('running', 'paused')`)
		.executeTakeFirst();
}

export async function reconcileFocusSession(db: Kysely<DB>, userId: UserId, now: number) {
	const active = await findActiveSession(db, userId);
	if (!active || !isExpiredRunning(active, now)) {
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

const latestSession = (db: Kysely<DB>, userId: UserId) =>
	db
		.selectFrom('focus_sessions')
		.select(focusSessionColumns)
		.where('userId', '=', userId)
		.orderBy('startedAt', 'desc')
		.orderBy(sql`rowid`, 'desc')
		.limit(1)
		.executeTakeFirst();

async function buildActivity(
	db: Kysely<DB>,
	userId: UserId,
	now: number,
	active: FocusSessionRow | null
) {
	const latest = await latestSession(db, userId);
	return { now, active, latest: latest ?? null };
}

async function buildSnapshot(
	db: Kysely<DB>,
	userId: UserId,
	now: number,
	active: FocusSessionRow | null
) {
	const day = await getConfiguredDayKey(db, userId, new Date(now));
	const [latest, recent, recordedWork, dayIntentions, preferences] = await Promise.all([
		latestSession(db, userId),
		db
			.selectFrom('focus_sessions')
			.select(focusSessionColumns)
			.where('userId', '=', userId)
			.where('day', '=', day)
			.where('status', 'in', ['completed', 'cancelled'])
			.orderBy('startedAt', 'desc')
			.orderBy(sql`rowid`, 'desc')
			.limit(20)
			.execute(),
		db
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
			.execute(),
		db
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
			.where('intentions.day', '=', day)
			.orderBy('intentions.orderNumber')
			.execute(),
		loadTimerPreferences(db, userId)
	]);
	const totals = { pomodoros: 0, seconds: 0 };
	const credits: FocusCredits = { day, byIntention: {} };
	for (const { intentionId, pomodoros, seconds } of recordedWork) {
		totals.pomodoros += pomodoros;
		totals.seconds += seconds;
		if (intentionId !== null) credits.byIntention[intentionId] = { pomodoros, seconds };
	}
	return {
		now,
		active,
		latest: latest ?? null,
		day,
		recent,
		totals,
		credits,
		intentions: dayIntentions
			.filter(({ active: isActive, status }) => isActive === 1 && status === 'pending')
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

async function snapshot(db: Kysely<DB>, userId: UserId, now: number) {
	const active = await reconcileFocusSession(db, userId, now);
	return buildSnapshot(db, userId, now, active);
}

const conflict = () =>
	new ORPCError('CONFLICT', {
		message: 'The timer changed elsewhere. Its current state has been refreshed.'
	});

async function applyAdjustSession(
	db: Kysely<DB>,
	userId: UserId,
	session: FocusSessionRow,
	deltaMinutes: number,
	now: number
): Promise<FocusSessionRow> {
	if (
		session.kind !== 'hourglass' ||
		(session.status !== 'running' && session.status !== 'paused')
	) {
		throw new ORPCError('BAD_REQUEST', {
			message: 'Only an active Hourglass timer can be adjusted.'
		});
	}
	const elapsed = elapsedSeconds(session, now);
	const minPlanned = Math.max(60, Math.ceil(elapsed) + 1);
	const maxPlanned = MAX_FOCUS_MINUTES * 60;
	const nextPlanned = Math.min(
		maxPlanned,
		Math.max(minPlanned, session.plannedSeconds + deltaMinutes * 60)
	);
	return db
		.updateTable('focus_sessions')
		.set({ plannedSeconds: nextPlanned, revision: session.revision + 1 })
		.where('id', '=', session.id)
		.where('userId', '=', userId)
		.returning(focusSessionColumns)
		.executeTakeFirstOrThrow();
}

async function applyControlSession(
	db: Kysely<DB>,
	userId: UserId,
	session: FocusSessionRow,
	action: 'pause' | 'resume' | 'stop' | 'cancel',
	now: number
): Promise<FocusSessionRow | null> {
	const elapsed = Math.floor(elapsedSeconds(session, now));
	const revision = session.revision + 1;
	if (action === 'pause' && session.kind === 'hourglass' && session.status === 'running') {
		return db
			.updateTable('focus_sessions')
			.set({ status: 'paused', elapsedSeconds: elapsed, lastStartedAt: null, revision })
			.where('id', '=', session.id)
			.where('userId', '=', userId)
			.returning(focusSessionColumns)
			.executeTakeFirstOrThrow();
	}
	if (action === 'resume' && session.status === 'paused') {
		return db
			.updateTable('focus_sessions')
			.set({ status: 'running', lastStartedAt: now, revision })
			.where('id', '=', session.id)
			.where('userId', '=', userId)
			.returning(focusSessionColumns)
			.executeTakeFirstOrThrow();
	}
	if ((action === 'stop' && session.kind === 'hourglass') || action === 'cancel') {
		await db
			.updateTable('focus_sessions')
			.set({
				status: action === 'stop' ? 'completed' : 'cancelled',
				elapsedSeconds: elapsed,
				lastStartedAt: null,
				endedAt: now,
				revision
			})
			.where('id', '=', session.id)
			.where('userId', '=', userId)
			.execute();
		return null;
	}
	throw new ORPCError('BAD_REQUEST', {
		message: 'That action is not available for this timer.'
	});
}

export async function startFocusInTx(
	db: Kysely<DB>,
	userId: UserId,
	input: {
		id: string;
		kind: (typeof FOCUS_KINDS)[number];
		intentionId: number | null;
		minutes?: number;
		preferences?: z.output<typeof TimerPreferences>;
	}
) {
	const now = Date.now();
	const active = await reconcileFocusSession(db, userId, now);
	const existing = await db
		.selectFrom('focus_sessions')
		.select('id')
		.where('id', '=', input.id)
		.where('userId', '=', userId)
		.executeTakeFirst();
	if (existing) return buildSnapshot(db, userId, now, active);
	if (active) throw conflict();
	const day = await getConfiguredDayKey(db, userId, new Date(now));
	let plannedMinutes = input.minutes;
	if (plannedMinutes === undefined) {
		const preferences = input.preferences ?? (await loadTimerPreferences(db, userId));
		plannedMinutes =
			input.kind === 'break'
				? preferences.shortBreakMinutes
				: input.kind === 'hourglass'
					? preferences.hourglassMinutes
					: preferences.workMinutes;
	}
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
			.where('intentions.day', '=', day)
			.executeTakeFirst();
		if (!intention)
			throw new ORPCError('CONFLICT', {
				message: 'Choose a pending intention for today, or start unassigned.'
			});
		intentionText = intention.text;
	}
	let created: FocusSessionRow;
	try {
		created = await db
			.insertInto('focus_sessions')
			.values({
				id: input.id,
				userId,
				kind: input.kind,
				status: 'running',
				day,
				intentionId: input.kind === 'break' ? null : input.intentionId,
				intentionText,
				plannedSeconds: plannedMinutes * 60,
				startedAt: now,
				lastStartedAt: now,
				endedAt: null
			})
			.returning(focusSessionColumns)
			.executeTakeFirstOrThrow();
	} catch (error) {
		if (isUniqueViolation(error)) throw conflict();
		throw error;
	}
	if (input.preferences !== undefined) {
		await setUserSetting(db, userId, 'timer.preferences', JSON.stringify(input.preferences));
	}
	return buildSnapshot(db, userId, now, created);
}

export async function controlActiveFocusInTx(
	db: Kysely<DB>,
	userId: UserId,
	input:
		| { action: 'adjust'; deltaMinutes: number }
		| { action: 'pause' | 'resume' | 'stop' | 'cancel' }
) {
	const now = Date.now();
	const active = await reconcileFocusSession(db, userId, now);
	if (!active) {
		throw new ORPCError('CONFLICT', { message: 'No active focus timer.' });
	}
	const nextActive =
		input.action === 'adjust'
			? await applyAdjustSession(db, userId, active, input.deltaMinutes, now)
			: await applyControlSession(db, userId, active, input.action, now);
	return buildSnapshot(db, userId, now, nextActive);
}

export const focus = {
	activity: authed.handler(async ({ context }) => {
		const userId = context.user.id;
		const now = Date.now();
		const readResult = await getDb()
			.transaction()
			.setAccessMode('read only')
			.execute(async (db) => {
				const active = await findActiveSession(db, userId);
				if (isExpiredRunning(active, now)) return null;
				return buildActivity(db, userId, now, active ?? null);
			});
		if (readResult) return readResult;
		return getDb()
			.transaction()
			.execute(async (db) => {
				const active = await reconcileFocusSession(db, userId, now);
				return buildActivity(db, userId, now, active);
			});
	}),
	state: authed.handler(async ({ context }) => {
		const userId = context.user.id;
		const now = Date.now();
		const readResult = await getDb()
			.transaction()
			.setAccessMode('read only')
			.execute(async (db) => {
				const active = await findActiveSession(db, userId);
				if (isExpiredRunning(active, now)) return null;
				return buildSnapshot(db, userId, now, active ?? null);
			});
		if (readResult) return readResult;
		return getDb()
			.transaction()
			.execute((db) => snapshot(db, userId, now));
	}),
	savePreferences: authed.input(TimerPreferences).handler(({ context, input }) => {
		const userId = context.user.id;
		return getDb()
			.transaction()
			.execute(async (db) => {
				await setUserSetting(db, userId, 'timer.preferences', JSON.stringify(input));
				return snapshot(db, userId, Date.now());
			});
	}),
	start: authed.input(StartTimer).handler(async ({ context, input }) => {
		try {
			return await getDb()
				.transaction()
				.execute((db) => startFocusInTx(db, context.user.id, input));
		} catch (error) {
			if (isUniqueViolation(error)) throw conflict();
			throw error;
		}
	}),
	assign: authed
		.input(
			z.object({
				id: z.uuid(),
				revision: z.number().int().nonnegative(),
				intentionId: z.number().int().positive().nullable()
			})
		)
		.handler(({ context, input }) => {
			const userId = context.user.id;
			return getDb()
				.transaction()
				.execute(async (db) => {
					const now = Date.now();
					const active = await reconcileFocusSession(db, userId, now);
					const session = await db
						.selectFrom('focus_sessions')
						.select(focusSessionColumns)
						.where('id', '=', input.id)
						.where('userId', '=', userId)
						.executeTakeFirst();
					if (!session || session.status !== 'completed' || session.kind === 'break') {
						throw new ORPCError('BAD_REQUEST', {
							message: 'Only completed focus sessions can be assigned.'
						});
					}
					if (
						session.intentionId === input.intentionId &&
						(input.intentionId !== null || session.intentionText === null)
					) {
						return buildSnapshot(db, userId, now, active);
					}
					if (session.revision !== input.revision) {
						throw new ORPCError('CONFLICT', {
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
							.where('day', '=', session.day)
							.executeTakeFirst();
						if (!intention) {
							throw new ORPCError('CONFLICT', {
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
					return buildSnapshot(db, userId, now, active);
				});
		}),
	adjust: authed
		.input(
			z.object({
				id: z.uuid(),
				revision: z.number().int().nonnegative(),
				deltaMinutes: z
					.number()
					.int()
					.min(-MAX_FOCUS_MINUTES)
					.max(MAX_FOCUS_MINUTES)
					.refine((n) => n !== 0, { message: 'Adjustment must be non-zero.' })
			})
		)
		.handler(({ context, input }) => {
			const userId = context.user.id;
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
					if (
						session.kind !== 'hourglass' ||
						(session.status !== 'running' && session.status !== 'paused')
					) {
						throw new ORPCError('BAD_REQUEST', {
							message: 'Only an active Hourglass timer can be adjusted.'
						});
					}
					if (session.revision !== input.revision) throw conflict();
					const updated = await applyAdjustSession(db, userId, session, input.deltaMinutes, now);
					return buildSnapshot(db, userId, now, updated);
				});
		}),
	control: authed
		.input(
			z.object({
				id: z.uuid(),
				revision: z.number().int().nonnegative(),
				action: z.enum(['pause', 'resume', 'stop', 'cancel'])
			})
		)
		.handler(({ context, input }) => {
			const userId = context.user.id;
			return getDb()
				.transaction()
				.execute(async (db) => {
					const now = Date.now();
					const active = await reconcileFocusSession(db, userId, now);
					const session = await db
						.selectFrom('focus_sessions')
						.select(focusSessionColumns)
						.where('id', '=', input.id)
						.where('userId', '=', userId)
						.executeTakeFirstOrThrow();
					if (session.status === 'completed' || session.status === 'cancelled')
						return buildSnapshot(db, userId, now, active);
					if (session.revision !== input.revision) throw conflict();
					const nextActive = await applyControlSession(db, userId, session, input.action, now);
					return buildSnapshot(db, userId, now, nextActive);
				});
		})
};
