import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { tick } from 'svelte';
import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vite-plus/test/browser';
import type { DraftRow } from '#lib/orpc/routes/drafts.js';
import type { Intention } from '#lib/orpc/types.js';
import { api, goal, intention } from '../browser-fixtures.js';
import NotDonesPanel from './NotDonesPanel.svelte';
import ActionsDisplay from './ActionsDisplay.svelte';
import IntentionsModal from './IntentionsModal.svelte';
import Review from './review-outcomes/Review.svelte';
import PriorityModal from '../shared/PriorityModal.svelte';
import TomorrowDraftPanel from './TomorrowDraftPanel.svelte';
import { appTimeZone } from '#lib/stores/timezone.svelte.js';
import TodayPage from '../../../routes/today/+page.svelte';
import { todaysIntentions } from '#lib/stores/todaysIntentions.js';
import { ORPCError } from '@orpc/client';
import { dateKeyInZone } from '#lib/utils/index.js';
import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
import { FOCUS_DEFAULTS } from '#lib/focus.js';
import type { TimerSnapshot } from '#lib/stores/focus-timer.svelte.js';

vi.mock('$app/navigation', () =>
	import('../browser-fixtures.js').then(({ navigation }) => navigation)
);
vi.mock('#lib/orpc/client.js', () =>
	import('../browser-fixtures.js').then(({ client }) => ({ orpc: () => client }))
);

