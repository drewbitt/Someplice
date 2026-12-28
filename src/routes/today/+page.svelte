<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import ActionsTextInput from '#lib/components/today/ActionsTextInput.svelte';
	import ActionsDisplay from '#lib/components/today/ActionsDisplay.svelte';
	import GoalBadges from '#lib/components/today/GoalBadges.svelte';
	import PriorityCards from '#lib/components/today/PriorityCards.svelte';
	import Review from '#lib/components/today/review-outcomes/Review.svelte';
	import TomorrowDraftPanel from '#lib/components/today/TomorrowDraftPanel.svelte';
	import { orpc } from '#lib/orpc/client.js';
	import {
		dateKeyInZone,
		dayOfWeekFromDate,
		goalsForJourneyDay,
		nextDateKey,
		wallClockInZone
	} from '#lib/utils/index.js';
	import { appDayStartHour, appTimeZone } from '#lib/stores/timezone.svelte.js';
	import CircleX from 'virtual:icons/lucide/x-circle';
	import type { PageServerData } from './$types';
	import { todaysIntentions } from '#lib/stores/todaysIntentions.js';
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
	import { formatDraftsAsText, parseIntentionDraft } from '#lib/utils/intentions-parser.js';
	import { onMount } from 'svelte';
	import { appLogger } from '#lib/utils/app-logger.js';
	import { ORPCError } from '@orpc/client';

	let { data }: { data: PageServerData } = $props();
	let weekday = $derived(dayOfWeekFromDate(new Date(data.today)));
	let tomorrowWeekday = $derived(dayOfWeekFromDate(new Date(nextDateKey(data.today))));

	let intentions = $derived(data.intentions);
	let showValidIntentionsNotification = $state(false);
	let showAdditionalIntentionsTextArea = $state(false);
	let showTomorrowDraft = $state(false);
	let hasOutstandingOutcome = $derived(data.hasOutstandingOutcome);
	let saving = $state(false);
	let discardingDraft = $state(false);
	let draft = $state(todaysIntentions.current ?? '');
	let prefilledForDay = $state<string | null>(null);
	let prefilledFromDraft = $state(false);

	let noGoals = $derived(data.goals.length === 0);
	let noIntentions = $derived(data.intentions.length === 0);
	let savedDraftText = $derived(formatDraftsAsText(data.drafts, data.goals));
	let visibleDraftCount = $derived(savedDraftText ? savedDraftText.split('\n').length : 0);

	$effect(() => {
		if (noIntentions) {
			showTomorrowDraft = false;
		}
		if (noIntentions && !noGoals && !hasOutstandingOutcome && prefilledForDay !== data.today) {
			prefilledForDay = data.today;
			if (savedDraftText && !draft.trim()) {
				draft = savedDraftText;
				prefilledFromDraft = true;
			} else {
				prefilledFromDraft = false;
			}
		} else if (!noIntentions && prefilledFromDraft) {
			prefilledFromDraft = false;
		}
	});

	let parsedDraft = $derived.by(() => {
		const date = wallClockInZone(
			appTimeZone.current,
			new Date(),
			appDayStartHour.current
		).toISOString();
		const maxOrder = Math.max(0, ...data.intentions.map(({ orderNumber }) => orderNumber));
		return parseIntentionDraft(draft, data.goals, maxOrder, date);
	});

	onMount(() => {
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

	const handleShowAdditionalIntentionsTextArea = () => {
		showAdditionalIntentionsTextArea = true;
	};

	const handleHideAdditionalIntentionsTextArea = () => {
		showValidIntentionsNotification = false;
		showAdditionalIntentionsTextArea = false;
	};

	const handleToggleTomorrowDraft = () => {
		showTomorrowDraft = !showTomorrowDraft;
	};

	const handleWindowKeydown = (event: KeyboardEvent) => {
		if (noIntentions || noGoals || hasOutstandingOutcome) return;
		if (event.isComposing || event.keyCode === 229) return;
		if (!event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key !== 'I' && event.key !== 'i') return;
		const target = event.target;
		if (target instanceof HTMLElement) {
			const tag = target.tagName;
			if (
				tag === 'INPUT' ||
				tag === 'TEXTAREA' ||
				tag === 'SELECT' ||
				target.isContentEditable ||
				target.closest('dialog[open]')
			) {
				return;
			}
		}
		event.preventDefault();
		showTomorrowDraft = !showTomorrowDraft;
	};
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<svelte:head>
	<title>Someplice - Today's Intentions</title>
</svelte:head>

<h1 class="sr-only">Today</h1>
<div class="flex flex-col gap-4">
	{#if !noGoals && !hasOutstandingOutcome}
		<PriorityCards goals={data.goals} priorities={data.priorities} />
	{/if}
	{#if !(data.intentions.length > 0) && !hasOutstandingOutcome}
		<h2 class="text-xl font-bold">Actions you'll take towards your goals today</h2>
	{/if}
	{#if hasOutstandingOutcome}
		<Review
			today={data.today}
			intentionsOnLatestDate={data.intentionsOnLatestDate}
			initialGoals={data.reviewGoals}
			initialPriorities={data.priorities}
			{setHasOutstandingOutcome}
		/>
	{:else if noGoals && noIntentions}
		<div role="alert" class="alert border-error alert-error">
			<CircleX class="size-6 shrink-0 stroke-current" aria-hidden="true" />
			<span>You have no goals. Please add some goals first.</span>
		</div>
	{:else}
		{#if !noIntentions}
			<ActionsDisplay
				recentIntentions={data.recentIntentions}
				today={data.today}
				bind:intentions
				goals={goalsForJourneyDay(data.goals, data.inactiveGoals, intentions)}
			/>
		{/if}
		{#if noIntentions || showAdditionalIntentionsTextArea}
			<GoalBadges goals={data.goals} />
			{#if !noIntentions}
				<div class="flex items-center">
					<button type="button" class="btn mr-2" onclick={handleHideAdditionalIntentionsTextArea}>
						Hide
					</button>
					<h3 class="text-lg font-bold">What else are you doing towards your goals today?</h3>
				</div>
			{/if}
			{#if noIntentions && savedDraftText}
				<div
					role="status"
					class="flex flex-wrap items-center justify-between gap-2 rounded-field border border-base-300 bg-base-200/40 px-3 py-2 text-sm sm:w-4/5"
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
				today={data.today}
				recentIntentions={data.recentIntentions}
				goals={data.goals}
				bind:intentionsString={draft}
				plannedIntentions={[...data.intentions, ...parsedDraft.rows]}
			/>
			<div class="flex flex-wrap items-center gap-2">
				<button type="button" class="btn" disabled={saving} onclick={handleSaveIntentions}>
					Set {weekday} intentions
				</button>
				{#if !noIntentions && !noGoals}
					<button
						type="button"
						class="btn btn-ghost text-base-content/70 btn-sm"
						aria-expanded={showTomorrowDraft}
						onclick={handleToggleTomorrowDraft}
					>
						Draft for {tomorrowWeekday}
						{#if data.drafts.length > 0}
							<span class="badge badge-ghost badge-sm">{data.drafts.length}</span>
						{/if}
					</button>
				{/if}
			</div>
		{:else}
			<div class="flex flex-wrap items-center gap-2">
				<button type="button" class="btn" onclick={handleShowAdditionalIntentionsTextArea}>
					Add more {weekday} intentions
				</button>
				{#if !noGoals}
					<button
						type="button"
						class="btn btn-ghost text-base-content/70 btn-sm"
						aria-expanded={showTomorrowDraft}
						onclick={handleToggleTomorrowDraft}
					>
						Draft for {tomorrowWeekday}
						{#if data.drafts.length > 0}
							<span class="badge badge-ghost badge-sm">{data.drafts.length}</span>
						{/if}
					</button>
				{/if}
			</div>
		{/if}
		{#if !noIntentions && !noGoals && showTomorrowDraft}
			<TomorrowDraftPanel
				drafts={data.drafts}
				goals={data.goals}
				{tomorrowWeekday}
				onHide={() => (showTomorrowDraft = false)}
			/>
		{/if}
	{/if}
</div>
