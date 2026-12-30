<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Someplice - Error {page.status}</title>
</svelte:head>

<section class="mx-auto my-12 flex max-w-md flex-col gap-4 surface-card text-center">
	<p class="font-mono text-sm font-semibold text-error">Error {page.status}</p>
	<h1 class="text-2xl font-bold">
		{page.status === 404 ? 'Page not found' : 'Something went wrong'}
	</h1>
	<p class="text-sm text-base-content/70">
		{page.error?.message || 'An unexpected error occurred while rendering this page.'}
	</p>
	{#if page.error?.errorId}
		<p class="font-mono text-xs text-base-content/50">Error ID: {page.error.errorId}</p>
	{/if}
	<div class="mt-2 flex flex-wrap justify-center gap-2">
		<button type="button" class="btn btn-primary btn-sm" onclick={() => location.reload()}>
			Try again
		</button>
		<a href="/today" class="btn btn-ghost btn-sm">Go to Today</a>
	</div>
</section>
