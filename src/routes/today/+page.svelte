<script lang="ts">
	import { invalidate, refreshAll } from '$app/navigation';
	import { IsDocumentVisible, IsMounted } from 'runed';
	import ActionsTextInput from '#lib/components/today/ActionsTextInput.svelte';
	import ActionsDisplay from '#lib/components/today/ActionsDisplay.svelte';
	import GoalBadges from '#lib/components/today/GoalBadges.svelte';
	import NotDonesPanel from '#lib/components/today/NotDonesPanel.svelte';
	import PriorityCards from '#lib/components/today/PriorityCards.svelte';
	import Review from '#lib/components/today/review-outcomes/Review.svelte';
	import TomorrowDraftPanel from '#lib/components/today/TomorrowDraftPanel.svelte';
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
	import { notDoneSkips } from '#lib/stores/notDoneSkips.svelte.js';
	import { appDayStartHour, appTimeZone } from '#lib/stores/timezone.svelte.js';
	import CircleX from 'virtual:icons/lucide/x-circle';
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

	let {
		data
	}: {
		data: PageServerData & { timeZone?: string | null; dayStartHour?: number };
	} = $props();
	const mounted = new IsMounted();
	const documentVisible = new IsDocumentVisible();

	let weekday = $derived(dayOfWeekFromDate(new Date(data.today)));
	let tomorrowWeekday = $derived(dayOfWeekFromDate(new Date(nextDateKey(data.today))));

	let intentions = $derived(data.intentions);
	let showValidIntentionsNotification = $state(false);
	let showAdditionalIntentionsTextArea = $state(false);
	let showTomorrowDraft = $state(false);
	let hideCompleted = $state(false);
	let addMoreButtonEl = $state<HTMLButtonElement | null>(null);
	let tomorrowDraftButtonEl = $state<HTMLButtonElement | null>(null);
	let editorRef = $state<ReturnType<typeof ActionsTextInput>>();
	let hasOutstandingOutcome = $derived(data.hasOutstandingOutcome);
	let saving = $state(false);
	let discardingDraft = $state(false);
	let draft = $state('');
	let prefilledForDay = $state<string | null>(null);
	let prefilledFromDraft = $state(false);

	let noGoals = $derived(data.goals.length === 0);
	let noIntentions = $derived(intentions.length === 0);
	let doneCount = $derived(intentions.filter((item) => item.status === 'done').length);
	let isPlanning = $derived(noIntentions || showAdditionalIntentionsTextArea);
	let savedDraftText = $derived(formatDraftsAsText(data.drafts, data.goals));
	let visibleDraftCount = $derived(savedDraftText ? savedDraftText.split('\n').length : 0);
	let dayGoals = $derived(goalsForJourneyDay(data.goals, data.inactiveGoals, intentions));

	$effect(() => {
		if (doneCount === 0 && hideCompleted) hideCompleted = false;
	});

	$effect(() => {
		if (noIntentions) {
			showTomorrowDraft = false;
		}
		if (
			mounted.current &&
			noIntentions &&
			!noGoals &&
			!hasOutstandingOutcome &&
			prefilledForDay !== data.today
		) {
			prefilledForDay = data.today;
			const hasLocalDraft = Boolean(untrack(() => todaysIntentions.current)?.trim());
			if (savedDraftText && !hasLocalDraft && !untrack(() => draft).trim()) {
				draft = savedDraftText;
				prefilledFromDraft = true;
			} else {
				prefilledFromDraft = false;
			}
		} else if (!noIntentions && prefilledFromDraft) {
			prefilledFromDraft = false;
		}
	});

	const effectiveTimeZone = $derived(data.timeZone || appTimeZone.current);
	const effectiveDayStartHour = $derived(data.dayStartHour ?? appDayStartHour.current);

	let parsedDraft = $derived.by(() => {
		const date = wallClockInZone(
			effectiveTimeZone,
			new Date(),
			effectiveDayStartHour
		).toISOString();
		const maxOrder = Math.max(0, ...intentions.map(({ orderNumber }) => orderNumber));
		return parseIntentionDraft(draft, data.goals, maxOrder, date);
	});

	let plannedIntentions = $derived([...intentions, ...parsedDraft.rows]);
	const groupedNotDones = $derived(groupNotDones(data.recentIntentions));
	let remainingNotDonesCount = $derived.by(() => {
		if (isPlanning || noIntentions) return 0;
		return filterNotDoneGroups(
			groupedNotDones,
			data.goals,
			intentions,
			(item) => mounted.current && notDoneSkips.isSkipped(item, data.today)
		).length;
	});

	let lastCheckedDay = $state('');
	let refreshingDay = false;
	const checkDay = async (force = false) => {
		const current = dateKeyInZone(effectiveTimeZone, new Date(), effectiveDayStartHour);
		if (!refreshingDay && (force || current !== (lastCheckedDay || data.today))) {
			refreshingDay = true;
			try {
				await refreshAll();
				lastCheckedDay = current;
			} catch (error) {
				appLogger.error('Error refreshing Today', error);
			} finally {
				refreshingDay = false;
			}
		}
	};

	let seenHidden = false;
	$effect(() => {
		if (!mounted.current) return;
		if (!documentVisible.current) {
			seenHidden = true;
		} else if (seenHidden) {
			seenHidden = false;
			void checkDay(true);
		}
	});

	onMount(() => {
		lastCheckedDay = data.today;
		const storedDraft = todaysIntentions.current;
		if (storedDraft) {
			draft = storedDraft;
			if (!noGoals && !noIntentions) {
				showAdditionalIntentionsTextArea = true;
			}
		}
		void checkDay(false);
		const dayTimer = setInterval(() => void checkDay(), 60_000);
		return () => clearInterval(dayTimer);
	});

	const setUserDraft = (value: string) => {
		draft = value;
		todaysIntentions.current = value || null;
	};

	const setHasOutstandingOutcome = (value: boolean) => {
		hasOutstandingOutcome = value;
	};

	const insertGoalPrefix = (goal: Goal) => {
		setUserDraft(appendDraftLine(draft, `${goal.orderNumber}) `));
		editorRef?.focusToEnd();
	};

	const appendIntentionLine = (line: string) => {
		setUserDraft(appendDraftLine(draft, line));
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
			await invalidate('app:today');
			draft = '';
		} catch (error) {
			appLogger.error('Error saving intentions', error);
			if (error instanceof ORPCError && error.code === 'CONFLICT') {
				todayPageErrorStore.setError(error.message);
				await invalidate('app:today');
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
			await invalidate('app:today');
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
		if (event.key.toLowerCase() === 'v' && !noIntentions && doneCount > 0) {
			event.preventDefault();
			hideCompleted = !hideCompleted;
		}
	};
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<svelte:head>
	<title>Someplice - Today's Intentions</title>
</svelte:head>

{#if hasOutstandingOutcome}
	<Review
		today={data.today}
		intentionsOnLatestDate={data.intentionsOnLatestDate}
		initialGoals={data.reviewGoals}
		initialPriorities={data.priorities}
		{setHasOutstandingOutcome}
	/>
{:else if noGoals && noIntentions}
	<h1 class="sr-only">Today</h1>
	<div role="alert" class="mx-auto alert max-w-3xl border-error alert-error">
		<CircleX class="size-6 shrink-0 stroke-current" aria-hidden="true" />
		<span>You have no goals. Please add some goals first.</span>
	</div>
{:else}
	<h1 class="sr-only">Today</h1>
	<div class="flex w-full min-w-0 flex-col gap-5">
		{#if !noGoals}
			<PriorityCards goals={data.goals} priorities={data.priorities} layout="row" />
		{/if}
		{#if !noIntentions}
			<ActionsDisplay
				recentIntentions={data.recentIntentions}
				today={data.today}
				bind:intentions
				bind:hideCompleted
				goals={dayGoals}
			/>
		{/if}
		{#if isPlanning}
			<div class="flex min-w-0 flex-col gap-3">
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
					bind:intentionsString={() => draft, setUserDraft}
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
				</div>
				{#key data.today}
					<NotDonesPanel
						goals={data.goals}
						today={data.today}
						recentIntentions={data.recentIntentions}
						{plannedIntentions}
						onImport={appendIntentionLine}
					/>
				{/key}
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
