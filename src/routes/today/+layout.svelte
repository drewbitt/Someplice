<script lang="ts">
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
	import X from 'virtual:icons/lucide/x';

	let { children } = $props();
</script>

{#if todayPageErrorStore.current}
	<div class="toast toast-center">
		<div role="alert" class="alert flex gap-2 alert-error">
			<button
				class="btn btn-circle btn-sm"
				aria-label="Dismiss notification"
				onclick={() => todayPageErrorStore.setError(null)}
			>
				<X />
			</button>
			<p>{todayPageErrorStore.current}</p>
		</div>
	</div>
{/if}

{@render children()}