beforeEach(() => {
	todaysIntentions.current = null;
	todayPageErrorStore.setError(null);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const todayData = (
	overrides: Partial<{
		today: string;
		intentions: Intention[];
		recentIntentions: Intention[];
		drafts: DraftRow[];
	}> = {}
) => {
	const today = overrides.today ?? dateKeyInZone(appTimeZone.current);
	const focusState: TimerSnapshot = {
		now: Date.now(),
		active: null,
		latest: null,
		day: today,
		recent: [],
		totals: { pomodoros: 0, seconds: 0 },
		credits: { day: today, byIntention: {} },
		intentions: [],
		creditIntentions: [],
		preferences: { ...FOCUS_DEFAULTS }
	};
	return {
		today,
		goals: [goal],
		intentions: [],
		intentionsOnLatestDate: [],
		priorities: [],
		inactiveGoals: [],
		recentIntentions: [],
		hasOutstandingOutcome: false,
		reviewGoals: [],
		focusState,
		drafts: [],
		...overrides
	};
};

test.each([
	['2026-03-08T05:30:00Z', '2026-03-09T04:00:00Z'],
	['2026-11-01T04:30:00Z', '2026-11-02T05:00:00Z']
])('Today rechecks the date across DST from %s', async (start, midnight) => {
	vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
	vi.setSystemTime(new Date(start));
	appTimeZone.set('America/New_York');
	await render(TodayPage, { data: todayData({ today: start.slice(0, 10) }) });
	expect(api.refresh).not.toHaveBeenCalled();
	vi.setSystemTime(new Date(new Date(midnight).getTime() - 60_000));
	await vi.advanceTimersByTimeAsync(60_000);
	expect(api.refresh).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(60_000);
	expect(api.refresh).toHaveBeenCalledTimes(1);
});

test.each([false, true])(
	'conflict refresh preserves the tab-local draft (additional=%s)',
	async (additional) => {
		const data = todayData({ intentions: additional ? [intention] : [] });
		const screen = await render(TodayPage, { data });
		if (additional) await screen.getByRole('button', { name: /^Add more/ }).click();
		const draft = '1a)  Keep my local draft';
		await screen.getByRole('textbox', { name: 'Daily intentions' }).fill(draft);
		const refreshedIntentions = additional
			? [intention, { ...intention, id: 2, orderNumber: 2, text: 'Saved in another tab' }]
			: [intention];
		api.invalidate.mockImplementation(() =>
			screen.rerender({ data: { ...data, intentions: refreshedIntentions } })
		);
		api.updateIntentions.mockRejectedValueOnce(
			new ORPCError('CONFLICT', { message: 'Changed elsewhere' })
		);
		// A successful save in another tab clears the shared draft, not this editor.
		todaysIntentions.current = null;
		await screen.getByRole('button', { name: /^Set .* intentions$/ }).click();
		await expect.poll(() => todayPageErrorStore.current).toBe('Changed elsewhere');
		await expect
			.element(screen.getByRole('textbox', { name: 'Daily intentions' }))
			.toHaveValue(draft);
		await screen.getByRole('button', { name: /^Set .* intentions$/ }).click();
		expect(api.updateIntentions).toHaveBeenLastCalledWith({
			intentions: [
				expect.objectContaining({
					orderNumber: refreshedIntentions.length + 1,
					subIntentionQualifier: 'a',
					text: 'Keep my local draft'
				})
			]
		});
		await screen.getByRole('button', { name: /^Add more/ }).click();
		await expect.element(screen.getByRole('textbox', { name: 'Daily intentions' })).toHaveValue('');
	}
);

test.each([false, true])(
	'Today refreshes stale hydration and retries failures (%s)',
	async (fail) => {
		vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
		vi.setSystemTime(new Date('2026-10-19T00:00:00Z'));
		appTimeZone.set('UTC');
		if (fail) api.refresh.mockRejectedValueOnce(new Error('Offline'));
		await render(TodayPage, { data: todayData({ today: '2026-10-18' }) });
		expect(api.refresh).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(api.refresh).toHaveBeenCalledTimes(fail ? 2 : 1);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(api.refresh).toHaveBeenCalledTimes(fail ? 2 : 1);
	}
);

test('NotDones uses a native modal, cancels without mutation, and resets strategy', async () => {
	const recent = [1, 2, 3].map((id) => ({
		...intention,
		id,
		date: `2026-10-0${id}T12:00:00.000Z`
	}));
	const onImport = vi.fn();
	const screen = await render(NotDonesPanel, {
		goals: [goal],
		today: '2026-10-04',
		recentIntentions: recent,
		plannedIntentions: [],
		onImport
	});
	const trigger = screen.getByRole('button', { name: 'Add to today: Read a chapter' });
	// Keyboard activation establishes a return-focus target in WebKit too,
	// where pointer clicks do not focus buttons.
	await userEvent.type(trigger, '{Enter}');
	expect(document.querySelector('dialog')?.matches(':modal')).toBe(true);
	const strategy = screen.getByRole('textbox', { name: 'How will you make it happen today?' });
	await strategy.fill('Old strategy');
	await userEvent.keyboard('{Escape}');
	await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
	await expect.element(trigger).toHaveFocus();
	expect(onImport).not.toHaveBeenCalled();
	expect(api.setStatus).not.toHaveBeenCalled();
	await trigger.click();
	await expect.element(strategy).toHaveValue('');
	await expect.element(screen.getByRole('button', { name: 'Keep', exact: true })).toBeDisabled();
	await strategy.fill('Before breakfast');
	await screen.getByRole('button', { name: 'Keep', exact: true }).click();
	expect(onImport).toHaveBeenCalledExactlyOnceWith('1) Read a chapter ⟶ Before breakfast', {
		goalId: 1,
		subIntentionQualifier: null,
		text: 'Read a chapter ⟶ Before breakfast'
	});
});

test('NotDones offers deferred items and imports them as active intentions', async () => {
	const onImport = vi.fn();
	const screen = await render(NotDonesPanel, {
		goals: [goal],
		today: '2026-10-02',
		recentIntentions: [{ ...intention, status: 'not_today' }],
		plannedIntentions: [],
		onImport
	});
	await expect.element(screen.getByText('Thu · Deferred')).toBeVisible();
	await screen.getByRole('button', { name: 'Add to today: Read a chapter' }).click();
	expect(onImport).toHaveBeenCalledExactlyOnceWith('1) Read a chapter', {
		goalId: 1,
		subIntentionQualifier: null,
		text: 'Read a chapter'
	});
	await screen.rerender({ plannedIntentions: [intention] });
	await expect
		.element(screen.getByRole('button', { name: /^Add to today:/ }))
		.not.toBeInTheDocument();
});

test('skipping a NotDone survives remounts but expires the next day without changing history', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-10-02T12:00:00Z'));
	appTimeZone.set('UTC');
	const deferred = { ...intention, text: 'Deferred episode', status: 'not_today' as const };
	const props = {
		goals: [goal],
		today: '2026-10-02',
		recentIntentions: [deferred],
		plannedIntentions: [],
		onImport: vi.fn()
	};
	const screen = await render(NotDonesPanel, props);
	await screen.getByRole('button', { name: 'Skip today: Deferred episode' }).click();
	await expect
		.element(screen.getByRole('button', { name: /^Add to today:/ }))
		.not.toBeInTheDocument();
	expect(api.setStatus).not.toHaveBeenCalled();
	expect(props.recentIntentions).toEqual([deferred]);
	await screen.unmount();
	const remounted = await render(NotDonesPanel, props);
	await expect.element(remounted.getByRole('region', { name: 'NotDones' })).not.toBeInTheDocument();
	await remounted.unmount();
	vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));
	const tomorrow = await render(NotDonesPanel, { ...props, today: '2026-10-03' });
	await expect
		.element(tomorrow.getByRole('button', { name: 'Add to today: Deferred episode' }))
		.toBeVisible();
});

