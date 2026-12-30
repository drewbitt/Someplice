<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { IsMounted } from 'runed';
	import ActionsTextInput from '#lib/components/today/ActionsTextInput.svelte';
	import ActionsDisplay from '#lib/components/today/ActionsDisplay.svelte';
	import GoalBadges from '#lib/components/today/GoalBadges.svelte';
	import NotDonesPanel from '#lib/components/today/NotDonesPanel.svelte';
	import PriorityCards from '#lib/components/today/PriorityCards.svelte';
	import Review from '#lib/components/today/review-outcomes/Review.svelte';
	import TomorrowDraftPanel from '#lib/components/today/TomorrowDraftPanel.svelte';
	import { detectDurationMinutes, formatPomodoros } from '#lib/focus.js';
	import { orpc } from '#lib/orpc/client.js';
	import type { Goal } from '#lib/orpc/types.js';
	import {
		dateKeyInZone,
		dayOfWeekFromDate,
		goalsForJourneyDay,
		nextDateKey,
		wallClockInZone
	} from '#lib/utils/index.js';
	import {
		hasOpenModal,
		isComposingEvent,
		isEditableTarget,
		isPlainKey
	} from '#lib/utils/keyboard.js';
	import { filterNotDoneGroups, groupNotDones } from '#lib/utils/notDones.js';
	import { getOptionalFocusTimer } from '#lib/stores/focus-timer.svelte.js';
	import { notDoneSkips } from '#lib/stores/notDoneSkips.svelte.js';
	import { appDayStartHour, appTimeZone } from '#lib/stores/timezone.svelte.js';
	import CircleX from 'virtual:icons/lucide/x-circle';
	import Maximize2 from 'virtual:icons/lucide/maximize-2';
	import Minimize2 from 'virtual:icons/lucide/minimize-2';
	import Play from 'virtual:icons/lucide/play';
	import type { PageServerData } from './$types';
	import { todaysIntentions } from '#lib/stores/todaysIntentions.js';
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
	import {
		appendDraftLine,
		formatDraftsAsText,
		parseIntentionDraft
	} from '#lib/utils/intentions-parser.js';
	import { onMount, tick, untrack } from 'svelte';
	import { appLogger } from '#lib/utils/app-logger.js';
	import { ORPCError } from '@orpc/client';

	const ZEN_STORAGE_KEY = 'someplice:zenMode';

	let { data }: { data: PageServerData } = $props();
	const focusTimer = getOptionalFocusTimer();
	const mounted = new IsMounted();

	let weekday = $derived(dayOfWeekFromDate(new Date(data.today)));
	let tomorrowWeekday = $derived(dayOfWeekFromDate(new Date(nextDateKey(data.today))));

	let intentions = $derived(data.intentions);
	let showValidIntentionsNotification = $state(false);
	let showAdditionalIntentionsTextArea = $state(false);
	let showTomorrowDraft = $state(false);
	let hideCompleted = $state(false);
	let zenMode = $state(false);
	let addMoreButtonEl = $state<HTMLButtonElement | null>(null);
	let tomorrowDraftButtonEl = $state<HTMLButtonElement | null>(null);
	let editorRef = $state<ReturnType<typeof ActionsTextInput>>();
	let hasOutstandingOutcome = $derived(data.hasOutstandingOutcome);
	let saving = $state(false);
	let discardingDraft = $state(false);
	let draft = $state(todaysIntentions.current ?? '');
	let prefilledForDay = $state<string | null>(null);
	let prefilledFromDraft = $state(false);

	let noGoals = $derived(data.goals.length === 0);
	let noIntentions = $derived(data.intentions.length === 0);
	let isPlanning = $derived(noIntentions || showAdditionalIntentionsTextArea);
	let savedDraftText = $derived(formatDraftsAsText(data.drafts, data.goals));
	let visibleDraftCount = $derived(savedDraftText ? savedDraftText.split('\n').length : 0);

	$effect(() => {
		if (noIntentions) {
			showTomorrowDraft = false;
		}
		if (noIntentions && !noGoals && !hasOutstandingOutcome && prefilledForDay !== data.today) {
			prefilledForDay = data.today;
			if (savedDraftText && !untrack(() => draft).trim()) {
				draft = savedDraftText;
				prefilledFromDraft = true;
			} else {
				prefilledFromDraft = false;
			}
		} else if (!noIntentions && prefilledFromDraft) {
			prefilledFromDraft = false;
		}
	});

	function toggleZenMode() {
		zenMode = !zenMode;
		if (typeof localStorage === 'undefined') return;
		try {
			localStorage.setItem(ZEN_STORAGE_KEY, zenMode ? '1' : '0');
		} catch {
			// Ignore storage quota or private-mode restrictions.
		}
	}

	let parsedDraft = $derived.by(() => {
		const date = wallClockInZone(
			appTimeZone.current,
			new Date(),
			appDayStartHour.current
		).toISOString();
		const maxOrder = Math.max(0, ...data.intentions.map(({ orderNumber }) => orderNumber));
		return parseIntentionDraft(draft, data.goals, maxOrder, date);
	});

	let plannedIntentions = $derived([...data.intentions, ...parsedDraft.rows]);
	const groupedNotDones = $derived(groupNotDones(data.recentIntentions));
	let remainingNotDonesCount = $derived.by(() => {
		if (isPlanning || noIntentions) return 0;
		return filterNotDoneGroups(
			groupedNotDones,
			data.goals,
			data.intentions,
			(item) => mounted.current && notDoneSkips.isSkipped(item, data.today)
		).length;
	});

	let currentPendingIntention = $derived.by(() => {
		const activeGoalIds = new Set(
			data.goals
				.filter((g) => g.active === 1 && g.orderNumber > 0 && g.id !== null)
				.map((g) => g.id!)
		);
		return (
			intentions.find(
				(item) => item.status === 'pending' && item.id !== null && activeGoalIds.has(item.goalId)
			) ?? null
		);
	});
	let detectedMinutes = $derived(
		currentPendingIntention ? detectDurationMinutes(currentPendingIntention.text) : null
	);

	onMount(() => {
		try {
			zenMode = localStorage.getItem(ZEN_STORAGE_KEY) === '1';
		} catch {
			zenMode = false;
		}

		if (todaysIntentions.current && !noGoals && !noIntentions) {
			showAdditionalIntentionsTextArea = true;
		}

		let day = data.today;
		let refreshing = false;
		const checkDay = async (force = false) => {
			const current = dateKeyInZone(appTimeZone.current, new Date(), appDayStartHour.current);
			if (!refreshing && (force || current !== day)) {
				refreshing = true;
				try {
					await refreshAll();
					day = current;
				} catch (error) {
					appLogger.error('Error refreshing Today', error);
				} finally {
					refreshing = false;
				}
			}
		};
		const onVisibilityChange = () => {
			if (document.visibilityState === 'visible') {
				void checkDay(true);
			}
		};
		const timer = window.setInterval(checkDay, 60_000);
		document.addEventListener('visibilitychange', onVisibilityChange);
		void checkDay();
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', onVisibilityChange);
		};
	});

	const setHasOutstandingOutcome = (value: boolean) => {
		hasOutstandingOutcome = value;
	};

	const insertGoalPrefix = (goal: Goal) => {
		draft = appendDraftLine(draft, `${goal.orderNumber}) `);
		editorRef?.focus();
	};

	const appendIntentionLine = (line: string) => {
		draft = appendDraftLine(draft, line);
	};

	const handleSaveIntentions = async () => {
		if (saving) return;
		const { rows, valid } = parsedDraft;
		showValidIntentionsNotification = !valid;
		if (!valid) return;
		// Capture before updateIntentions so adding items to an already-set day never clears tomorrow's draft.
		const shouldClearPromotedDrafts = noIntentions && data.drafts.length > 0 && rows.length > 0;
		saving = true;
		try {
			if (rows.length > 0) {
				await orpc().intentions.updateIntentions({ intentions: rows });
			}
			if (shouldClearPromotedDrafts) {
				try {
					await orpc().drafts.clear();
				} catch (clearError) {
					appLogger.error('Error clearing promoted drafts', clearError);
					todayPageErrorStore.setError('Intentions saved, but failed to clear your draft.');
				}
			}
			todaysIntentions.current = null;
			prefilledFromDraft = false;
			handleHideAdditionalIntentionsTextArea();
			await refreshAll();
			draft = '';
		} catch (error) {
			appLogger.error('Error saving intentions', error);
			if (error instanceof ORPCError && error.code === 'CONFLICT') {
				todayPageErrorStore.setError(error.message);
				await refreshAll();
				showAdditionalIntentionsTextArea = true;
			} else {
				todayPageErrorStore.setError('Error saving intentions');
			}
		} finally {
			saving = false;
		}
	};

	const handleLoadSavedDraft = () => {
		if (!savedDraftText) return;
		draft = savedDraftText;
		prefilledFromDraft = true;
	};

	const handleDiscardDraft = async () => {
		if (discardingDraft) return;
		discardingDraft = true;
		try {
			await orpc().drafts.clear();
			if (prefilledFromDraft) {
				draft = '';
				todaysIntentions.current = null;
				prefilledFromDraft = false;
			}
			await refreshAll();
		} catch (error) {
			appLogger.error('Error discarding draft', error);
			todayPageErrorStore.setError('Error discarding draft');
		} finally {
			discardingDraft = false;
		}
	};

	const handleHideAdditionalIntentionsTextArea = (restoreFocus = false) => {
		showValidIntentionsNotification = false;
		showAdditionalIntentionsTextArea = false;
		if (restoreFocus) {
			void tick().then(() => addMoreButtonEl?.focus());
		}
	};

	const handleWindowKeydown = (event: KeyboardEvent) => {
		if (event.defaultPrevented || event.repeat || noGoals || hasOutstandingOutcome) return;
		if (isComposingEvent(event) || !isPlainKey(event)) return;
		if (isEditableTarget(event.target) || hasOpenModal(event.target)) return;

		if (event.shiftKey && (event.key === 'I' || event.key === 'i')) {
			if (noIntentions) return;
			event.preventDefault();
			showTomorrowDraft = !showTomorrowDraft;
			return;
		}
		if (event.shiftKey) return;
		const key = event.key.toLowerCase();
		if (key === 'v' && !noIntentions) {
			event.preventDefault();
			hideCompleted = !hideCompleted;
			return;
		}
		if (key === 'f') {
			event.preventDefault();
			toggleZenMode();
		}
	};
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<svelte:head>
	<title>Someplice - Today's Intentions</title>
