<script lang="ts">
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

	$effect(() => {
		if (showModal) {
			text = priority?.text ?? '';
			checkInDate = priority?.checkInDate ?? '';
			description = priority?.description ?? '';
			reflection = '';
			modalError = '';
		}
	});

	const reportError = (error: unknown) => {
		appLogger.error('Error saving priority', error);
		const message = error instanceof Error ? error.message : 'Could not update priority.';
		modalError = message;
		if (error instanceof Error) {
			onError?.(message);
		}
	};

	const handleSave = async () => {
		if (!text.trim()) return;
		modalError = '';
		try {
			if (goal.id) {
				await orpc().priorities.upsert({
					goalId: goal.id,
					text: text.trim(),
					description: description || null,
					checkInDate: checkInDate || null
				});
			}
			showModal = false;
			if (onSaved) await onSaved();
			else await refreshAll();
		} catch (error) {
			reportError(error);
		}
	};

	const handleClear = async () => {
		if (!goal.id) return;
		modalError = '';
		try {
			await orpc().priorities.clear({ goalId: goal.id });
			showModal = false;
			if (onSaved) await onSaved();
			else await refreshAll();
		} catch (error) {
			reportError(error);
		}
	};

	const handleComplete = async () => {
		if (!priority?.id) return;
		modalError = '';
		try {
			await orpc().priorities.complete({
				id: priority.id,
				reflection: reflection || null
			});
			showModal = false;
			if (onSaved) await onSaved();
			else await refreshAll();
		} catch (error) {
			reportError(error);
		}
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
				class="textarea w-full"
				placeholder="Description: what's the highest priority thing for the next week or month for this goal?"
				aria-label="Priority description"
				bind:value={description}
			></textarea>
			{#if priority?.id}
				<textarea
					class="textarea w-full"
					placeholder="Reflection (optional)"
					aria-label="Priority reflection"
					bind:value={reflection}
				></textarea>
			{/if}
		</form>
		<div class="modal-action">
			{#if priority?.id}
				<button class="btn mr-auto btn-ghost text-error" onclick={handleClear}>Clear</button>
				<button class="btn btn-soft" onclick={handleComplete}>Complete</button>
			{/if}
			<button class="btn btn-ghost" onclick={() => (showModal = false)}>Cancel</button>
			<button class="btn btn-primary" disabled={!text.trim()} onclick={handleSave}>Save</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1" aria-hidden="true">close</button>
	</form>
</dialog>