test('NotDones provides an accessible, reversible skip without a history request', async () => {
	const screen = await render(NotDonesPanel, {
		goals: [goal],
		today: '2026-10-02',
		recentIntentions: [{ ...intention, text: 'Undo task' }],
		plannedIntentions: [],
		onImport: vi.fn()
	});
	const add = screen.getByRole('button', { name: 'Add to today: Undo task' });
	await expect.element(add).toBeVisible();
	await screen.getByRole('button', { name: 'Skip today: Undo task' }).click();
	await expect.element(add).not.toBeInTheDocument();
	await expect.element(screen.getByText('Skipped for today: Undo task')).toBeVisible();
	await screen.getByRole('button', { name: 'Undo skip' }).click();
	await expect.element(add).toBeVisible();
	expect(api.setStatus).not.toHaveBeenCalled();
	expect(api.list).not.toHaveBeenCalled();
});

test('Today refreshes recovery history when server data changes without remounting', async () => {
	const data = todayData({ recentIntentions: [intention] });
	const screen = await render(TodayPage, { data });
	await expect
		.element(screen.getByRole('button', { name: 'Add to today: Read a chapter' }))
		.toBeVisible();
	await screen.rerender({
		data: { ...data, recentIntentions: [{ ...intention, status: 'done' }] }
	});
	await expect
		.element(screen.getByRole('button', { name: 'Add to today: Read a chapter' }))
		.not.toBeInTheDocument();
	expect(api.list).not.toHaveBeenCalled();
});

test('draft recovery stays deduplicated and saveable after refreshed empty server data', async () => {
	const data = todayData({ recentIntentions: [{ ...intention, status: 'not_today' as const }] });
	const screen = await render(TodayPage, { data });
	const add = screen.getByRole('button', { name: 'Add to today: Read a chapter' });
	await add.click();
	await expect.element(add).not.toBeInTheDocument();
	await screen.rerender({ data: { ...data } });
	await expect
		.element(screen.getByRole('textbox', { name: 'Daily intentions' }))
		.toHaveValue('1) Read a chapter');
	await expect.element(add).not.toBeInTheDocument();
	await screen.getByRole('button', { name: /^Set .* intentions$/ }).click();
	expect(api.updateIntentions).toHaveBeenCalledExactlyOnceWith({
		intentions: [expect.objectContaining({ status: 'pending', text: 'Read a chapter' })]
	});
});

test('returning to the tab refreshes page data once without a separate history request', async () => {
	const request = Promise.withResolvers<void>();
	api.refresh.mockReturnValue(request.promise);
	let hidden = false;
	vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
	await render(TodayPage, { data: todayData() });
	hidden = true;
	document.dispatchEvent(new Event('visibilitychange'));
	await tick();
	hidden = false;
	document.dispatchEvent(new Event('visibilitychange'));
	await tick();
	document.dispatchEvent(new Event('visibilitychange'));
	await tick();
	expect(api.refresh).toHaveBeenCalledTimes(1);
	request.resolve();
	await request.promise;
	expect(api.list).not.toHaveBeenCalled();
});

test.each(['pending', 'not_today'] as const)(
	'the %s modal changes status without submitting stale text',
	async (status) => {
		const screen = await render(IntentionsModal, {
			goals: [goal],
			intention: { ...intention, status },
			opened: true
		});
		await screen
			.getByRole('button', { name: status === 'not_today' ? 'Mark pending' : 'Not today' })
			.click();
		expect(api.setStatus).toHaveBeenCalledExactlyOnceWith({
			ids: [intention.id],
			status: status === 'not_today' ? 'pending' : 'not_today'
		});
		expect(api.invalidate).toHaveBeenCalledExactlyOnceWith('app:today');
	}
);

