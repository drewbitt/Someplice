<script lang="ts">
	import { untrack } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { modalDialog } from '#lib/attachments/modal-dialog.js';
	import { orpc } from '#lib/orpc/client.js';
	import type { Goal, Priority } from '#lib/orpc/types.js';
	import { appLogger } from '#lib/utils/app-logger.js';

	let {
		showModal = $bindable(),
		goal,
		priority = null,
		onError,
		onSaved
	}: {
		showModal: boolean;
		goal: Pick<Goal, 'id' | 'orderNumber' | 'title' | 'color'>;
		/** When set, the modal edits this priority instead of creating a new one. */
		priority?: Priority | null;
		onError?: (message: string) => void;
		onSaved?: () => void | Promise<void>;
	} = $props();

	let text = $state('');
	let checkInDate = $state('');
	let description = $state('');
	let reflection = $state('');
	let modalError = $state('');
	let saving = $state(false);
	let wasOpen = false;

	$effect(() => {
		const isOpen = showModal;
		if (isOpen && !wasOpen) {
			untrack(() => {
				text = priority?.text ?? '';
				checkInDate = priority?.checkInDate ?? '';
				description = priority?.description ?? '';
				reflection = '';
				modalError = '';
			});
		}
		wasOpen = isOpen;
	});

	const submit = async (request: () => Promise<unknown>) => {
		if (saving) return;
		saving = true;
		modalError = '';
		try {
			await request();
			showModal = false;
			await (onSaved ?? refreshAll)();
		} catch (error) {
			appLogger.error('Error saving priority', error);
			modalError = error instanceof Error ? error.message : 'Could not update priority.';
			if (error instanceof Error) onError?.(modalError);
		} finally {
			saving = false;
		}
	};

	const handleSave = async () => {
		const goalId = goal.id;
		if (!goalId || !text.trim()) return;
		await submit(() =>
			orpc().priorities.upsert({
				goalId,
				text: text.trim(),
				description: description || null,
				checkInDate: checkInDate || null
			})
		);
	};

	const handleClear = async () => {
		const goalId = goal.id;
		if (goalId) await submit(() => orpc().priorities.clear({ goalId }));
	};

	const handleComplete = async () => {
		const id = priority?.id;
		if (id) await submit(() => orpc().priorities.complete({ id, reflection: reflection || null }));
	};
	const headingId = $props.id();
</script>

<dialog
	{@attach modalDialog(() => showModal, { restoreFocus: true })}
	class="modal"
	closedby="any"
	aria-labelledby={headingId}
	onclose={() => (showModal = false)}
>
	<div class="modal-box">
		<h3 id={headingId} class="text-lg font-bold">
			{goal.orderNumber} · {goal.title} — Top priority
		</h3>
		{#if modalError}
			<div role="alert" class="mt-3 alert text-sm alert-error">
				<span>{modalError}</span>
			</div>
		{/if}
		<form
			class="flex flex-col gap-3 py-4"
			onsubmit={(event) => {
				event.preventDefault();
				handleSave();
			}}
		>
			<input
				class="input w-full"
				placeholder="Top priority"
				aria-label="Top priority"
				bind:value={text}
			/>
			<label class="flex items-center gap-2">
				<span class="whitespace-nowrap">by</span>
				<input
					type="date"
					class="input w-full"
					aria-label="Check-in date"
					bind:value={checkInDate}
				/>
			</label>
			<textarea
				class="textarea field-sizing-content max-h-48 min-h-20 w-full"
				placeholder="Description: what's the highest priority thing for the next week or month for this goal?"
				aria-label="Priority description"
				bind:value={description}
			></textarea>
			{#if priority?.id}
				<textarea
					class="textarea field-sizing-content max-h-48 min-h-20 w-full"
					placeholder="Reflection (optional)"
					aria-label="Priority reflection"
					bind:value={reflection}
				></textarea>
			{/if}
		</form>
		<div class="modal-action">
			{#if priority?.id}
				<button
					type="button"
					class="btn mr-auto btn-ghost text-error"
					disabled={saving}
					onclick={handleClear}
				>
					Clear
				</button>
				<button type="button" class="btn btn-soft" disabled={saving} onclick={handleComplete}>
					Complete
				</button>
			{/if}
			<button type="button" class="btn btn-ghost" onclick={() => (showModal = false)}>
				Cancel
			</button>
			<button
				type="button"
				class="btn btn-primary"
				disabled={saving || !text.trim()}
				onclick={handleSave}
			>
				Save
			</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1" aria-hidden="true">close</button>
	</form>
</dialog>
