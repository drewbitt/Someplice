<script lang="ts">
	import type { Goal } from '#lib/orpc/types.js';
	import { modalDialog } from '#lib/attachments/modal-dialog.js';
	import { orpc } from '#lib/orpc/client.js';
	import { lightenHSL } from '#lib/utils/index.js';
	import { colors } from './colors';

	let {
		goalColor = $bindable(),
		goalId,
		goals
	}: {
		goalColor: string;
		goalId?: number | null;
		goals?: Pick<Goal, 'id' | 'color'>[];
	} = $props();
	const headingId = $props.id();

	let opened = $state(false);
	let availableColorsPromise = $state<Promise<string[]> | undefined>(undefined);

	function filterUnusedColors(allGoals: Pick<Goal, 'id' | 'color'>[]) {
		const usedColors = new Set(
			allGoals.filter((goal) => goalId == null || goal.id !== goalId).map((goal) => goal.color)
		);
		return colors.filter((color) => !usedColors.has(color));
	}

	function loadColors() {
		availableColorsPromise = goals
			? Promise.resolve(filterUnusedColors(goals))
			: orpc().goals.list(1).then(filterUnusedColors);
	}
</script>

<dialog
	{@attach modalDialog(() => opened, { restoreFocus: true })}
	class="modal"
	closedby="any"
	aria-labelledby={headingId}
	onclose={() => (opened = false)}
>
	<div class="modal-box">
		<h3 id={headingId} class="mb-3 text-lg font-bold">Choose Goal Color</h3>
		<div class="grid grid-cols-4 gap-2">
			{#await availableColorsPromise}
				<div class="col-span-4 text-center">Loading…</div>
			{:then availColors}
				{#each availColors as color (color)}
					<div class="flex justify-center">
						<button
							type="button"
							aria-label={`Use ${color}`}
							style="background-color: {color}"
							class="size-10 cursor-pointer rounded-full"
							onclick={() => {
								goalColor = color;
								opened = false;
							}}
						></button>
					</div>
				{/each}
			{:catch}
				<div class="col-span-4" role="alert">
					<p>Could not load goal colors.</p>
					<button type="button" class="btn" onclick={loadColors}>Retry</button>
				</div>
			{/await}
		</div>
		<div class="modal-action">
			<button type="button" class="btn btn-ghost btn-sm" onclick={() => (opened = false)}>
				Close
			</button>
		</div>
	</div>
	<button
		type="button"
		tabindex="-1"
		class="modal-backdrop"
		aria-hidden="true"
		aria-label="Close color picker"
		onclick={() => (opened = false)}
	></button>
</dialog>

<button
	type="button"
	aria-label="Choose goal color"
	aria-haspopup="dialog"
	aria-expanded={opened}
	style="background-color: {lightenHSL(goalColor, 0.2)}"
	class="flex h-8 w-14 cursor-pointer items-center justify-center"
	onclick={() => {
		loadColors();
		opened = true;
	}}
>
	<span style="background-color: {goalColor}" class="size-6 border"></span>
</button>
