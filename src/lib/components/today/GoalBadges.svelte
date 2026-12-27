<script lang="ts">
	import type { Goal } from '#lib/orpc/types.js';

	let { goals }: { goals: Goal[] } = $props();
</script>

<div class="flex flex-wrap items-center gap-2">
	{#each goals as goal (goal.id)}
		<span
			class="badge max-w-60 border border-base-300 px-4 goal-contrast"
			style="background-color: {goal.color}; --goal-color: {goal.color}"
			title={goal.title}
		>
			<span class="pr-1 font-mono text-xl">
				{goal.orderNumber}
			</span>
			<span class="truncate">{goal.title}</span>
		</span>
	{/each}
</div>
