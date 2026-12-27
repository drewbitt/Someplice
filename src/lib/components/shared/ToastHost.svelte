<script lang="ts">
	import { page } from '$app/state';
	import {
		goalPageErrorStore,
		journeyPageErrorStore,
		todayPageErrorStore
	} from '#lib/stores/errors.svelte.js';
	import X from 'virtual:icons/lucide/x';

	const activeStore = $derived.by(() => {
		const routeId = page.route.id ?? '';
		if (routeId.startsWith('/today')) return todayPageErrorStore;
		if (routeId.startsWith('/goals')) return goalPageErrorStore;
		if (routeId.startsWith('/journey')) return journeyPageErrorStore;
		return null;
	});
</script>

{#if activeStore?.current}
	<div class="fixed bottom-4 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2">
		<div role="alert" class="alert flex gap-2 alert-error shadow-lg">
			<button
				type="button"
				class="btn btn-circle btn-sm"
				aria-label="Dismiss notification"
				onclick={() => activeStore.setError(null)}
			>
				<X aria-hidden="true" />
			</button>
			<p>{activeStore.current}</p>
		</div>
	</div>
{/if}
