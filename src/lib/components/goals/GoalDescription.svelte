<script lang="ts">
	import Archive from 'virtual:icons/lucide/archive';
	import ArchiveRestore from 'virtual:icons/lucide/archive-restore';
	import Trash from 'virtual:icons/lucide/trash-2';
	import { readableTextColor } from '#lib/utils/index.js';

	let {
		currentlyEditing,
		description = $bindable(),
		goalColor,
		handleDeleteGoal,
		handleArchiveGoal,
		handleRestoreGoal,
		isInactiveGoal = false
	}: {
		currentlyEditing: boolean;
		description: string | null;
		goalColor: string;
		handleDeleteGoal: () => Promise<void>;
		handleArchiveGoal: () => Promise<void>;
		handleRestoreGoal: () => Promise<void>;
		isInactiveGoal?: boolean;
	} = $props();

	const descriptionColor = $derived(
		`color-mix(in srgb, ${readableTextColor(goalColor)} 80%, transparent)`
	);
</script>

{#if currentlyEditing && !isInactiveGoal}
	<div class="goal-box-description-editable w-full">
		<div class="flex flex-wrap items-center gap-2">
			<textarea
				aria-label="Goal description"
				maxlength="500"
				class="goal-edit-input min-w-0 flex-1 basis-40 rounded-md border px-3 py-2"
				placeholder="Describe your goal"
				bind:value={description}></textarea>
			<div class="ms-auto flex shrink-0 gap-2">
				<button
					id="goal-box-archive-button"
					aria-label="Archive goal"
					aria-haspopup="dialog"
					class="rounded-lg bg-blue-600 p-1.5 btn-sm"
					onclick={handleArchiveGoal}
				>
					<Archive class="text-white" />
				</button>
				<button
					id="goal-box-delete-button"
					aria-label="Delete goal"
					aria-haspopup="dialog"
					class="rounded-lg bg-red-600 p-1.5 btn-sm"
					onclick={handleDeleteGoal}
				>
					<Trash class="text-white" />
				</button>
			</div>
		</div>
	</div>
{:else if currentlyEditing && isInactiveGoal}
	<div class="goal-box-description w-full">
		<div class="flex items-center justify-between">
			<p class="min-w-0 break-words" style="color: {descriptionColor}" title={description ?? ''}>
				{description ?? ''}
			</p>
			<div class="flex">
				<button
					id="goal-box-archive-button"
					aria-label="Restore goal"
					aria-haspopup="dialog"
					class="mr-2 rounded-lg bg-blue-600 p-1.5 btn-sm"
					onclick={handleRestoreGoal}
				>
					<ArchiveRestore class="text-white" />
				</button>
				<button
					id="goal-box-delete-button"
					aria-label="Delete goal"
					aria-haspopup="dialog"
					class="mr-3.5 rounded-lg bg-red-600 p-1.5 btn-sm"
					onclick={handleDeleteGoal}
				>
					<Trash class="text-white" />
				</button>
			</div>
		</div>
	</div>
{:else}
	<div class="goal-box-description w-full">
		<p class="leading-relaxed break-words whitespace-pre-wrap" style="color: {descriptionColor}">
			{description ?? ''}
		</p>
	</div>
{/if}
