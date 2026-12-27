<script lang="ts">
	import { lightenHSL } from '#lib/utils/index.js';
	import type { Goal } from '#lib/orpc/types.js';

	let { goal }: { goal: Goal & { startDate?: string | null; endDate?: string | null } } = $props();
</script>

<div
	class="mx-5 flex items-center justify-between px-1 py-1"
	style="background-color: {lightenHSL(goal.color, 0.4)}"
>
	<span>
		Start: {goal.startDate?.slice(0, 10) ?? ''}
	</span>
	<span>
		End: {goal.endDate?.slice(0, 10) ?? ''}
	</span>
</div>
