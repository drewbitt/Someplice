import { createContext, onMount, untrack } from 'svelte';
import {
	createSessionId,
	elapsedSeconds,
	FOCUS_DEFAULTS,
	formatClock,
	MAX_FOCUS_MINUTES,
	MAX_POMODOROS_PER_LONG_BREAK
} from '#lib/focus.js';
import { orpc } from '#lib/orpc/client.js';
import type { RouterInputs, RouterOutputs } from '#lib/orpc/router.js';

export type TimerSnapshot = RouterOutputs['focus']['state'];
type Activity = RouterOutputs['focus']['activity'];
type Start = RouterInputs['focus']['start'];
export type TimerSession = NonNullable<Activity['active']>;
export type TimerMode = Exclude<Start['kind'], 'break'>;
export type FocusTimerState = ReturnType<typeof createFocusTimer>;

const [getFocusTimer, setFocusTimer, hasFocusTimer] = createContext<FocusTimerState>();
export { getFocusTimer, setFocusTimer };
export function getOptionalFocusTimer(): FocusTimerState | undefined {
	return hasFocusTimer() ? getFocusTimer() : undefined;
}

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

function playCompletionChime() {
	if (typeof window === 'undefined') return;
	const AudioCtx =
		window.AudioContext ??
		(window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
	if (!AudioCtx) return;
	try {
		const ctx = new AudioCtx();
		const now = ctx.currentTime;
		for (const [offset, freq] of [
			[0, 523.25],
			[0.16, 659.25]
		] as const) {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = 'sine';
			osc.frequency.setValueAtTime(freq, now + offset);
			gain.gain.setValueAtTime(0.0001, now + offset);
			gain.gain.exponentialRampToValueAtTime(0.12, now + offset + 0.02);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.35);
			osc.connect(gain);
			gain.connect(ctx.destination);
			osc.start(now + offset);
			osc.stop(now + offset + 0.36);
		}
		window.setTimeout(() => void ctx.close(), 600);
	} catch {
		/* audio playback may be blocked in headless or restricted contexts */
	}
}