test('checkbox changes are single-flight and roll back after failure', async () => {
	const failed = Promise.withResolvers<Intention[]>();
	const retry = Promise.withResolvers<Intention[]>();
	api.setCompletion.mockReturnValueOnce(failed.promise).mockReturnValueOnce(retry.promise);
	const screen = await render(ActionsDisplay, {
		recentIntentions: [],
		today: intention.date.slice(0, 10),
		goals: [goal],
		intentions: [intention, { ...intention, id: 2, text: 'Next' }]
	});
	const checkbox = screen.getByRole('checkbox', { name: /Read a chapter$/ });
	await checkbox.click();
	await expect.element(checkbox).toBeDisabled();
	await expect.element(screen.getByRole('button', { name: '1) Next', exact: true })).toBeDisabled();
	expect(api.setCompletion).toHaveBeenCalledExactlyOnceWith({ id: intention.id, completed: true });
	failed.reject(new Error('Offline'));
	await expect.element(checkbox).not.toBeDisabled();
	await expect.element(checkbox).not.toBeChecked();
	await checkbox.click();
	retry.resolve([
		{ ...intention, status: 'done' },
		{ ...intention, id: 2, text: 'Next' }
	]);
	await expect.element(checkbox).toBeChecked();
	await expect.element(checkbox).not.toBeDisabled();
});

test('the current intention skips done, deferred and archived items', async () => {
	const rows: Intention[] = [
		{ ...intention, id: 1, status: 'done', text: 'Finished' },
		{ ...intention, id: 2, status: 'not_today', text: 'Deferred' },
		{ ...intention, id: 3, goalId: 2, text: 'Archived' },
		{ ...intention, id: 4, text: 'Focus here' },
		{ ...intention, id: 5, text: 'Then here' }
	];
	const screen = await render(ActionsDisplay, {
		recentIntentions: [],
		today: intention.date.slice(0, 10),
		goals: [goal, { ...goal, id: 2, active: 0, orderNumber: 2 }],
		intentions: rows
	});
	const current = () => screen.container.querySelectorAll('[aria-current="step"]');
	expect(current()).toHaveLength(1);
	expect(current()[0].textContent).toContain('Focus here');
});

test('native activation uses server order and keeps focus on the moved intention', async () => {
	const later = { ...intention, id: 2, orderNumber: 2, text: 'Later task' };
	const refreshed = { ...intention, orderNumber: 2, text: 'Updated in another tab' };
	const completed: Intention[] = [{ ...later, status: 'done', orderNumber: 1 }, refreshed];
	api.setCompletion
		.mockResolvedValueOnce(completed)
		.mockResolvedValueOnce([{ ...later, orderNumber: 1 }, refreshed])
		.mockResolvedValueOnce(completed);
	const screen = await render(ActionsDisplay, {
		recentIntentions: [],
		today: intention.date.slice(0, 10),
		goals: [goal],
		intentions: [intention, later]
	});
	const action = screen.getByRole('button', { name: '1) Later task', exact: true });
	await userEvent.type(action, '{Enter}');
	await expect.element(action).toHaveAttribute('aria-pressed', 'true');
	await expect.element(action).toHaveFocus();
	expect(
		[...screen.container.querySelectorAll('.intention-row')].map((row) => row.textContent?.trim())
	).toEqual(['1) Later task', '1) Updated in another tab']);
	await action.click();
	await expect.element(action).toHaveAttribute('aria-pressed', 'false');
	await userEvent.type(action, ' ');
	await expect.element(action).toHaveAttribute('aria-pressed', 'true');
});

