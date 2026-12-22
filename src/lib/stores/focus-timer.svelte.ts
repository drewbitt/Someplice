import { onMount, untrack } from 'svelte';
import {
	createSessionId,
	elapsedSeconds,
	FOCUS_DEFAULTS,
	MAX_FOCUS_MINUTES,
	MAX_POMODOROS_PER_LONG_BREAK
} from '#lib/focus.js';
import { trpc } from '#lib/trpc/client.js';
import type { RouterInputs, RouterOutputs } from '#lib/trpc/router.js';

export type TimerSnapshot = RouterOutputs['focus']['state'];
type Activity = RouterOutputs['focus']['activity'];
type Start = RouterInputs['focus']['start'];
export type TimerSession = NonNullable<Activity['active']>;
export type TimerMode = Exclude<Start['kind'], 'break'>;
export type FocusTimerState = ReturnType<typeof createFocusTimer>;
export const focusTimerContext = Symbol('focus timer');

export const timerSettings = [
	{ key: 'workMinutes', label: 'Pomodoro minutes', max: MAX_FOCUS_MINUTES },
	{ key: 'hourglassMinutes', label: 'Hourglass minutes', max: MAX_FOCUS_MINUTES },
	{ key: 'shortBreakMinutes', label: 'Short break minutes', max: MAX_FOCUS_MINUTES },
	{ key: 'longBreakMinutes', label: 'Long break minutes', max: MAX_FOCUS_MINUTES },
	{ key: 'longBreakEvery', label: 'Pomodoros per long break', max: MAX_POMODOROS_PER_LONG_BREAK }
] as const;

export const timerLabels = { pomodoro: 'Pomodoro', hourglass: 'Hourglass', break: 'Break' };

function changed(previous: TimerSession | null | undefined, next: TimerSession | null) {
	return previous?.id !== next?.id || previous?.revision !== next?.revision;
}

