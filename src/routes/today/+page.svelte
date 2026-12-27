<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import ActionsTextInput from '#lib/components/today/ActionsTextInput.svelte';
	import ActionsDisplay from '#lib/components/today/ActionsDisplay.svelte';
	import GoalBadges from '#lib/components/today/GoalBadges.svelte';
	import PriorityCards from '#lib/components/today/PriorityCards.svelte';
	import Review from '#lib/components/today/review-outcomes/Review.svelte';
	import { orpc } from '#lib/orpc/client.js';
	import {
		dateKeyInZone,
		dayOfWeekFromDate,
		goalsForJourneyDay,
		wallClockInZone
	} from '#lib/utils/index.js';
	import { appDayStartHour, appTimeZone } from '#lib/stores/timezone.svelte.js';
	import CircleX from 'virtual:icons/lucide/x-circle';
	import type { PageServerData } from './$types';
	import { todaysIntentions } from '#lib/stores/todaysIntentions.js';
	import { onMount } from 'svelte';
	import { appLogger } from '#lib/utils/app-logger.js';
	import { ORPCError } from '@orpc/client';

	let { data }: { data: PageServerData } = $props();
	let weekday = $derived(dayOfWeekFromDate(new Date(data.today)));
	type Intentions = (typeof data.intentions)[0];

	let intentions = $derived(data.intentions);
	let showValidIntentionsNotification = $state(false);
	let showAdditionalIntentionsTextArea = $state(false);
	let showDBErrorNotification = $state(false);
	let saveError = $state('Error saving intentions');
	let hasOutstandingOutcome = $derived(data.hasOutstandingOutcome);
	let saving = $state(false);
	let draft = $state(todaysIntentions.current ?? '');

	let parsedDraft = $derived.by(() => {
		const rows: Intentions[] = [];
		let valid = true;
		const date = wallClockInZone(
			appTimeZone.current,
			new Date(),
			appDayStartHour.current
		).toISOString();
		const maxOrder = Math.max(0, ...data.intentions.map(({ orderNumber }) => orderNumber));
		for (const [index, line] of draft.split('\n').entries()) {
			if (!line.trim()) continue;
			const match = /^([1-9])([a-z]{0,3})?\)\s*(\S.*)$/.exec(line);
			const goal = match && data.goals.find(({ orderNumber }) => orderNumber === Number(match[1]));
			if (!match || !goal?.id) {
				valid = false;
				continue;
			}
			rows.push({
				id: null,
				goalId: goal.id,
				orderNumber: index + maxOrder + 1,
				status: 'pending',
				subIntentionQualifier: match[2] || null,
				text: match[3],
				date
			});
		}
		return { rows, valid };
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

	let noGoals = $derived(data.goals.length === 0);
	let noIntentions = $derived(data.intentions.length === 0);
	$effect(() => {
		if (!showDBErrorNotification) return;
		const timer = setTimeout(() => {
			showDBErrorNotification = false;
		}, 5000);
		return () => clearTimeout(timer);
	});

	const setHasOutstandingOutcome = (value: boolean) => {
		hasOutstandingOutcome = value;
	};

	const handleSaveIntentions = async () => {
		if (saving) return;
		const { rows, valid } = parsedDraft;
		showValidIntentionsNotification = !valid;
		if (!valid) return;
		saving = true;
		try {
			if (rows.length > 0) {
				await orpc().intentions.updateIntentions({ intentions: rows });
			}
			todaysIntentions.current = null;
			handleHideAdditionalIntentionsTextArea();
			await refreshAll();
			draft = '';
		} catch (error) {
			appLogger.error('Error saving intentions', error);
			if (error instanceof ORPCError && error.code === 'CONFLICT') {
				saveError = error.message;
				await refreshAll();
				showAdditionalIntentionsTextArea = true;
			} else {
				saveError = 'Error saving intentions';
			}
			showDBErrorNotification = true;
		} finally {
			saving = false;
		}
	};

	const handleShowAdditionalIntentionsTextArea = () => {
		showAdditionalIntentionsTextArea = true;
	};

	const handleHideAdditionalIntentionsTextArea = () => {
		showValidIntentionsNotification = false;
		showAdditionalIntentionsTextArea = false;
	};
</script>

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
		<Review intentionsOnLatestDate={data.intentionsOnLatestDate} {setHasOutstandingOutcome} />
	{:else if noGoals && noIntentions}
		<div role="alert" class="alert border-error alert-error">
			<CircleX class="size-6 shrink-0 stroke-current" />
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
					<button class="btn mr-2" onclick={handleHideAdditionalIntentionsTextArea}>Hide</button>
					<h3 class="text-lg font-bold">What else are you doing towards your goals today?</h3>
				</div>
			{/if}
			{#if showValidIntentionsNotification}
				<div role="alert" class="alert border-error alert-error">
					<CircleX class="size-6 shrink-0 stroke-current" />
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
			<div>
				<button class="btn" disabled={saving} onclick={handleSaveIntentions}>
					Set {weekday} intentions
				</button>
			</div>
		{:else}
			<div>
				<button class="btn" onclick={handleShowAdditionalIntentionsTextArea}>
					Add more {weekday} intentions
				</button>
			</div>
		{/if}
	{/if}

	{#if showDBErrorNotification}
		<div class="fixed right-4 bottom-4 z-50">
			<div role="alert" class="alert alert-error shadow-lg">
				<span>{saveError}</span>
			</div>
		</div>
	{/if}
</div>