test.each(['completion', 'reorder'] as const)(
	'a late %s response cannot replace the next day',
	async (operation) => {
		const request = Promise.withResolvers<Intention[]>();
		(operation === 'completion' ? api.setCompletion : api.reorder).mockReturnValueOnce(
			request.promise
		);
		const screen = await render(ActionsDisplay, {
			recentIntentions: [],
			today: '2026-10-01',
			goals: [goal],
			intentions: [intention, { ...intention, id: 2, orderNumber: 2, text: 'Next' }]
		});
		if (operation === 'completion') {
			await screen.getByRole('button', { name: '1) Read a chapter', exact: true }).click();
		} else {
			await userEvent.type(
				screen.getByRole('listitem', { name: '1) Read a chapter', exact: true }),
				'{Enter}{ArrowDown}'
			);
		}
		await screen.rerender({
			today: '2026-10-02',
			intentions: [{ ...intention, id: 3, text: 'New day' }]
		});
		request.resolve([intention, { ...intention, id: 2, orderNumber: 2, text: 'Next' }]);
		await userEvent.keyboard('{Escape}');
		await expect
			.element(screen.getByRole('button', { name: '1) New day', exact: true }))
			.toBeEnabled();
		await expect
			.element(screen.getByRole('button', { name: '1) Read a chapter', exact: true }))
			.not.toBeInTheDocument();
	}
);

test('failed reorder discards the preview and releases the save lock', async () => {
	api.reorder.mockRejectedValueOnce(new Error('Save failed'));
	const screen = await render(ActionsDisplay, {
		recentIntentions: [],
		today: intention.date.slice(0, 10),
		goals: [goal],
		intentions: [intention, { ...intention, id: 2, orderNumber: 2, text: 'Next' }]
	});
	const row = screen.getByRole('listitem', { name: '1) Read a chapter', exact: true });
	await userEvent.type(row, '{Enter}{ArrowDown}');
	await expect.poll(() => todayPageErrorStore.current).toBe('Save failed');
	await userEvent.keyboard('{Escape}');
	await expect.element(screen.getByRole('button', { name: '1) Next', exact: true })).toBeEnabled();
	expect(
		[...screen.container.querySelectorAll('.intention-row .goal-text')].map((row) =>
			row.textContent?.trim()
		)
	).toEqual(['1) Read a chapter', '1) Next']);
	expect(api.refresh).not.toHaveBeenCalled();
});

