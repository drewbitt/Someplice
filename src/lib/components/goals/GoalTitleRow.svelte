<script lang="ts">
	import type { Goal } from '#lib/orpc/types.js';
	import GoalColorPalette from './GoalColorPalette.svelte';

	let {
		goalColor = $bindable(),
		goalId,
		allGoals,
		currentlyEditing,
		title = $bindable(),
		isInactiveGoal = false
	}: {
		goalColor: string;
		goalId: number | null;
		allGoals?: Pick<Goal, 'id' | 'color'>[];
		currentlyEditing: boolean;
		title: string;
		isInactiveGoal?: boolean;
	} = $props();
</script>

{#if currentlyEditing && !isInactiveGoal}
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div class="goal-box-title-editable min-w-0 flex-1 basis-48">
			<input
				bind:value={title}
				aria-label="Goal title"
				autocomplete="off"
				maxlength="120"
				class="goal-edit-input min-h-11 w-full rounded-md border px-3 py-2 text-lg"
			/>
		</div>
		<div class="flex items-center">
			<span class="pe-2 text-sm">Color</span>
			<GoalColorPalette bind:goalColor {goalId} goals={allGoals} />
		</div>
	</div>
{:else}
	<div class="goal-box-title w-full">
		<p
			class="text-2xl leading-tight wrap-break-word goal-contrast sm:text-3xl"
			style:--goal-color={goalColor}
			{title}
		>
			{title}
		</p>
	</div>
{/if}
