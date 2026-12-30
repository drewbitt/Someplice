<script lang="ts">
	import type { Goal } from '#lib/orpc/types.js';

	let {
		goals,
		onSelect,
		selectedGoalIds,
		onClearSelection,
		label
	}: {
		goals: Goal[];
		onSelect?: (goal: Goal) => void;
		selectedGoalIds?: ReadonlySet<number>;
		onClearSelection?: () => void;
		label?: string;
	} = $props();

	const hasFilter = $derived(Boolean(selectedGoalIds && selectedGoalIds.size > 0));
</script>

{#snippet badgeInner(goal: Goal)}
	<span class="pr-1 font-mono text-lg leading-none">{goal.orderNumber}</span>
	<span class="truncate">{goal.title}</span>
{/snippet}

<div
	class="flex flex-wrap items-center gap-2"
	role={label ? 'group' : undefined}
	aria-label={label}
>
	{#each goals as goal (goal.id)}
		{const selected = $derived(Boolean(goal.id !== null && selectedGoalIds?.has(goal.id)))}
		{#if onSelect}
			<button
				type="button"
				aria-pressed={selectedGoalIds ? selected : undefined}
				class={[
					'badge min-h-8 max-w-60 border border-base-300 px-3.5 goal-contrast transition',
					hasFilter && !selected ? 'opacity-45 hover:opacity-80' : 'hover:brightness-95',
					selected ? 'ring-2 ring-base-content/50 ring-offset-1 ring-offset-base-100' : ''
				]}
				style="background-color: {goal.color}; --goal-color: {goal.color}"
				title={selectedGoalIds ? goal.title : `Insert ${goal.orderNumber}) for ${goal.title}`}
				onclick={() => onSelect(goal)}
			>
				{@render badgeInner(goal)}
			</button>
		{:else}
			<span
				class="badge max-w-60 border border-base-300 px-3.5 goal-contrast"
				style="background-color: {goal.color}; --goal-color: {goal.color}"
				title={goal.title}
			>
				{@render badgeInner(goal)}
			</span>
		{/if}
	{/each}
	{#if hasFilter && onClearSelection}
		<button type="button" class="btn btn-ghost btn-xs" onclick={onClearSelection}>All goals</button>
	{/if}
</div>