test('failed review loading blocks saving and exposes a working retry', async () => {
	api.list.mockRejectedValueOnce(new Error('Offline'));
	const screen = await render(Review, {
		intentionsOnLatestDate: [intention],
		setHasOutstandingOutcome: vi.fn()
	});
	await expect.element(screen.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
	await screen.getByRole('button', { name: 'Retry', exact: true }).click();
	await expect.element(screen.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
	expect(api.saveReview).not.toHaveBeenCalled();
});

const savedDraftRow = (overrides: Partial<DraftRow> = {}): DraftRow => ({
	id: 1,
	goalId: 1,
	orderNumber: 1,
	text: 'Draft morning task',
	subIntentionQualifier: 'a',
	createdAt: '2026-10-19T22:00:00.000Z',
	updatedAt: '2026-10-19T22:00:00.000Z',
	...overrides
});

test('tomorrow draft panel is gated to after today has intentions and ignores Shift+I inside textarea', async () => {
	const emptyScreen = await render(TodayPage, { data: todayData({ today: '2026-10-20' }) });
	await expect
		.element(emptyScreen.getByRole('button', { name: /^Draft for / }))
		.not.toBeInTheDocument();
	window.dispatchEvent(new KeyboardEvent('keydown', { key: 'I', shiftKey: true, bubbles: true }));
	await expect
		.element(emptyScreen.getByRole('region', { name: 'Draft intentions for tomorrow' }))
		.not.toBeInTheDocument();
	await emptyScreen.unmount();

	const data = todayData({
		today: '2026-10-20',
		intentions: [intention],
		drafts: [savedDraftRow()]
	});
	const screen = await render(TodayPage, { data });
	const trigger = screen.getByRole('button', { name: /^Draft for Wednesday/ });
	await expect.element(trigger).toBeVisible();
	await expect.element(trigger).toHaveAttribute('aria-expanded', 'false');
	await expect.element(trigger).toHaveTextContent('Draft for Wednesday 1');

	// Shift+I toggles open when focus is not in a text input
	window.dispatchEvent(new KeyboardEvent('keydown', { key: 'I', shiftKey: true, bubbles: true }));
	const panel = screen.getByRole('region', { name: 'Draft intentions for tomorrow' });
	await expect.element(panel).toBeVisible();
	await expect.element(trigger).toHaveAttribute('aria-expanded', 'true');

	const draftBox = screen.getByRole('textbox', { name: 'Draft intentions for tomorrow' });
	await expect.element(draftBox).toHaveValue('1a) Draft morning task');
	// Shift+I while focused inside textarea must NOT close the panel
	draftBox
		.element()
		.dispatchEvent(new KeyboardEvent('keydown', { key: 'I', shiftKey: true, bubbles: true }));
	await expect.element(panel).toBeVisible();

	api.replaceDrafts.mockResolvedValueOnce([
		savedDraftRow({ id: 2, text: 'Prep demo', subIntentionQualifier: null })
	]);
	await draftBox.fill('1) Prep demo');
	await screen.getByRole('button', { name: 'Save draft', exact: true }).click();
	expect(api.replaceDrafts).toHaveBeenCalledExactlyOnceWith({
		items: [{ goalId: 1, orderNumber: 1, text: 'Prep demo', subIntentionQualifier: null }]
	});
	await expect.element(screen.getByText('Draft saved for tomorrow.')).toBeVisible();

	await screen.getByRole('button', { name: 'Clear draft', exact: true }).click();
	expect(api.clearDrafts).toHaveBeenCalledOnce();
	await expect.element(draftBox).toHaveValue('');
});

test('empty day prefills from saved draft without auto-inserting and supports discard', async () => {
	const data = todayData({
		today: '2026-10-20',
		drafts: [
			savedDraftRow({ id: 1, text: 'First draft', subIntentionQualifier: null }),
			savedDraftRow({ id: 2, orderNumber: 2, text: 'Second draft', subIntentionQualifier: 'b' })
		]
	});
	const screen = await render(TodayPage, { data });
	const box = screen.getByRole('textbox', { name: 'Daily intentions' });
	await expect.element(box).toHaveValue('1) First draft\n1b) Second draft');
	await expect
		.element(
			screen.getByText('Prefilled from your draft for today — review or edit before setting.')
		)
		.toBeVisible();
	expect(api.updateIntentions).not.toHaveBeenCalled();

	await screen.getByRole('button', { name: 'Discard draft', exact: true }).click();
	expect(api.clearDrafts).toHaveBeenCalledOnce();
	await expect.element(box).toHaveValue('');
});

test('empty day preserves existing local draft and offers Load draft', async () => {
	todaysIntentions.current = '1) Already typing locally';
	const screen = await render(TodayPage, {
		data: todayData({
			today: '2026-10-20',
			drafts: [
				savedDraftRow({ id: 1, text: 'First draft', subIntentionQualifier: null }),
				savedDraftRow({ id: 2, orderNumber: 2, text: 'Second draft', subIntentionQualifier: 'b' })
			]
		})
	});
	const box = screen.getByRole('textbox', { name: 'Daily intentions' });
	await expect.element(box).toHaveValue('1) Already typing locally');
	await expect.element(screen.getByText('You have a saved draft (2) ready.')).toBeVisible();
	await screen.getByRole('button', { name: 'Load draft', exact: true }).click();
	await expect.element(box).toHaveValue('1) First draft\n1b) Second draft');
});

test('saving promoted empty-day intentions clears drafts, while adding more preserves tomorrow draft', async () => {
	const emptyScreen = await render(TodayPage, {
		data: todayData({
			today: '2026-10-20',
			drafts: [savedDraftRow({ text: 'Promote me', subIntentionQualifier: null })]
		})
	});
	await emptyScreen.getByRole('button', { name: /^Set .* intentions$/ }).click();
	await expect.poll(() => api.updateIntentions).toHaveBeenCalledOnce();
	await expect.poll(() => api.clearDrafts).toHaveBeenCalledOnce();
	await emptyScreen.unmount();

	api.updateIntentions.mockClear();
	api.clearDrafts.mockClear();

	const setScreen = await render(TodayPage, {
		data: todayData({
			today: '2026-10-20',
			intentions: [intention],
			drafts: [savedDraftRow({ text: 'Keep for tomorrow', subIntentionQualifier: null })]
		})
	});
	await setScreen.getByRole('button', { name: /^Add more / }).click();
	await setScreen.getByRole('textbox', { name: 'Daily intentions' }).fill('1) Extra today item');
	await setScreen.getByRole('button', { name: /^Set .* intentions$/ }).click();
	await expect.poll(() => api.updateIntentions).toHaveBeenCalledOnce();
	expect(api.clearDrafts).not.toHaveBeenCalled();
});

test('clicking a GoalBadge inserts its prefix into the intentions editor', async () => {
	const screen = await render(TodayPage, { data: todayData({ today: '2026-10-20' }) });
	const badge = screen
		.getByRole('group', { name: 'Insert goal prefix' })
		.getByRole('button', { name: /Read/ });
	await badge.click();
	const editor = screen.getByRole('textbox', { name: 'Daily intentions' });
	await expect.element(editor).toHaveValue('1) ');
	await expect.element(editor).toHaveFocus();
	await editor.fill('1) First task');
	await badge.click();
	await expect.element(editor).toHaveValue('1) First task\n1) ');
});

test('Hide done toggle preserves completed rows in their exact slots during reorder', async () => {
	const firstPending: Intention = { ...intention, id: 1, orderNumber: 1, text: 'First pending' };
	const doneItem: Intention = {
		...intention,
		id: 2,
		orderNumber: 2,
		status: 'done',
		text: 'Finished'
	};
	const secondPending: Intention = { ...intention, id: 3, orderNumber: 3, text: 'Second pending' };
	api.reorder.mockResolvedValueOnce([secondPending, doneItem, firstPending]);
	const screen = await render(ActionsDisplay, {
		recentIntentions: [],
		today: intention.date.slice(0, 10),
		goals: [goal],
		intentions: [firstPending, doneItem, secondPending]
	});
	await expect.element(screen.getByText('1 / 3 done')).toBeVisible();
	await screen.getByRole('button', { name: 'Hide done', exact: true }).click();
	await expect
		.element(screen.getByRole('button', { name: '1) Finished', exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(screen.getByRole('button', { name: 'Show done (1)', exact: true }))
		.toBeVisible();

	const firstRow = screen.getByRole('listitem', { name: '1) First pending', exact: true });
	await userEvent.type(firstRow, '{Enter}{ArrowDown}');
	await userEvent.keyboard('{Escape}');
	await expect.poll(() => api.reorder.mock.calls.length).toBe(1);
	expect(api.reorder).toHaveBeenCalledWith([
		{ id: 3, orderNumber: 1 },
		{ id: 2, orderNumber: 2 },
		{ id: 1, orderNumber: 3 }
	]);
});

test('Hide done shows All completed banner when every intention is done', async () => {
	const doneItem: Intention = {
		...intention,
		id: 1,
		orderNumber: 1,
		status: 'done',
		text: 'Only task'
	};
	const screen = await render(ActionsDisplay, {
		recentIntentions: [],
		today: intention.date.slice(0, 10),
		goals: [goal],
		intentions: [doneItem],
		hideCompleted: true
	});
	await expect.element(screen.getByText('1 intention completed.')).toBeVisible();
	await screen.getByRole('button', { name: 'Show completed', exact: true }).click();
	await expect
		.element(screen.getByRole('button', { name: '1) Only task', exact: true }))
		.toBeVisible();
});

test('Today hotkey v toggles hide completed only when doneCount > 0', async () => {
	const doneItem: Intention = {
		...intention,
		id: 1,
		orderNumber: 1,
		status: 'done',
		text: 'Finished'
	};
	const pendingItem: Intention = { ...intention, id: 2, orderNumber: 2, text: 'Open task' };
	const screen = await render(TodayPage, {
		data: todayData({ today: '2026-10-20', intentions: [doneItem, pendingItem] })
	});
	await expect
		.element(screen.getByRole('button', { name: '1) Finished', exact: true }))
		.toBeVisible();
	window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true }));
	await expect
		.element(screen.getByRole('button', { name: '1) Finished', exact: true }))
		.not.toBeInTheDocument();
	window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true }));
	await expect
		.element(screen.getByRole('button', { name: '1) Finished', exact: true }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('complementary', { name: 'Today context' }))
		.not.toBeInTheDocument();

	await screen.rerender({
		data: todayData({ today: '2026-10-20', intentions: [pendingItem] })
	});
	window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true }));
	await expect
		.element(screen.getByRole('button', { name: '1) Open task', exact: true }))
		.toBeVisible();
});

