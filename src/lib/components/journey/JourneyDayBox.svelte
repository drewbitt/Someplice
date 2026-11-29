<script lang="ts">
	import type { Goal, Intention, Outcome, OutcomeVerdict, Priority } from '#lib/trpc/types.js';
	import { formatClock } from '#lib/focus.js';
	import type { JourneyFocusSession } from './windows.js';
	import IntentionsListBox from './IntentionsListBox.svelte';
	import OutcomesBox from './OutcomesBox.svelte';

	let {
		goals,
		date: dateProp,
		intentions,
		outcomes,
		verdicts = [],
		priorities = [],
		completedPriorities = [],
		focusSessions = [],
		onDayChanged,
		onPrioritiesChanged
	}: {
		goals: Goal[];
		date?: string;
		intentions: Intention[];
		outcomes: Outcome[];
		verdicts?: OutcomeVerdict[];
		priorities?: Priority[];
		completedPriorities?: Priority[];
		focusSessions?: JourneyFocusSession[];
		// Called after an in-box write (saveReview, not_today) so the page can
		// re-fetch days that live in client-side extras state.
		onDayChanged?: () => void | Promise<void>;
		onPrioritiesChanged: (priorities: Priority[]) => void;
	} = $props();

	let date = $derived(dateProp ?? intentions[intentions.length - 1]?.date);
	// A reviewed day keeps its outcome even when every intention is deleted;
	// the day box must still render it.
	let outcomeForDay = $derived(outcomes.find((outcome) => outcome.date === date?.slice(0, 10)));
	let dateISO = $derived(date ? `${date.slice(0, 10)}T00:00:00.000Z` : undefined);
	let focusSeconds = $derived(
		focusSessions.reduce((total, session) => total + session.elapsedSeconds, 0)
	);
	let milestones = $derived(
		completedPriorities.flatMap((priority) => {
			const goal = goals.find((goal) => goal.id === priority.goalId);
			return priority.completedAt?.slice(0, 10) === date?.slice(0, 10) && goal
				? [{ priority, goal }]
				: [];
		})
	);
</script>

<div
	role="listitem"
	aria-label="Journey Day Box"
	class="grid min-w-0 gap-3 rounded-xl border border-base-300 bg-base-100 py-3"
>
	<h2 class="mx-4 text-lg font-semibold tabular-nums sm:mx-5">
		{(() => {
			const dateObj = new Date(date);
			const formatter = new Intl.DateTimeFormat('en-US', {
				weekday: 'long',
				year: 'numeric',
				month: '2-digit',
				day: '2-digit',
				timeZone: 'UTC'
			});
			return formatter.format(dateObj).replace(/\//g, '-');
		})()}
	</h2>
	{#if focusSessions.length > 0}
		<details class="mx-4 text-sm text-base-content/80 sm:mx-5">
			<summary class="w-fit py-1 font-medium tabular-nums">
				{formatClock(focusSeconds)} focus time
			</summary>
			<ul class="mt-1 max-w-lg space-y-1.5 pl-4">
				{#each focusSessions as session (session.id)}
					<li class="flex flex-wrap justify-between gap-x-3">
						<span class="min-w-0 wrap-anywhere">
							{session.kind === 'pomodoro' ? 'Pomodoro' : 'Hourglass'} · {session.intentionText ??
								'Unassigned'}
						</span>
						<span class="tabular-nums">{formatClock(session.elapsedSeconds)}</span>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
	{#each milestones as milestone (milestone.priority.id)}
		<p class="ml-5 font-semibold" style="color: {milestone.goal.color}">
			★ {milestone.goal.orderNumber} completed top priority: {milestone.priority.text}
		</p>
	{/each}
	{#if intentions.length || outcomeForDay?.reviewed}
		<div class="grid {intentions.length && outcomeForDay?.reviewed ? 'md:grid-cols-2' : ''}">
			{#if intentions.length}
				<IntentionsListBox {goals} {intentions} />
			{/if}
			{#if outcomeForDay?.reviewed}
				<div class="min-w-0">
					<h3 class="mx-4 mt-2 mb-3 text-lg font-semibold sm:mx-5">Outcomes</h3>
					<OutcomesBox
						{goals}
						{intentions}
						{outcomes}
						{verdicts}
						{priorities}
						date={dateISO}
						{onDayChanged}
						{onPrioritiesChanged}
					/>
				</div>
			{/if}
		</div>
	{/if}
</div>
