<script lang="ts">
	import Archive from 'virtual:icons/lucide/archive';
	import ArchiveRestore from 'virtual:icons/lucide/archive-restore';
	import Trash from 'virtual:icons/lucide/trash-2';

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
</script>

{#if currentlyEditing && !isInactiveGoal}
	<div class="goal-box-description-editable w-full">
		<div class="flex flex-wrap items-center gap-2">
			<textarea
				aria-label="Goal description"
				maxlength="500"
				rows={2}
				class="goal-edit-input field-sizing-content max-h-48 min-h-16 min-w-0 flex-1 basis-full rounded-md border px-3 py-2 sm:basis-40"
				placeholder="Describe your goal"
				bind:value={description}
			></textarea>
			<div class="ms-auto flex shrink-0 gap-2">
				<button
					type="button"
					aria-label="Archive goal"
					aria-haspopup="dialog"
					class="btn btn-square btn-primary btn-sm"
					onclick={handleArchiveGoal}
				>
					<Archive class="size-4" aria-hidden="true" />
				</button>
				<button
					type="button"
					aria-label="Delete goal"
					aria-haspopup="dialog"
					class="btn btn-square btn-error btn-sm"
					onclick={handleDeleteGoal}
				>
					<Trash class="size-4" aria-hidden="true" />
				</button>
			</div>
		</div>
	</div>
{:else if currentlyEditing && isInactiveGoal}
	<div class="goal-box-description w-full">
		<div class="flex items-center justify-between gap-3">
			<p
				class="min-w-0 wrap-break-word goal-contrast-muted"
				style:--goal-color={goalColor}
				title={description ?? ''}
			>
				{description ?? ''}
			</p>
			<div class="flex shrink-0 gap-2">
				<button
					type="button"
					aria-label="Restore goal"
					aria-haspopup="dialog"
					class="btn btn-square btn-primary btn-sm"
					onclick={handleRestoreGoal}
				>
					<ArchiveRestore class="size-4" aria-hidden="true" />
				</button>
				<button
					type="button"
					aria-label="Delete goal"
					aria-haspopup="dialog"
					class="btn btn-square btn-error btn-sm"
					onclick={handleDeleteGoal}
				>
					<Trash class="size-4" aria-hidden="true" />
				</button>
			</div>
		</div>
	</div>
{:else}
	<div class="goal-box-description w-full">
		<p
			class="leading-relaxed wrap-break-word whitespace-pre-wrap goal-contrast-muted"
			style:--goal-color={goalColor}
		>
			{description ?? ''}
		</p>
	</div>
{/if}
