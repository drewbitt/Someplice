import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vite-plus/test/browser';
import type { RouterOutputs } from '#lib/orpc/router.js';
import FocusTimer from './FocusTimerHarness.svelte';
import '../../app.css';

const api = vi.hoisted(() => ({
	state: vi.fn(),
	activity: vi.fn(),
	savePreferences: vi.fn(),
	start: vi.fn(),
	adjust: vi.fn(),
	control: vi.fn(),
	moveToEnd: vi.fn()
}));
vi.mock('#lib/orpc/client.js', () => ({
	orpc: () => ({ focus: api, intentions: { moveToEnd: api.moveToEnd } })
}));
const invalidate = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ invalidate }));
type Snapshot = RouterOutputs['focus']['state'];
type Session = NonNullable<Snapshot['active']>;
const defaults = {
	workMinutes: 25,
	hourglassMinutes: 25,
	shortBreakMinutes: 5,
	longBreakMinutes: 20,
	longBreakEvery: 4,
	defaultMode: 'pomodoro' as const,
	soundEnabled: true
};
const session = (kind: Session['kind'] = 'pomodoro'): Session => ({
	id: '11111111-1111-4111-8111-111111111111',
	kind,
	status: 'running',
	day: '2026-11-08',
	intentionId: 1,
	intentionText: 'Read a chapter',
	plannedSeconds: 1500,
	elapsedSeconds: 0,
	startedAt: Date.now(),
	lastStartedAt: Date.now(),
	endedAt: null,
	revision: 0
});
const snapshot = (active: Session | null = null): Snapshot => ({
	now: Date.now(),
	day: '2026-11-08',
	active,
	latest: active,
	recent: [],
	totals: { pomodoros: 0, seconds: 0 },
	preferences: defaults,
	credits: { day: '2026-11-08', byIntention: {} },
	creditIntentions: [
		{ id: 1, text: 'Read a chapter', goalTitle: 'Read' },
		{ id: 2, text: 'Draft proposal', goalTitle: 'Work' }
	],
	intentions: [
		{ id: 1, goalId: 1, text: 'Read a chapter', goalTitle: 'Read', goalColor: 'navy' },
		{ id: 2, goalId: 2, text: 'Draft proposal', goalTitle: 'Work', goalColor: 'green' }
	]
});

