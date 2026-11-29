<script lang="ts">
	import { getContext } from 'svelte';
	import FocusView from '#lib/components/today/FocusView.svelte';
	import { focusTimerContext, type FocusTimerState } from '#lib/stores/focus-timer.svelte.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const timer = getContext<FocusTimerState>(focusTimerContext);
</script>

<svelte:head>
	<title>Someplice - Focus</title>
</svelte:head>

<h1 class="sr-only">Focus</h1>
<FocusView {timer} plan={data} />
