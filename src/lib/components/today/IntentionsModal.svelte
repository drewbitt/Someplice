<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import type { Goal, Intention } from '#lib/orpc/types.js';
	import { orpc } from '#lib/orpc/client.js';
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
	import { goalColorForIntention, goalOrderNumberForId } from '#lib/utils/index.js';
	import CalendarX from 'virtual:icons/lucide/calendar-x';
	import TextCursorInput from 'virtual:icons/lucide/text-cursor-input';
	import Trash2 from 'virtual:icons/lucide/trash-2';
	import Undo2 from 'virtual:icons/lucide/undo-2';
	import AppendModal from './AppendModal.svelte';

	let {
		goals,
		opened = $bindable(),
		intention
	}: { goals: Goal[]; opened: boolean; intention: Intention } = $props();

	let dialog: HTMLDialogElement;
	// Writable derived: follows the bound `opened` prop, but can be closed
	// locally (e.g. while the append modal is open). A $state copy made at
	// init never saw prop changes, so a reopened modal never showed.
	let intentionsModalOpened = $derived(opened);
	let showAppendModal = $state(false);

	let modalTitle = $derived(goalOrderNumberForId(intention.goalId, goals) + ') ' + intention.text);

	$effect(() => {
		if (dialog) {
			if (intentionsModalOpened) {
				dialog.showModal();
				dialog.style.setProperty('--goal-color', goalColorForIntention(intention, goals));
			} else {
				dialog.close();
			}
		}
	});

	const restoreRowFocus = () =>
		requestAnimationFrame(() => document.getElementById(`intention-text-${intention.id}`)?.focus());

	const closeIntentionsModal = () => {
		if (!showAppendModal) {
			opened = false;
			restoreRowFocus();
		} else {
			intentionsModalOpened = false;
		}
	};

	const closeAppendModal = () => {
		showAppendModal = false;
		opened = false;
		restoreRowFocus();
	};

	const deleteIntention = async () => {
		if (intention.id != null) {
			try {
				await orpc().intentions.delete(intention.id);
				opened = false;
				dialog?.close();
				await refreshAll();
			} catch (error) {
				if (error instanceof Error) {
					todayPageErrorStore.setError(error.message);
				}
			}
		}
	};

	const toggleNotToday = async () => {
		if (intention.id === null) return;
		const status = intention.status === 'not_today' ? 'pending' : 'not_today';
		try {
			await orpc().intentions.setStatus({
				ids: [intention.id],
				status
			});
			opened = false;
			dialog?.close();
			await refreshAll();
		} catch (error) {
			if (error instanceof Error) {
				todayPageErrorStore.setError(error.message);
			}
		}
	};
</script>

<dialog bind:this={dialog} class="modal" onclose={closeIntentionsModal}>
	<div class="modal-box border-t-4 border-t-(--goal-color)">
		<h3 class="text-lg font-bold goal-text">{modalTitle}</h3>
		<div class="py-4">
			<ul class="flex w-56 flex-col gap-1 text-lg">
				<li>
					<button
						class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-base-content/10 focus:text-base-content"
						onclick={() => {
							showAppendModal = true;
							closeIntentionsModal();
						}}
					>
						<TextCursorInput class="size-6 shrink-0" />
						<span>Append Text</span>
					</button>
				</li>
				<li>
					<button
						class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-base-content/10 focus:text-base-content"
						onclick={toggleNotToday}
					>
						{#if intention.status === 'not_today'}
							<Undo2 class="size-6 shrink-0" />
							<span>Mark pending</span>
						{:else}
							<CalendarX class="size-6 shrink-0" />
							<span>Not today</span>
						{/if}
					</button>
				</li>
				<li>
					<button
						class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-base-content/10 focus:text-base-content"
						onclick={deleteIntention}
					>
						<Trash2 class="size-6 shrink-0" />
						<span>Delete</span>
					</button>
				</li>
			</ul>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button>close</button>
	</form>
</dialog>

{#if showAppendModal}
	<AppendModal {goals} {intention} opened={showAppendModal} closeModal={closeAppendModal} />
{/if}
