<script lang="ts">
	import FocusTimer from './FocusTimer.svelte';
	import FocusView from './today/FocusView.svelte';
	import { createFocusTimer } from '#lib/stores/focus-timer.svelte.js';

	let {
		today,
		focusView = false,
		refreshKey = null
	}: {
		today: boolean;
		focusView?: boolean;
		refreshKey?: unknown;
	} = $props();

	const timer = createFocusTimer(
		() => today,
		() => refreshKey
	);
	const plan = { today: '2026-11-08', goals: [], intentions: [], recentIntentions: [] };
</script>

<p role="status" class="sr-only">{timer.announcement}</p>
{#if focusView}
	<FocusView {timer} {plan} />
{:else}
	<FocusTimer {timer} {today} />
{/if}