test('Outcomes review supports y/n/d verdict shortcuts and Enter to advance', async () => {
	const secondGoal = { ...goal, id: 2, orderNumber: 2, title: 'Write' };
	const screen = await render(Review, {
		today: '2026-10-20',
		intentionsOnLatestDate: [intention, { ...intention, id: 2, goalId: 2, text: 'Write essay' }],
		initialGoals: [goal, secondGoal],
		initialPriorities: [],
		setHasOutstandingOutcome: vi.fn()
	});
	const groups = screen.getByRole('group', { name: 'Is this enough?' });
	const firstYes = groups.nth(0).getByRole('button', { name: 'yes', exact: true });
	firstYes.element().focus();
	await userEvent.keyboard('y');
	await expect.element(firstYes).toHaveAttribute('aria-pressed', 'true');
	const firstNote = groups.nth(0).getByPlaceholder('say more…');
	await expect.element(firstNote).toHaveFocus();
	await userEvent.keyboard('{Enter}');
	await expect
		.element(groups.nth(1).getByRole('button', { name: 'yes', exact: true }))
		.toHaveFocus();
	await userEvent.keyboard('d');
	await expect
		.element(groups.nth(1).getByRole('button', { name: 'day off', exact: true }))
		.toHaveAttribute('aria-pressed', 'true');
	await userEvent.keyboard('{Enter}');
	await expect.element(screen.getByRole('button', { name: 'Save', exact: true })).toHaveFocus();
});