</svelte:head>

<h1 class="sr-only">Today</h1>
{#if hasOutstandingOutcome}
	<Review
		today={data.today}
		intentionsOnLatestDate={data.intentionsOnLatestDate}
		initialGoals={data.reviewGoals}
		initialPriorities={data.priorities}
		{setHasOutstandingOutcome}
	/>
{:else if noGoals && noIntentions}
	<div role="alert" class="mx-auto alert max-w-3xl border-error alert-error">
		<CircleX class="size-6 shrink-0 stroke-current" aria-hidden="true" />
		<span>You have no goals. Please add some goals first.</span>
	</div>
{:else}
	<div
		class={
			zenMode
				? 'mx-auto flex w-full max-w-3xl flex-col gap-5'
				: 'mx-auto grid w-full max-w-4xl grid-cols-1 items-start gap-6 xl:max-w-none xl:grid-cols-[minmax(0,1fr)_21rem]'
		}
	>
		<div class="flex min-w-0 flex-col gap-4">
			{#if !noIntentions}
				<ActionsDisplay
					recentIntentions={data.recentIntentions}
					today={data.today}
					bind:intentions
					bind:hideCompleted
					goals={goalsForJourneyDay(data.goals, data.inactiveGoals, intentions)}
				/>
			{/if}
			{#if isPlanning}
				{#if noIntentions}
					<h2 class="text-xl font-bold">Actions you'll take towards your goals today</h2>
				{:else}
					<div class="flex flex-wrap items-center justify-between gap-2 pt-1">
						<h3 class="text-lg font-bold">What else are you doing towards your goals today?</h3>
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							onclick={() => handleHideAdditionalIntentionsTextArea(true)}
						>
							Hide
						</button>
					</div>
				{/if}
				<GoalBadges goals={data.goals} label="Insert goal prefix" onSelect={insertGoalPrefix} />
				{#if noIntentions && savedDraftText}
					<div
						role="status"
						class="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-base-300 bg-base-200/40 px-3 py-2 text-sm"
					>
						<span class="text-base-content/80">
							{#if prefilledFromDraft}
								Prefilled from your draft for today — review or edit before setting.
							{:else}
								You have a saved draft ({visibleDraftCount}) ready.
							{/if}
						</span>
						<div class="flex items-center gap-1">
							{#if !prefilledFromDraft}
								<button
									type="button"
									class="btn btn-ghost btn-xs"
									disabled={discardingDraft}
									onclick={handleLoadSavedDraft}
								>
									Load draft
								</button>
							{/if}
							<button
								type="button"
								class="btn btn-ghost btn-xs"
								disabled={discardingDraft}
								onclick={handleDiscardDraft}
							>
								Discard draft
							</button>
						</div>
					</div>
				{/if}
				{#if showValidIntentionsNotification}
					<div role="alert" class="alert border-error alert-error">
						<CircleX class="size-6 shrink-0 stroke-current" aria-hidden="true" />
						<span>
							Please check that your intentions are formatted correctly and have valid goal numbers.
						</span>
					</div>
				{/if}
				<ActionsTextInput
					bind:this={editorRef}
					goals={data.goals}
					bind:intentionsString={draft}
					onSubmitShortcut={handleSaveIntentions}
				/>
				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						class="btn btn-primary"
						disabled={saving}
						onclick={handleSaveIntentions}
					>
						Set {weekday} intentions
					</button>
					{#if !noIntentions && !noGoals}
						{@render tomorrowDraftButton()}
					{/if}
					{@render zenToggleButton()}
				</div>
			{:else}
				<div class="flex flex-wrap items-center gap-2 pt-1">
					<button
						bind:this={addMoreButtonEl}
						type="button"
						class="btn"
						onclick={() => (showAdditionalIntentionsTextArea = true)}
					>
						Add more {weekday} intentions
					</button>
					{#if !noGoals}
						{@render tomorrowDraftButton()}
					{/if}
					{#if remainingNotDonesCount > 0}
						<button
							type="button"
							class="btn btn-ghost text-base-content/70 btn-sm"
							onclick={() => (showAdditionalIntentionsTextArea = true)}
						>
							NotDones
							<span class="badge badge-ghost badge-sm">{remainingNotDonesCount}</span>
						</button>
					{/if}
					{@render zenToggleButton()}
				</div>
			{/if}
			{#if !noIntentions && !noGoals && showTomorrowDraft}
				<TomorrowDraftPanel
					drafts={data.drafts}
					goals={data.goals}
					{tomorrowWeekday}
					onHide={() => {
						showTomorrowDraft = false;
						tomorrowDraftButtonEl?.focus();
					}}
				/>
			{/if}
		</div>

		{#if !zenMode || isPlanning}
			<aside
				aria-label="Today context"
				class="flex min-w-0 flex-col gap-4 {zenMode
					? ''
					: 'xl:sticky xl:top-20 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto'}"
			>
				{#if isPlanning}
					{#key data.today}
						<NotDonesPanel
							goals={data.goals}
							today={data.today}
							recentIntentions={data.recentIntentions}
							{plannedIntentions}
							onImport={appendIntentionLine}
						/>
					{/key}
				{/if}

				{#if !zenMode && !noGoals}
					<section
						aria-label="Top priorities panel"
						class="flex flex-col gap-2.5 rounded-xl border border-base-300/70 bg-base-100 p-3.5"
					>
						<h2 class="text-xs font-semibold tracking-wide text-base-content/60 uppercase">
							Top priorities
						</h2>
						<PriorityCards goals={data.goals} priorities={data.priorities} layout="stack" />
					</section>
				{/if}

				{#if !zenMode && !noIntentions}
					<section
						aria-label="Focus summary"
						class="hidden flex-col gap-2.5 rounded-xl border border-base-300/70 bg-base-100 p-3.5 xl:flex"
					>
						<div class="flex items-center justify-between gap-2">
							<h2 class="text-xs font-semibold tracking-wide text-base-content/60 uppercase">
								Now
							</h2>
							<a href="/today?view=focus" class="text-xs font-medium text-primary hover:underline">
								Open Focus view →
							</a>
						</div>
						{#if currentPendingIntention}
							<p class="text-sm font-semibold wrap-anywhere">{currentPendingIntention.text}</p>
							{#if
								detectedMinutes !== null &&
								focusTimer &&
								!focusTimer.active &&
								currentPendingIntention.id !== null
							}
								<button
									type="button"
									class="btn w-fit btn-soft btn-xs"
									disabled={focusTimer.pending}
									onclick={() =>
										void focusTimer.start(
											focusTimer.mode,
											detectedMinutes,
											currentPendingIntention.id
										)
									}
								>
									<Play class="size-3" aria-hidden="true" />
									Start {detectedMinutes}m
								</button>
							{/if}
						{:else}
							<p class="text-sm text-base-content/65">All pending intentions complete.</p>
						{/if}
						{#if focusTimer?.details}
							<p class="border-t border-base-200 pt-2 text-xs text-base-content/65 tabular-nums">
								{#if focusTimer.details.totals.seconds > 0}
									{formatPomodoros(focusTimer.details.totals.pomodoros)} ·
									{Math.floor(focusTimer.details.totals.seconds / 60)} min today
								{:else}
									Ready to focus
								{/if}
							</p>
						{/if}
					</section>

					{#if data.drafts.length > 0 && !showTomorrowDraft}
						<section
							aria-label="Tomorrow draft summary"
							class="hidden flex-col gap-2 rounded-xl border border-base-300/70 bg-base-100 p-3.5 xl:flex"
						>
							<div class="flex items-center justify-between gap-2">
								<h2 class="text-xs font-semibold tracking-wide text-base-content/60 uppercase">
									Draft for {tomorrowWeekday}
								</h2>
								<button
									type="button"
									class="btn btn-ghost btn-xs"
									onclick={() => (showTomorrowDraft = true)}
								>
									Edit
								</button>
							</div>
							<p class="text-xs text-base-content/70 tabular-nums">
								{data.drafts.length}
								{data.drafts.length === 1 ? 'intention' : 'intentions'} queued for tomorrow.
							</p>
						</section>
					{/if}
				{/if}
			</aside>
		{/if}
	</div>
{/if}

{#snippet tomorrowDraftButton()}
	<button
		bind:this={tomorrowDraftButtonEl}
		type="button"
		class="btn btn-ghost text-base-content/70 btn-sm"
		aria-expanded={showTomorrowDraft}
		onclick={() => (showTomorrowDraft = !showTomorrowDraft)}
	>
		Draft for {tomorrowWeekday}
		{#if data.drafts.length > 0}
			<span class="badge badge-ghost badge-sm">{data.drafts.length}</span>
		{/if}
	</button>
{/snippet}

{#snippet zenToggleButton()}
	<button
		type="button"
		class="btn ms-auto hidden btn-ghost text-base-content/70 btn-sm xl:inline-flex"
		aria-pressed={zenMode}
		title="Toggle Zen mode (f)"
		onclick={toggleZenMode}
	>
		{#if zenMode}
			<Minimize2 class="size-3.5" aria-hidden="true" />
			Split view
		{:else}
			<Maximize2 class="size-3.5" aria-hidden="true" />
			Zen
		{/if}
	</button>
{/snippet}