export function createFocusTimer(
	isToday: () => boolean,
	refreshKey: () => unknown,
	isEnabled: () => boolean = () => true
) {
	let activity = $state.raw<Activity>();
	let details = $state.raw<TimerSnapshot>();
	let preferences = $state({ ...FOCUS_DEFAULTS });
	let mode = $state<TimerMode>('pomodoro');
	// Plan defaults to the first pending intention until a choice is made.
	const selections = $state<{ plan: number | null | undefined; focus: number | null }>({
		plan: undefined,
		focus: null
	});
	let clock = $state(0);
	let offset = $state(0);
	let pending = $state(false);
	let loadError = $state('');
	let error = $state('');
	let announcement = $state('');
	let active = $derived(activity?.active);
	let running = $derived(active?.status === 'running');
	let remaining = $derived(
		active ? active.plannedSeconds - elapsedSeconds(active, clock + offset) : 0
	);
	let workMinutes = $derived(
		mode === 'pomodoro' ? preferences.workMinutes : preferences.hourglassMinutes
	);
	let latestToday = $derived(activity?.latest?.day === details?.day ? activity?.latest : null);
	let completion = $derived(
		!active && latestToday?.status === 'completed'
			? latestToday.kind === 'hourglass'
				? 'Hourglass time saved.'
				: `${timerLabels[latestToday.kind]} complete.`
			: ''
	);
	let breakSuggested = $derived(!!completion && latestToday?.kind !== 'break');
	let longBreakDue = $derived(
		breakSuggested &&
			latestToday?.kind === 'pomodoro' &&
			!!details?.totals.pomodoros &&
			details.totals.pomodoros % preferences.longBreakEvery === 0
	);

	let revision = 0;
	let reading = false;
	let refreshQueued = false;
	let lastDetailsAt = 0;
	let retryStart: Start | null = null;

	function acceptActivity(next: Activity) {
		const previous = activity?.active;
		if (previous && !next.active && next.latest?.id === previous.id) {
			if (next.latest.status === 'completed') {
				announcement =
					previous.kind === 'hourglass'
						? 'Hourglass time saved.'
						: `${timerLabels[previous.kind]} complete.`;
			} else {
				announcement = previous.kind === 'break' ? 'Break skipped.' : 'Pomodoro cancelled.';
			}
		}
		activity = next;
		clock = Date.now();
		offset = next.now - clock;
		loadError = '';
	}

	function acceptDetails(next: TimerSnapshot) {
		for (const { key } of timerSettings) {
			if (!details || preferences[key] === details.preferences[key]) {
				preferences[key] = next.preferences[key];
			}
		}
		const available = (selected: number) => next.intentions.some(({ id }) => id === selected);
		if (selections.plan != null && !next.active && !available(selections.plan)) {
			selections.plan = undefined;
		}
		if (selections.focus !== null && !available(selections.focus)) selections.focus = null;
		details = next;
		lastDetailsAt = Date.now();
		acceptActivity({ now: next.now, active: next.active, latest: next.latest });
	}

	async function refresh({ includeDetails = isToday(), queue = true } = {}) {
		if (!isEnabled()) return;
		if (reading || pending) {
			if (queue) refreshQueued = true;
			return;
		}
		reading = true;
		const version = revision;
		try {
			if (includeDetails) {
				const next = await trpc().focus.state.query();
				if (version === revision) acceptDetails(next);
			} else {
				const next = await trpc().focus.activity.query();
				if (version !== revision) return;
				if (isToday() && (changed(active, next.active) || changed(activity?.latest, next.latest))) {
					const snapshot = await trpc().focus.state.query();
					if (version === revision) acceptDetails(snapshot);
				} else {
					acceptActivity(next);
				}
			}
		} catch {
			if (version === revision) loadError = 'Could not sync the timer. Reconnect and retry.';
		} finally {
			reading = false;
			drainRefresh();
		}
	}

	function drainRefresh() {
		if (!pending && !reading && refreshQueued && isEnabled()) {
			refreshQueued = false;
			void refresh();
		}
	}

	async function mutate(action: () => Promise<void>) {
		pending = true;
		error = '';
		revision++;
		try {
			await action();
		} catch (cause) {
			refreshQueued = true;
			throw cause;
		} finally {
			pending = false;
			drainRefresh();
		}
	}

	async function start(kind: Start['kind'], minutes: number, intentionId: number | null) {
		if (pending || active) return;
		const invalid = timerSettings.find(({ key, max }) => {
			const value = preferences[key];
			return !Number.isInteger(value) || value < 1 || value > max;
		});
		if (invalid) {
			error = `${invalid.label} must be a whole number from 1 to ${invalid.max}.`;
			return;
		}
		const payload = { kind, minutes, intentionId, preferences: { ...preferences } };
		// Reuse the request ID when retrying the same start after a lost response.
		const prior = retryStart;
		const request =
			prior && JSON.stringify({ ...prior, id: undefined }) === JSON.stringify(payload)
				? prior
				: { ...payload, id: createSessionId() };
		retryStart = request;
		try {
			await mutate(async () => {
				acceptDetails(await trpc().focus.start.mutate(request));
				retryStart = null;
				announcement = `${timerLabels[kind]} started.`;
			});
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not start timer.';
		}
	}

	async function control(action: RouterInputs['focus']['control']['action'], target = active) {
		if (!target || pending) return;
		try {
			await mutate(async () => {
				acceptDetails(
					await trpc().focus.control.mutate({ id: target.id, revision: target.revision, action })
				);
				if (action === 'pause') announcement = 'Hourglass paused.';
				if (action === 'resume') announcement = 'Hourglass resumed.';
			});
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not update timer.';
		}
	}

	$effect(() => {
		if (!isEnabled()) return;
		if (isToday()) void refreshKey();
		untrack(() => void refresh());
	});

	$effect(() => {
		if (!running) return;
		const tick = window.setInterval(() => {
			clock = Date.now();
			if (remaining <= 0) void refresh({ queue: false });
		}, 1000);
		return () => window.clearInterval(tick);
	});

	onMount(() => {
		let lastPollAt = Date.now();
		const onReturn = () => {
			if (isEnabled() && document.visibilityState === 'visible') {
				lastPollAt = Date.now();
				void refresh();
			}
		};
		const poll = window.setInterval(() => {
			if (!isEnabled() || document.visibilityState !== 'visible') return;
			const now = Date.now();
			// Poll every 5s while on Today or while a timer is active; back off to 30s when idle elsewhere.
			if (!active && !isToday() && now - lastPollAt < 30_000) return;
			lastPollAt = now;
			const refreshDetails = isToday() && now - lastDetailsAt >= 30_000;
			void refresh({ includeDetails: refreshDetails, queue: false });
		}, 5000);
		document.addEventListener('visibilitychange', onReturn);
		window.addEventListener('online', onReturn);
		return () => {
			window.clearInterval(poll);
			document.removeEventListener('visibilitychange', onReturn);
			window.removeEventListener('online', onReturn);
		};
	});

	return {
		get active() {
			return active;
		},
		get details() {
			return details;
		},
		set details(value: TimerSnapshot | undefined) {
			details = value;
		},
		get mode() {
			return mode;
		},
		set mode(value: TimerMode) {
			mode = value;
		},
		get preferences() {
			return preferences;
		},
		set preferences(value: typeof FOCUS_DEFAULTS) {
			preferences = value;
		},
		selections,
		get pending() {
			return pending;
		},
		get loadError() {
			return loadError;
		},
		get error() {
			return error;
		},
		set error(value: string) {
			error = value;
		},
		get announcement() {
			return announcement;
		},
		set announcement(value: string) {
			announcement = value;
		},
		get remaining() {
			return remaining;
		},
		get workMinutes() {
			return workMinutes;
		},
		get completion() {
			return completion;
		},
		get breakSuggested() {
			return breakSuggested;
		},
		get longBreakDue() {
			return longBreakDue;
		},
		get breakMinutes() {
			return longBreakDue ? preferences.longBreakMinutes : preferences.shortBreakMinutes;
		},
		get latestToday() {
			return latestToday;
		},
		refresh,
		mutate,
		start,
		control,
		acceptDetails
	};
}
