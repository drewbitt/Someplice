<script lang="ts">
	import { invalidate } from '$app/navigation';
	import type { Goal, Priority } from '#lib/orpc/types.js';
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
	import PriorityModal from '../shared/PriorityModal.svelte';

	let {
		goals,
		priorities,
		layout = 'row'
	}: {
		goals: Goal[];
		priorities: Priority[];
		layout?: 'row' | 'stack';
	} = $props();

	let showModal = $state(false);
	let selectedGoal = $state<Goal | null>(null);
	let selectedPriority = $state<Priority | null>(null);

	const priorityForGoal = (goalId: number | null) =>
		priorities.find((priority) => priority.goalId === goalId) ?? null;

	const populatedGoals = $derived(
		goals.flatMap((goal) => {
			const priority = priorityForGoal(goal.id);
			return priority ? [{ goal, priority }] : [];
		})
	);
	const emptyGoals = $derived(goals.filter((goal) => !priorityForGoal(goal.id)));

	const openModal = (goal: Goal) => {
		selectedGoal = goal;
		selectedPriority = priorityForGoal(goal.id);
		showModal = true;
	};
</script>

<div
	class={layout === 'stack' ? 'flex flex-col gap-2' : 'flex flex-wrap items-center gap-2'}
	role="group"
	aria-label="Top priorities"
>
	{#if populatedGoals.length > 0}
		<div class={layout === 'stack' ? 'flex flex-col gap-1.5' : 'contents'}>
			{#each populatedGoals as { goal, priority } (goal.id)}
				<button
					type="button"
					class="priority-card flex items-baseline gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-sm font-semibold goal-surface goal-tint-text transition hover:brightness-95 dark:hover:brightness-110 {layout ===
					'stack'
						? 'w-full'
						: 'max-w-full'}"
					style="--goal-color: {goal.color}; border-color: color-mix(in oklab, var(--goal-color) 40%, transparent)"
					onclick={() => openModal(goal)}
				>
					<span class="shrink-0 font-mono text-base leading-none">{goal.orderNumber}</span>
					<span class="shrink-0" aria-hidden="true">:</span>
					<span class={layout === 'stack' ? 'min-w-0 flex-1 wrap-anywhere' : 'max-w-60 truncate'}>
						{priority.text}
						{#if layout === 'stack' && priority.checkInDate}
							<span class="ml-1 text-xs font-normal whitespace-nowrap opacity-75">
								by {priority.checkInDate}
							</span>
						{/if}
					</span>
				</button>
			{/each}
		</div>
	{/if}
	{#if emptyGoals.length > 0}
		<div class="flex flex-wrap items-center gap-1.5">
			{#each emptyGoals as goal (goal.id)}
				<button
					type="button"
					class="priority-card inline-flex min-h-8 items-center gap-1 rounded-lg border border-dashed border-base-300 px-2.5 py-1 text-xs font-medium text-base-content/65 transition hover:border-base-content/40 hover:text-base-content"
					style="--goal-color: {goal.color}"
					aria-label="Set top priority for goal {goal.orderNumber}"
					onclick={() => openModal(goal)}
				>
					<span class="font-mono">{goal.orderNumber}</span>
					<span>: +</span>
				</button>
			{/each}
		</div>
	{/if}
</div>

{#if selectedGoal}
	<PriorityModal
		bind:showModal
		goal={selectedGoal}
		priority={selectedPriority}
		onSaved={() => invalidate('app:today')}
		onError={(message) => todayPageErrorStore.setError(message)}
	/>
{/if}
