<script lang="ts">
	import JourneyDayBox from '#lib/components/journey/JourneyDayBox.svelte';
	import JourneyOverviewMatrix from '#lib/components/journey/JourneyOverviewMatrix.svelte';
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
	import { SvelteSet } from 'svelte/reactivity';
	import type { Goal, OutcomeVerdict, Priority } from '#lib/orpc/types.js';

	let { data }: { data: PageServerData } = $props();
	let activePriorities = $derived(data.priorities);
	let selectedGoalIds = new SvelteSet<number>();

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
	const hasGoalFilter = $derived(selectedGoalIds.size > 0);
	const filteredDates = $derived.by(() => {
		if (!hasGoalFilter) return dates;
		return dates.filter((date) => {
			const dayIntentions = intentionsByDate[date] ?? [];
			if (dayIntentions.some((i) => selectedGoalIds.has(i.goalId))) return true;
			const outcome = outcomesByDate.get(date);
			const dayVerdicts = outcome?.id != null ? (verdictsByOutcome.get(outcome.id) ?? []) : [];
			if (dayVerdicts.some((v) => selectedGoalIds.has(v.goalId))) return true;
			const dayFocus = focusByDate[date] ?? [];
			if (dayFocus.some((s) => s.goalId !== null && selectedGoalIds.has(s.goalId))) return true;
			const dayMilestones = milestonesByDate.get(date) ?? [];
			return dayMilestones.some((m) => selectedGoalIds.has(m.goalId));
		});
	});
	const visibleDateSet = $derived(new Set(filteredDates));
	let noJourneyDays = $derived(dates.length === 0);

	function toggleGoal(goal: Goal) {
		if (goal.id === null) return;
		if (selectedGoalIds.has(goal.id)) selectedGoalIds.delete(goal.id);
		else selectedGoalIds.add(goal.id);
	}

	function clearFilter() {
		selectedGoalIds.clear();
	}

	function jumpToDate(date: string) {
		const el = document.getElementById(`journey-day-${date}`);
		if (!el) return;
		// Cards >= 3 use content-visibility: auto, so smooth scrolling overshoots
		// against intrinsic size estimates; jump instantaneously then focus heading.
		el.scrollIntoView({ behavior: 'instant', block: 'start' });
		el.querySelector<HTMLHeadingElement>('h2')?.focus({ preventScroll: true });
	}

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
		{#if data.goals.length > 0 && noJourneyDays}
			<GoalBadges
				goals={data.goals}
				label="Filter Journey by goal"
				{selectedGoalIds}
				onSelect={toggleGoal}
				onClearSelection={clearFilter}
			/>
		{/if}
	</header>

	{#if noJourneyDays}
		<div class="mt-6 grid justify-items-start gap-3">
			<p>Begin your Journey by adding goals and intentions.</p>
			<a href="/today" class="btn btn-primary">Go to Today</a>
		</div>
	{:else}
		{#if data.goals.length > 0}
			<div class="mt-4">
				<JourneyOverviewMatrix
					goals={data.goals}
					{dates}
					visibleDates={visibleDateSet}
					{outcomesByDate}
					{verdictsByOutcome}
					{intentionsByDate}
					{focusByDate}
					{selectedGoalIds}
					onToggleGoal={toggleGoal}
					onJumpToDate={jumpToDate}
				/>
			</div>
		{/if}
		{#if hasGoalFilter}
			<div
				role="status"
				class="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-base-content/75"
			>
				<span class="tabular-nums">
					Showing {filteredDates.length} {filteredDates.length === 1 ? 'day' : 'days'} matching
					selected goals
				</span>
				<button type="button" class="btn btn-ghost btn-xs" onclick={clearFilter}>
					Clear filter
				</button>
			</div>
		{/if}
		{#if filteredDates.length === 0}
			<div class="mt-4 rounded-xl border border-dashed border-base-300 p-6 text-center text-sm">
				<p class="text-base-content/75">No entries in loaded days match the selected goals.</p>
			</div>
		{:else}
			<div role="list" aria-label="Journey days" class="grid gap-3 py-4">
				{#each filteredDates as date, i (date)}
					{const gap = $derived(daysWithoutEntries(date, filteredDates[i + 1]))}
					{const outcome = $derived(outcomesByDate.get(date))}
					{const allDayIntentions = $derived(intentionsByDate[date] ?? [])}
					{const dayGoals = $derived(
						hasGoalFilter
							? (goalsByDate[date] ?? data.goals).filter(
									(g) => g.id !== null && selectedGoalIds.has(g.id)
								)
							: (goalsByDate[date] ?? data.goals)
					)}
					{const dayIntentions = $derived(
						hasGoalFilter
							? allDayIntentions.filter((item) => selectedGoalIds.has(item.goalId))
							: allDayIntentions
					)}
					{const dayVerdicts = $derived(
						outcome?.id != null
							? hasGoalFilter
								? verdictsByOutcome
										.get(outcome.id)
										?.filter((verdict) => selectedGoalIds.has(verdict.goalId))
								: verdictsByOutcome.get(outcome.id)
							: undefined
					)}
					{const dayMilestones = $derived(
						hasGoalFilter
							? milestonesByDate.get(date)?.filter((m) => selectedGoalIds.has(m.goalId))
							: milestonesByDate.get(date)
					)}
					{const dayFocusSessions = $derived(
						hasGoalFilter
							? (focusByDate[date] ?? []).filter(
									(s) => s.goalId !== null && selectedGoalIds.has(s.goalId)
								)
							: (focusByDate[date] ?? [])
					)}
					<JourneyDayBox
						goals={dayGoals}
						{date}
						intentions={dayIntentions}
						allIntentions={allDayIntentions}
						reviewed={outcome?.reviewed === 1}
						verdicts={dayVerdicts}
						priorities={activePriorities}
						onPrioritiesChanged={(priorities: typeof activePriorities) =>
							(activePriorities = priorities)
						}
						completedPriorities={dayMilestones}
						focusSessions={dayFocusSessions}
						deferRender={i >= 3}
						onDayChanged={() => refreshDay(date)}
					/>
					{#if gap > 0 && !hasGoalFilter}
						<div role="listitem" class="py-1 text-center text-sm text-base-content/70 tabular-nums">
							{gap}
							{gap === 1 ? 'day' : 'days'} without entries
						</div>
					{/if}
				{/each}
			</div>
		{/if}
		{#if before}
			<div class="mb-3 flex justify-center">
				<button type="button" class="btn" disabled={isLoadingMore} onclick={loadMore}>
					{isLoadingMore ? 'Loading…' : 'Load older days'}
				</button>
			</div>
		{/if}
	{/if}
</div>
