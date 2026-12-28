<script lang="ts">
	import JourneyDayBox from '#lib/components/journey/JourneyDayBox.svelte';
	import GoalBadges from '#lib/components/today/GoalBadges.svelte';
	import type { PageServerData } from './$types';
	import { invalidate } from '$app/navigation';
	import { orpc } from '#lib/orpc/client.js';
	import {
		journeyDates,
		mergeWindows,
		omitWindowDays,
		windowDates,
		type JourneyWindow
	} from '#lib/components/journey/windows.js';
	import { journeyPageErrorStore } from '#lib/stores/errors.svelte.js';
	import { untrack } from 'svelte';
	import type { OutcomeVerdict, Priority } from '#lib/orpc/types.js';

	let { data }: { data: PageServerData } = $props();
	let activePriorities = $derived(data.priorities);

	let extraWindow = $state<JourneyWindow>({
		outcomes: [],
		verdicts: [],
		intentionsByDate: {},
		goalsByDate: {},
		completedPriorities: [],
		focusByDate: {}
	});
	let journey = $derived(mergeWindows(data, extraWindow));
	let { outcomes, verdicts, intentionsByDate, goalsByDate, completedPriorities, focusByDate } =
		$derived(journey);

	$effect(() => {
		const serverWindow = data;
		untrack(() => {
			const serverDates = new Set(
				windowDates(extraWindow).filter((date) => date >= serverWindow.oldestLoadedDate)
			);
			extraWindow = omitWindowDays(extraWindow, serverDates);
		});
	});

	// Outcome rows belong to the day set too: a reviewed day whose intentions
	// were later deleted must still render.
	let dates = $derived(journeyDates(journey).sort((a, b) => b.localeCompare(a)));
	const outcomesByDate = $derived(new Map(outcomes.map((outcome) => [outcome.date, outcome])));
	const verdictsByOutcome = $derived.by(() => {
		const grouped = new Map<number, OutcomeVerdict[]>();
		for (const verdict of verdicts) {
			const group = grouped.get(verdict.outcomeId);
			if (group) group.push(verdict);
			else grouped.set(verdict.outcomeId, [verdict]);
		}
		return grouped;
	});
	const milestonesByDate = $derived.by(() => {
		const grouped = new Map<string, Priority[]>();
		for (const priority of completedPriorities) {
			if (!priority.completedAt) continue;
			const date = priority.completedAt.slice(0, 10);
			const group = grouped.get(date);
			if (group) group.push(priority);
			else grouped.set(date, [priority]);
		}
		return grouped;
	});
	let noJourneyDays = $derived(dates.length === 0);

	let olderCursor = $state<string | null>();
	let before = $derived(
		olderCursor === undefined ? (data.hasMore ? data.oldestLoadedDate : null) : olderCursor
	);
	let isLoadingMore = $state(false);

	function mergeWindow(window: JourneyWindow) {
		extraWindow = mergeWindows(extraWindow, window);
	}

	// Pages are anchored on a date cursor rather than a row offset: offsets drift
	// when days are added, and a day's data spans several tables that must be
	// fetched over one shared window instead of paged independently.
	async function loadMore() {
		if (isLoadingMore || !before) return;
		isLoadingMore = true;
		try {
			const page = await orpc().journey.page({ before });
			mergeWindow(page.window);
			olderCursor = page.hasMore ? page.oldestLoadedDate : null;
		} catch (error) {
			journeyPageErrorStore.setError(
				error instanceof Error ? error.message : 'Failed to load more days'
			);
		} finally {
			isLoadingMore = false;
		}
	}

	async function refreshDay(dateKey: string) {
		try {
			if (dateKey >= data.oldestLoadedDate) {
				await invalidate('app:journey');
				return;
			}
			const window = await orpc().journey.day(dateKey);
			window.intentionsByDate[dateKey] ??= [];
			mergeWindow(window);
		} catch (error) {
			journeyPageErrorStore.setError(
				error instanceof Error ? error.message : 'Failed to refresh the day'
			);
		}
	}

	function daysWithoutEntries(date: string, followingDate: string | undefined) {
		return followingDate ? (Date.parse(date) - Date.parse(followingDate)) / 86_400_000 - 1 : 0;
	}
</script>

<svelte:head>
	<title>Someplice - Journey</title>
</svelte:head>

<div class="mx-auto max-w-6xl">
	<header class="grid gap-3 border-b border-base-300 pb-4">
		<h1 class="text-3xl font-bold text-balance">My daily progress</h1>
		<GoalBadges goals={data.goals} />
	</header>

	{#if noJourneyDays}
		<div class="mt-6 grid justify-items-start gap-3">
			<p>Begin your Journey by adding goals and intentions.</p>
			<a href="/today" class="btn btn-primary">Go to Today</a>
		</div>
	{:else}
		<div role="list" aria-label="Journey days" class="grid gap-3 py-4">
			{#each dates as date, i (date)}
				{const gap = $derived(daysWithoutEntries(date, dates[i + 1]))}
				{const outcome = $derived(outcomesByDate.get(date))}
				<JourneyDayBox
					goals={goalsByDate[date] ?? data.goals}
					{date}
					intentions={intentionsByDate[date] ?? []}
					reviewed={outcome?.reviewed === 1}
					verdicts={outcome?.id != null ? verdictsByOutcome.get(outcome.id) : undefined}
					priorities={activePriorities}
					onPrioritiesChanged={(priorities: typeof activePriorities) =>
						(activePriorities = priorities)
					}
					completedPriorities={milestonesByDate.get(date)}
					focusSessions={focusByDate[date] ?? []}
					deferRender={i >= 3}
					onDayChanged={() => refreshDay(date)}
				/>
				{#if gap > 0}
					<div role="listitem" class="py-1 text-center text-sm text-base-content/70 tabular-nums">
						{gap}
						{gap === 1 ? 'day' : 'days'} without entries
					</div>
				{/if}
			{/each}
		</div>
		{#if before}
			<div class="mb-3 flex justify-center">
				<button type="button" class="btn" disabled={isLoadingMore} onclick={loadMore}>
					{isLoadingMore ? 'Loading…' : 'Load older days'}
				</button>
			</div>
		{/if}
	{/if}
</div>