test('PriorityModal preserves in-progress edits across parent rerender while open', async () => {
	const initialPriority = {
		id: 1,
		goalId: 1,
		text: 'Original priority',
		createdAt: intention.date,
		checkInDate: null,
		completedAt: null,
		description: null,
		reflection: null
	};
	const screen = await render(PriorityModal, {
		showModal: true,
		goal,
		priority: initialPriority
	});
	const input = screen.getByLabelText('Top priority');
	await expect.element(input).toHaveValue('Original priority');
	await input.fill('Edited draft');
	await screen.rerender({
		showModal: true,
		goal,
		priority: { ...initialPriority, text: 'Server update' }
	});
	await expect.element(input).toHaveValue('Edited draft');
});

test('TomorrowDraftPanel preserves archived-goal drafts on save', async () => {
	const archivedGoal = { ...goal, id: 2, active: 0, orderNumber: 0, title: 'Archived' };
	const screen = await render(TomorrowDraftPanel, {
		goals: [goal, archivedGoal],
		drafts: [
			savedDraftRow({
				id: 1,
				goalId: 1,
				orderNumber: 1,
				text: 'Active draft',
				subIntentionQualifier: null
			}),
			savedDraftRow({
				id: 2,
				goalId: 2,
				orderNumber: 2,
				text: 'Archived draft',
				subIntentionQualifier: 'a'
			})
		],
		tomorrowWeekday: 'Thursday',
		onHide: vi.fn()
	});
	const editor = screen.getByRole('textbox', { name: 'Draft intentions for tomorrow' });
	await expect.element(editor).toHaveValue('1) Active draft');
	await editor.fill('1) Updated active');
	await screen.getByRole('button', { name: 'Save draft', exact: true }).click();
	await expect.poll(() => api.replaceDrafts).toHaveBeenCalledOnce();
	expect(api.replaceDrafts).toHaveBeenCalledWith({
		items: [
			{ goalId: 1, orderNumber: 1, text: 'Updated active', subIntentionQualifier: null },
			{ goalId: 2, orderNumber: 2, text: 'Archived draft', subIntentionQualifier: 'a' }
		]
	});
	expect(api.invalidate).toHaveBeenCalledWith('app:today');
});

test('ReviewGoalBox allows typing y/n/d inside note input and moves focus to verdict button on Escape', async () => {
	const screen = await render(Review, {
		today: '2026-10-20',
		intentionsOnLatestDate: [intention],
		initialGoals: [goal],
		initialPriorities: [],
		setHasOutstandingOutcome: vi.fn()
	});
	const yesBtn = screen.getByRole('button', { name: 'yes', exact: true });
	yesBtn.element().focus();
	await userEvent.keyboard('y');
	const note = screen.getByPlaceholder('say more…');
	await expect.element(note).toHaveFocus();
	await userEvent.type(note, 'yend');
	await expect.element(note).toHaveValue('yend');
	await expect.element(yesBtn).toHaveAttribute('aria-pressed', 'true');
	await userEvent.keyboard('{Escape}');
	await expect.element(yesBtn).toHaveFocus();
});