export function createFocusTimer(
	isToday: () => boolean,
	refreshKey: () => unknown,
	isEnabled: () => boolean = () => true,
	initialSnapshot?: () => TimerSnapshot | undefined
) {
	let activity = $state.raw<Activity>();
	let details = $state.raw<TimerSnapshot>();
	let preferences = $state({ ...FOCUS_DEFAULTS });
	let mode = $state<TimerMode>(FOCUS_DEFAULTS.defaultMode);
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
	const completedMessage = (kind: keyof typeof timerLabels) =>
		kind === 'hourglass' ? 'Hourglass time saved.' : `${timerLabels[kind]} complete.`;
	let completion = $derived(
		!active && latestToday?.status === 'completed' ? completedMessage(latestToday.kind) : ''
	);
	let breakSuggested = $derived(!!completion && latestToday?.kind !== 'break');
	let longBreakDue = $derived(
		breakSuggested &&
			latestToday?.kind === 'pomodoro' &&
			!!details?.totals.pomodoros &&
			details.totals.pomodoros % preferences.longBreakEvery === 0
	);
	let breakMinutes = $derived(
		longBreakDue ? preferences.longBreakMinutes : preferences.shortBreakMinutes
	);
	let startLabel = $derived(`Start ${timerLabels[mode]} · ${workMinutes}m`);
	let breakLabel = $derived(`Take ${longBreakDue ? 'long ' : ''}break · ${breakMinutes}m`);

	let revision = 0;
	let reading = false;
	let refreshQueued = false;
	let lastDetailsAt = 0;
	let retryStart: Start | null = null;
	let channel: BroadcastChannel | null = null;
	let baseTitle: string | null = null;
	let lastAppliedTitle: string | null = null;
	let lastHydratedSnapshot: TimerSnapshot | undefined;

	function broadcastSnapshot(snapshot: TimerSnapshot) {
		try {
			channel?.postMessage(snapshot);
		} catch {
			/* ignore non-cloneable or closed channel */
		}
	}

	function acceptActivity(next: Activity) {
		const previous = activity?.active;
		if (previous && !next.active && next.latest?.id === previous.id) {
			if (next.latest.status === 'completed') {
				announcement = completedMessage(previous.kind);
				if (preferences.soundEnabled) playCompletionChime();
			} else {
				announcement =
					previous.kind === 'break' ? 'Break skipped.' : `${timerLabels[previous.kind]} cancelled.`;
			}
		}
		activity = next;
		clock = Date.now();
		offset = next.now - clock;
		loadError = '';
	}

	function acceptDetails(next: TimerSnapshot, broadcast = false) {
		const syncMode = !details || mode === details.preferences.defaultMode;
		for (const { key } of timerSettings) {
			if (!details || preferences[key] === details.preferences[key]) {
				preferences[key] = next.preferences[key];
			}
		}
		if (!details || preferences.defaultMode === details.preferences.defaultMode) {
			preferences.defaultMode = next.preferences.defaultMode;
		}
		if (!details || preferences.soundEnabled === details.preferences.soundEnabled) {
			preferences.soundEnabled = next.preferences.soundEnabled;
		}
		if (syncMode) {
			mode = next.preferences.defaultMode;
		}
		const available = (selected: number) => next.intentions.some(({ id }) => id === selected);
		if (selections.plan != null && !next.active && !available(selections.plan)) {
			selections.plan = undefined;
		}
		if (selections.focus !== null && !available(selections.focus)) selections.focus = null;
		details = next;
		lastDetailsAt = Date.now();
		acceptActivity({ now: next.now, active: next.active, latest: next.latest });
		if (broadcast) broadcastSnapshot(next);
	}

	const initial = untrack(() => initialSnapshot?.());
	if (untrack(() => isEnabled()) && initial) {
		acceptDetails(initial);
		lastHydratedSnapshot = initial;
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
				const next = await orpc().focus.state();
				if (version === revision) acceptDetails(next);
			} else {
				const next = await orpc().focus.activity();
				if (version !== revision) return;
				if (isToday() && (changed(active, next.active) || changed(activity?.latest, next.latest))) {
					const snapshot = await orpc().focus.state();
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

	async function savePreferences(next: typeof FOCUS_DEFAULTS) {
		preferences = { ...next };
		mode = next.defaultMode;
		const save = orpc().focus.savePreferences;
		if (pending || typeof save !== 'function') return;
		try {
			await mutate(async () => {
				const saved = await save({ ...next });
				if (saved) acceptDetails(saved, true);
			});
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not save timer settings.';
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
		const payload = {
			kind,
			minutes,
			intentionId,
			preferences: { ...preferences, defaultMode: mode }
		};
		// Reuse the request ID when retrying the same start after a lost response.
		const prior = retryStart;
		const request =
			prior && JSON.stringify({ ...prior, id: undefined }) === JSON.stringify(payload)
				? prior
				: { ...payload, id: createSessionId() };
		retryStart = request;
		try {
			await mutate(async () => {
				acceptDetails(await orpc().focus.start(request), true);
				retryStart = null;
				announcement = `${timerLabels[kind]} started.`;
			});
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not start timer.';
		}
	}

	async function adjust(deltaMinutes: number, target = active) {
		if (!target || target.kind !== 'hourglass' || pending) return;
		try {
			await mutate(async () => {
				acceptDetails(
					await orpc().focus.adjust({ id: target.id, revision: target.revision, deltaMinutes }),
					true
				);
				announcement =
					deltaMinutes > 0
						? `Added ${deltaMinutes} min to Hourglass.`
						: `Removed ${Math.abs(deltaMinutes)} min from Hourglass.`;
			});
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not adjust timer.';
		}
	}

	async function control(action: RouterInputs['focus']['control']['action'], target = active) {
		if (!target || pending) return;
		try {
			await mutate(async () => {
				acceptDetails(
					await orpc().focus.control({ id: target.id, revision: target.revision, action }),
					true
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
		const snapshot = initialSnapshot?.();
		if (snapshot) {
			if (snapshot !== lastHydratedSnapshot) {
				lastHydratedSnapshot = snapshot;
				untrack(() => {
					if (!pending && (!details || snapshot.now >= details.now)) {
						acceptDetails(snapshot);
					}
				});
			}
			return;
		}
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

	$effect(() => {
		if (typeof document === 'undefined') return;
		if (!active) {
			if (baseTitle !== null && document.title === lastAppliedTitle) {
				document.title = baseTitle;
			}
			baseTitle = null;
			lastAppliedTitle = null;
			return;
		}
		if (baseTitle === null || document.title !== lastAppliedTitle) {
			baseTitle = document.title;
		}
		const label = active.status === 'paused' ? 'Paused' : timerLabels[active.kind];
		const nextTitle = baseTitle
			? `${formatClock(remaining)} · ${label} — ${baseTitle}`
			: `${formatClock(remaining)} · ${label}`;
		document.title = nextTitle;
		lastAppliedTitle = nextTitle;
	});

	onMount(() => {
		let lastPollAt = Date.now();
		if (typeof BroadcastChannel !== 'undefined') {
			channel = new BroadcastChannel('someplice:focus');
			channel.onmessage = (event: MessageEvent<TimerSnapshot>) => {
				if (!pending && isEnabled() && event.data && typeof event.data === 'object') {
					acceptDetails(event.data);
				}
			};
		}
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
			channel?.close();
			channel = null;
			if (
				typeof document !== 'undefined' &&
				baseTitle !== null &&
				document.title === lastAppliedTitle
			) {
				document.title = baseTitle;
			}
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
		get preferences() {
			return preferences;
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
			return breakMinutes;
		},
		get startLabel() {
			return startLabel;
		},
		get breakLabel() {
			return breakLabel;
		},
		get latestToday() {
			return latestToday;
		},
		selectedIntentionId(focusView: boolean): number | null {
			if (focusView) return selections.focus;
			return selections.plan === undefined ? (details?.intentions[0]?.id ?? null) : selections.plan;
		},
		refresh,
		mutate,
		savePreferences,
		start,
		adjust,
		control,
		acceptDetails
	};
}
