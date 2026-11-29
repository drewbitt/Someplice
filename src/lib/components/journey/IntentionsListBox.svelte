<script lang="ts">
	import type { Goal, Intention } from '#lib/trpc/types.js';
	import { goalColorForIntention, goalOrderNumberForId } from '#lib/utils/index.js';

	let { goals, intentions }: { goals: Goal[]; intentions: Intention[] } = $props();

	let numIntentions = $derived(intentions.length);
</script>

<div class="mx-4 my-2 min-w-0 sm:mx-5" role="group" aria-label="List of Intentions for the day">
	<h3 class="mb-3 text-lg font-semibold">
		{numIntentions}
		{numIntentions === 1 ? 'intention' : 'intentions'}
	</h3>
	<div>
		{#each intentions as intention (intention.id)}
			<div class="flex">
				<span
					style="--goal-color: {goalColorForIntention(intention, goals)}"
					class="me-1 wrap-anywhere goal-text {intention.status === 'not_today'
						? 'italic opacity-60'
						: ''}"
				>
					{intention.status === 'not_today' ? '-' : ''}{goalOrderNumberForId(
						intention.goalId,
						goals
					)}{intention.subIntentionQualifier ?? ''}) {intention.text}
				</span>
			</div>
		{/each}
	</div>
</div>
