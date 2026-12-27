<script lang="ts">
	import FocusView from '#lib/components/today/FocusView.svelte';
	import { getFocusTimer } from '#lib/stores/focus-timer.svelte.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const timer = getFocusTimer();
</script>

<svelte:head>
	<title>Someplice - Focus</title>
</svelte:head>

<h1 class="sr-only">Focus</h1>
<FocusView {timer} plan={data} />
