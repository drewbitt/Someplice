<script module lang="ts">
	const formatter = new Intl.DateTimeFormat('en-US', {
		weekday: 'long',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		timeZone: 'UTC'
	});
</script>

<script lang="ts">
	import type { Goal, Intention, OutcomeVerdict, Priority } from '#lib/orpc/types.js';
	import { formatClock } from '#lib/focus.js';
	import type { JourneyFocusSession } from './windows.js';
	import IntentionsListBox from './IntentionsListBox.svelte';
	import OutcomesBox from './OutcomesBox.svelte';

	let {
		goals,
		date,
		intentions,
		allIntentions,
		reviewed,
		verdicts = [],
		priorities = [],
		completedPriorities = [],
		focusSessions = [],
		deferRender = false,
		onDayChanged,
		onPrioritiesChanged
	}: {
		goals: Goal[];
		date: string;
		intentions: Intention[];
		allIntentions?: Intention[];
		reviewed: boolean;
		verdicts?: OutcomeVerdict[];
		priorities?: Priority[];
		completedPriorities?: Priority[];
		focusSessions?: JourneyFocusSession[];
		deferRender?: boolean;
		onDayChanged: () => Promise<void>;
		onPrioritiesChanged: (priorities: Priority[]) => void;
	} = $props();

	let dateISO = $derived(`${date}T00:00:00.000Z`);
	let focusSeconds = $derived(
		focusSessions.reduce((total, session) => total + session.elapsedSeconds, 0)
	);
	let milestones = $derived(
		completedPriorities.flatMap((priority) => {
			const goal = goals.find((goal) => goal.id === priority.goalId);
			return goal ? [{ priority, goal }] : [];
		})
	);
	let showOutcomes = $derived(reviewed && goals.length > 0);
</script>

<div
	id="journey-day-{date}"
	role="listitem"
	aria-label="Journey Day Box"
	class={[
		'grid min-w-0 scroll-mt-20 gap-3 rounded-xl border border-base-300 bg-base-100 py-3',
		{ 'journey-day-deferred': deferRender }
	]}
>
	<h2 tabindex="-1" class="mx-4 text-lg font-semibold tabular-nums focus:outline-none sm:mx-5">
		{formatter.format(new Date(date)).replace(/\//g, '-')}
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
							{session.kind === 'pomodoro' ? 'Pomodoro' : 'Hourglass'}{
								' · '
							}{session.intentionText ?? 'Unassigned'}
						</span>
						<span class="tabular-nums">{formatClock(session.elapsedSeconds)}</span>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
	{#each milestones as milestone (milestone.priority.id)}
		<p class="ml-5 font-semibold goal-text" style:--goal-color={milestone.goal.color}>
			★ {milestone.goal.orderNumber} completed top priority: {milestone.priority.text}
		</p>
	{/each}
	{#if intentions.length || showOutcomes}
		<div
			class="grid {intentions.length && showOutcomes
				? 'md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
				: ''}"
		>
			{#if intentions.length}
				<IntentionsListBox {goals} {intentions} />
			{/if}
			{#if showOutcomes}
				<div class="min-w-0">
					<h3 class="mx-4 mt-2 mb-3 text-lg font-semibold sm:mx-5">Outcomes</h3>
					<OutcomesBox
						{goals}
						{intentions}
						{allIntentions}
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

<style>
	.journey-day-deferred {
		content-visibility: auto;
		contain-intrinsic-size: auto none auto 280px;
	}
</style>
