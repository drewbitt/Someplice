<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { modalDialog } from '#lib/attachments/modal-dialog.js';
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
	import { orpc } from '#lib/orpc/client.js';
	import type { Goal, Intention } from '#lib/orpc/types.js';
	import { goalColorForIntention, goalOrderNumberForId } from '#lib/utils/index.js';

	let {
		goals,
		opened,
		intention,
		closeModal
	}: { goals: Goal[]; opened: boolean; intention: Intention; closeModal: () => void } = $props();

	const headingId = $props.id();
	let modalError = $state('');
	let text = $state('');
	let saving = $state(false);

	let closeAppendModal = () => {
		text = '';
		modalError = '';
		closeModal();
	};
	let appendText = async () => {
		const trimmed = text.trim();
		if (intention.id == null || !trimmed || saving) return;
		saving = true;
		modalError = '';
		try {
			await orpc().intentions.appendText({ id: intention.id, text });
			closeAppendModal();
			await invalidate('app:today');
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Error saving intention';
			modalError = message;
			todayPageErrorStore.setError(message);
		} finally {
			saving = false;
		}
	};

	let modalTitle = $derived(goalOrderNumberForId(intention.goalId, goals) + ') ' + intention.text);
</script>

<dialog
	{@attach modalDialog(() => opened)}
	class="modal"
	closedby="any"
	aria-labelledby={headingId}
	onclose={closeAppendModal}
>
	<div class="modal-box">
		<h3 id={headingId} class="text-center text-lg font-bold">Append to this intention</h3>
		<p
			class="mb-8 text-center text-lg font-bold goal-text"
			style="--goal-color: {goalColorForIntention(intention, goals)}"
		>
			{modalTitle}
		</p>
		{#if modalError}
			<div role="alert" class="mb-4 alert text-sm alert-error">
				<span>{modalError}</span>
			</div>
		{/if}
		<form
			class="flex flex-col items-center"
			onsubmit={(e) => {
				e.preventDefault();
				void appendText();
			}}
		>
			<span class="w-11/12">
				<input
					class="input h-12 w-full text-xl"
					aria-label="Text to append"
					autocomplete="off"
					bind:value={text}
				/>
			</span>
			<span class="append-buttons mt-8 flex gap-2">
				<button type="button" class="btn btn-warning" disabled={saving} onclick={closeAppendModal}>
					Cancel
				</button>
				<button type="submit" class="btn btn-primary" disabled={!text.trim() || saving}>
					Append
				</button>
			</span>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1" aria-hidden="true">close</button>
	</form>
</dialog>