beforeEach(() => {
	vi.resetAllMocks();
	api.state.mockResolvedValue(snapshot());
	api.savePreferences.mockImplementation(async (prefs) => {
		const base = (await api.state.getMockImplementation()?.()) ?? snapshot();
		return { ...base, preferences: prefs };
	});
	api.activity.mockImplementation(() => {
		const read = api.state.getMockImplementation();
		return read?.();
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

test('starts the selected intention and prevents duplicate submissions while saving', async () => {
	let resolve!: (value: Snapshot) => void;
	api.start.mockReturnValue(
		new Promise<Snapshot>((done) => {
			resolve = done;
		})
	);
	const screen = await render(FocusTimer, { today: true });
	await expect.element(screen.getByRole('combobox', { name: 'Work on' })).not.toBeInTheDocument();
	await screen.getByRole('button', { name: 'Timer settings' }).click();
	await screen.getByRole('combobox', { name: 'Work on' }).selectOptions('2');
	await screen.getByRole('button', { name: 'Apply' }).click();
	await expect
		.element(screen.getByText('Work on Draft proposal · Work', { exact: true }))
		.toBeVisible();
	await screen.getByRole('button', { name: 'Start Pomodoro · 25m' }).click();
	await expect.element(screen.getByRole('button', { name: 'Start Pomodoro · 25m' })).toBeDisabled();
	expect(api.start).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({
			kind: 'pomodoro',
			intentionId: 2,
			minutes: 25,
			preferences: defaults
		})
	);
	const current = { ...session(), intentionId: 2, intentionText: 'Draft proposal' };
	api.state.mockResolvedValue(snapshot(current));
	resolve(snapshot(current));
	await expect.element(screen.getByRole('timer')).toHaveTextContent('25:00');
	await expect.element(screen.getByText('Draft proposal', { exact: true })).toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Pause', exact: true }))
		.not.toBeInTheDocument();
});

test('failed starts preserve settings and reuse their request ID on retry', async () => {
	api.start.mockRejectedValue(new Error('Offline'));
	const screen = await render(FocusTimer, { today: true });
	await screen.getByRole('button', { name: 'Start Pomodoro · 25m' }).click();
	await expect.element(screen.getByRole('alert')).toHaveTextContent('Offline');
	await screen.getByRole('button', { name: 'Start Pomodoro · 25m' }).click();
	expect(api.start).toHaveBeenCalledTimes(2);
	expect(api.start.mock.calls[0][0].id).toBe(api.start.mock.calls[1][0].id);
});

test('strict cancellation explains lost credit and Escape keeps the timer running', async () => {
	api.state.mockResolvedValue(snapshot(session()));
	const screen = await render(FocusTimer, { today: true });
	await screen
		.getByRole('region', { name: 'Pomodoro', exact: true })
		.getByRole('button', { name: 'Cancel Pomodoro', exact: true })
		.click();
	await expect.element(screen.getByRole('dialog')).toBeVisible();
	await expect.element(screen.getByRole('dialog').getByText(/This unfinished block/)).toBeVisible();
	await userEvent.keyboard('{Escape}');
	await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
	expect(api.control).not.toHaveBeenCalled();
	await screen
		.getByRole('region', { name: 'Pomodoro', exact: true })
		.getByRole('button', { name: 'Cancel Pomodoro', exact: true })
		.click();
	const cancelled = snapshot();
	cancelled.latest = {
		...session(),
		status: 'cancelled',
		endedAt: Date.now(),
		lastStartedAt: null,
		revision: 1
	};
	api.control.mockResolvedValue(cancelled);
	api.state.mockResolvedValue(cancelled);
	await screen
		.getByRole('dialog')
		.getByRole('button', { name: 'Cancel Pomodoro', exact: true })
		.click();
	expect(api.control).toHaveBeenCalledExactlyOnceWith({
		id: session().id,
		revision: 0,
		action: 'cancel'
	});
	await expect.element(screen.getByRole('button', { name: 'Start Pomodoro · 25m' })).toBeVisible();
});

test('hourglass supports pause and partial save without cancellation confirmation', async () => {
	const current = session('hourglass');
	api.state.mockResolvedValue(snapshot(current));
	const screen = await render(FocusTimer, { today: true, focusView: true });
	const paused = {
		...current,
		status: 'paused' as const,
		lastStartedAt: null,
		elapsedSeconds: 120,
		revision: 1
	};
	api.control.mockResolvedValue(snapshot(paused));
	api.state.mockResolvedValue(snapshot(paused));
	await screen.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect.element(screen.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
	await expect.element(screen.getByRole('timer')).toHaveTextContent('23:00');
	const saved = snapshot();
	saved.latest = { ...paused, status: 'completed', endedAt: Date.now(), revision: 2 };
	saved.recent = [saved.latest];
	saved.totals.seconds = 120;
	api.control.mockResolvedValue(saved);
	api.state.mockResolvedValue(saved);
	await screen.getByRole('button', { name: 'Save & stop' }).click();
	expect(api.control).toHaveBeenLastCalledWith({
		id: current.id,
		revision: 1,
		action: 'stop'
	});
	await expect.element(screen.getByText('0 Pomodoros · 2 min recorded today')).toBeVisible();
	await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
});

test('reconciles an expired clock once and announces completion without starting another timer', async () => {
	vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
	const current = { ...session(), plannedSeconds: 60 };
	api.state.mockResolvedValue(snapshot(current));
	const screen = await render(FocusTimer, { today: true });
	await expect.element(screen.getByRole('timer')).toBeVisible();
	const finished = snapshot();
	finished.latest = {
		...current,
		status: 'completed',
		elapsedSeconds: 60,
		endedAt: current.startedAt + 60_000,
		lastStartedAt: null
	};
	api.state.mockResolvedValue(finished);
	await vi.advanceTimersByTimeAsync(60_000);
	await expect.element(screen.getByRole('status')).toHaveTextContent('Pomodoro complete.');
	await expect.element(screen.getByRole('button', { name: 'Take break · 5m' })).toBeVisible();
	expect(api.start).not.toHaveBeenCalled();
});

test('keeps a pinned active timer available in the compact cross-page view', async () => {
	const current = session();
	api.state.mockResolvedValue(snapshot(current));
	const screen = await render(FocusTimer, { today: true });
	await expect.element(screen.getByText('Read a chapter', { exact: true })).toBeVisible();
	await screen.rerender({ today: false, refreshKey: { page: 'goals' } });
	await expect.element(screen.getByRole('link', { name: 'Open Focus timer' })).toBeVisible();
	await expect.element(screen.getByRole('timer')).toBeVisible();
	expect(api.start).not.toHaveBeenCalled();
});

test('uses editable durations, unassigned work and the long break suggestion', async () => {
	const initial = snapshot();
	initial.latest = { ...session(), status: 'completed', lastStartedAt: null, endedAt: Date.now() };
	initial.totals.pomodoros = 3;
	api.state.mockResolvedValue(initial);
	api.savePreferences.mockImplementation(async (prefs) => {
		initial.preferences = prefs;
		return { ...initial };
	});
	api.start.mockRejectedValue(new Error('Offline'));
	const screen = await render(FocusTimer, { today: true });
	await screen.getByRole('button', { name: 'Timer settings' }).click();
	await screen.getByRole('combobox', { name: 'Mode' }).selectOptions('hourglass');
	await screen.getByRole('combobox', { name: 'Work on' }).selectOptions('');
	await screen.getByRole('spinbutton', { name: 'Hourglass minutes' }).fill('12');
	await screen.getByRole('spinbutton', { name: 'Pomodoros per long break' }).fill('3');
	await screen.getByRole('button', { name: 'Apply' }).click();
	await expect.element(screen.getByText('Unassigned work', { exact: true })).toBeVisible();
	await screen.getByRole('button', { name: 'Start Hourglass · 12m' }).click();
	expect(api.start).toHaveBeenCalledWith(
		expect.objectContaining({
			minutes: 12,
			intentionId: null,
			kind: 'hourglass',
			preferences: expect.objectContaining({ longBreakEvery: 3 })
		})
	);
	await expect.element(screen.getByRole('button', { name: 'Take long break · 20m' })).toBeVisible();
});

test('a failed initial sync has a working retry', async () => {
	api.state.mockRejectedValueOnce(new Error('Offline'));
	const screen = await render(FocusTimer, { today: true });
	await screen.getByRole('button', { name: 'Retry timer sync' }).click();
	await expect.element(screen.getByRole('button', { name: 'Start Pomodoro · 25m' })).toBeVisible();
});

test('syncs untouched timer settings while keeping a local edit', async () => {
	const screen = await render(FocusTimer, { today: true });
	await screen.getByRole('button', { name: 'Timer settings' }).click();
	const pomodoro = screen.getByRole('spinbutton', { name: 'Pomodoro minutes' });
	await pomodoro.fill('17');
	api.state.mockResolvedValue({
		...snapshot(),
		preferences: { ...defaults, workMinutes: 35, shortBreakMinutes: 8 }
	});
	await screen.rerender({ today: true, refreshKey: 'another tab saved settings' });
	await expect
		.element(screen.getByRole('spinbutton', { name: 'Short break minutes' }))
		.toHaveValue(8);
	await expect.element(pomodoro).toHaveValue(17);
	await screen.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
	await expect.element(screen.getByRole('button', { name: 'Start Pomodoro · 35m' })).toBeVisible();
});

test('uses lightweight polls off Today and loads details when opening Plan', async () => {
	const current = session();
	api.activity.mockResolvedValue({ now: Date.now(), active: current, latest: current });
	const screen = await render(FocusTimer, { today: false });
	await expect.element(screen.getByRole('timer')).toBeVisible();
	expect(api.activity).toHaveBeenCalledTimes(1);
	expect(api.state).not.toHaveBeenCalled();
	await screen.rerender({ today: true });
	await expect.element(screen.getByRole('button', { name: 'Start Pomodoro · 25m' })).toBeVisible();
	expect(api.state).toHaveBeenCalledTimes(1);
});

test('a timer read started before a local session cannot hide the new session', async () => {
	const screen = await render(FocusTimer, { today: true });
	const start = screen.getByRole('button', { name: 'Start Pomodoro · 25m' });
	await expect.element(start).toBeEnabled();

	let resolve!: (value: Snapshot) => void;
	const staleRead = new Promise<Snapshot>((done) => (resolve = done));
	api.state.mockReturnValueOnce(staleRead);
	await screen.rerender({ refreshKey: 'background plan refresh' });
	expect(api.state).toHaveBeenCalledTimes(2);

	api.start.mockResolvedValueOnce(snapshot(session()));
	await start.click();
	await expect.element(screen.getByRole('timer')).toBeVisible();

	resolve(snapshot());
	await staleRead;
	await expect.element(screen.getByRole('timer')).toBeVisible();
	await expect.element(screen.getByRole('status')).toHaveTextContent('Pomodoro started.');
});

test('Focus retries a failed rollover after the timer refreshes', async () => {
	invalidate.mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(undefined);
	api.state.mockImplementation(async () => ({ ...snapshot(), day: '2026-11-09' }));
	const screen = await render(FocusTimer, { today: true, focusView: true });
	const alert = screen.getByText('Could not refresh Today.', { exact: true });
	await expect.element(alert).toBeVisible();
	expect(invalidate).toHaveBeenCalledTimes(1);

	await screen.rerender({ refreshKey: 'reconnect' });

	await expect.poll(() => invalidate.mock.calls).toEqual([['app:focus-plan'], ['app:focus-plan']]);
	await expect.element(alert).not.toBeInTheDocument();
});

test('running timer displays wall-clock finish time outside role=timer', async () => {
	api.state.mockResolvedValue(snapshot(session()));
	const screen = await render(FocusTimer, { today: true });
	await expect.element(screen.getByRole('timer')).toHaveTextContent('25:00');
	await expect.element(screen.getByText(/^til \d{1,2}:\d{2}/)).toBeInTheDocument();
});

test('FocusView quick-pick buttons select the top or a random intention', async () => {
	const screen = await render(FocusTimer, { today: true, focusView: true });
	await expect.element(screen.getByRole('button', { name: 'Next up', exact: true })).toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Pick random', exact: true }))
		.toBeVisible();
	await screen.getByRole('button', { name: 'Next up', exact: true }).click();
	await expect.element(screen.getByRole('heading', { name: 'Read a chapter' })).toBeVisible();
	await screen.getByRole('button', { name: 'Choose another', exact: true }).click();
	vi.spyOn(Math, 'random').mockReturnValue(0.99);
	await screen.getByRole('button', { name: 'Pick random', exact: true }).click();
	await expect.element(screen.getByRole('heading', { name: 'Draft proposal' })).toBeVisible();
});

test('FocusView Move to end advances selection, Start stays primary after pomodoro, and Break options menu opens', async () => {
	const donePomodoro: Session = {
		...session('pomodoro'),
		status: 'completed',
		endedAt: Date.now()
	};
	api.state.mockResolvedValue({
		...snapshot(null),
		latest: donePomodoro,
		totals: { pomodoros: 1, seconds: 1500 }
	});
	api.moveToEnd.mockResolvedValue([
		{ id: 2, orderNumber: 1 },
		{ id: 1, orderNumber: 2 }
	]);
	const screen = await render(FocusTimer, { today: true, focusView: true });
	await screen.getByRole('button', { name: 'Next up', exact: true }).click();
	await expect.element(screen.getByRole('heading', { name: 'Read a chapter' })).toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Start Pomodoro · 25m' }))
		.toHaveClass('btn-primary');
	await expect
		.element(screen.getByRole('button', { name: 'Take break · 5m' }))
		.not.toHaveClass('btn-primary');

	await screen.getByText('Break options').click();
	await expect
		.element(screen.getByRole('button', { name: 'Start long break · 20m' }))
		.toBeVisible();

	await screen.getByRole('button', { name: 'Move to end', exact: true }).click();
	await expect.poll(() => api.moveToEnd).toHaveBeenCalledExactlyOnceWith({ id: 1 });
	await expect.element(screen.getByRole('heading', { name: 'Draft proposal' })).toBeVisible();
});
