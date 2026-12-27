<script lang="ts">
	import type { Goal } from '#lib/orpc/types.js';

	let { goal }: { goal: Goal & { startDate?: string | null; endDate?: string | null } } = $props();
</script>

<div
	class="mx-2 flex items-center justify-between rounded-md goal-surface px-2 py-1 text-sm goal-tint-text sm:mx-5"
	style="--goal-color: {goal.color}"
>
	<span>
		Start: {goal.startDate?.slice(0, 10) ?? ''}
	</span>
	<span>
		End: {goal.endDate?.slice(0, 10) ?? ''}
	</span>
</div>
