<script lang="ts">
	import { modalDialog } from '#lib/attachments/modal-dialog.js';

	let {
		showModal = $bindable(),
		onconfirm,
		title,
		message,
		action,
		actionButtonClass
	}: {
		showModal: boolean;
		onconfirm: () => Promise<void> | void;
		title: string;
		message: string;
		action: string;
		actionButtonClass: string;
	} = $props();

	const headingId = $props.id();
</script>

<dialog
	{@attach modalDialog(() => showModal, { restoreFocus: true })}
	class="modal"
	closedby="any"
	aria-labelledby={headingId}
	onclose={() => {
		showModal = false;
	}}
>
	<div class="modal-box">
		<h3 id={headingId} class="text-lg font-bold">{title}</h3>
		<p class="py-4">{message}</p>
		<div class="modal-action">
			<button
				class="btn btn-warning"
				onclick={() => {
					showModal = false;
				}}
			>
				Cancel
			</button>
			<button
				class={actionButtonClass}
				onclick={() => {
					if (!showModal) return;
					showModal = false;
					void onconfirm();
				}}
			>
				{action}
			</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1" aria-hidden="true">close</button>
	</form>
</dialog>
