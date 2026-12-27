<script lang="ts">
	import HeaderContent from '#lib/components/HeaderContent.svelte';
	import '../app.css';
	import theme from '#lib/stores/theme.js';
	import { appDayStartHour, appTimeZone } from '#lib/stores/timezone.svelte.js';
	import { refreshAll } from '$app/navigation';
	import { orpc } from '#lib/orpc/client.js';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import FocusTimer from '#lib/components/FocusTimer.svelte';
	import ToastHost from '#lib/components/shared/ToastHost.svelte';
	import { createFocusTimer, setFocusTimer } from '#lib/stores/focus-timer.svelte.js';

	let { children, data } = $props();
	const focusView = $derived(page.route.id === '/today/focus');
	const today = $derived(page.route.id === '/today' || focusView);
	const timer = createFocusTimer(
		() => today,
		() => page.data,
		() => Boolean(data.user),
		() => page.data.focusState
	);
	setFocusTimer(timer);

	// One zone and rollover hour for every day boundary, server and client.
	$effect.pre(() => {
		if (data.timeZone) appTimeZone.set(data.timeZone);
		appDayStartHour.set(data.dayStartHour ?? 0);
	});
	onMount(() => {
		if (!data.needsBrowserTimeZone) return;
		orpc()
			.settings.ensureTimeZone({
				timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
			})
			.then(async (zone) => {
				appTimeZone.set(zone);
				// A fresh install's first load fetched its data under the UTC
				// fallback — re-run the loads so the detected zone applies.
				if (zone !== data.timeZone) await refreshAll();
			})
			.catch(() => {
				// auto-detect is best-effort; the stored/env zone still applies
			});
	});

	$effect(() => {
		if (typeof document !== 'undefined') {
			document.documentElement.setAttribute('data-theme', theme.current);
			document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme.current);
			document
				.querySelector('meta[name="theme-color"]')
				?.setAttribute(
					'content',
					theme.current === 'dark' ? 'oklch(25.33% 0.016 252.42)' : '#ffffff'
				);
		}
	});

	function toggleTheme() {
		theme.current = theme.current === 'dark' ? 'light' : 'dark';
	}
</script>

<svelte:head>
	<link rel="manifest" href="/manifest.webmanifest" />
</svelte:head>

<a
	href="#main"
	class="sr-only z-100 bg-base-100 p-2 focus:not-sr-only focus:absolute focus:top-0 focus:left-0"
>
	Skip to content
</a>
<div class="min-h-dvh bg-base-100">
	<header class="sticky top-0 z-50 flex h-14 items-center bg-base-100 shadow-sm">
		<HeaderContent {toggleTheme} />
	</header>
	<main id="main" class="mx-auto max-w-screen-2xl p-4">
		<div class={today ? 'mx-auto max-w-4xl' : ''}>
			{#if today}
				<nav aria-label="Today views" class="mb-3 flex gap-3 border-b border-base-300">
					<a
						href="/today"
						aria-current={!focusView ? 'page' : undefined}
						class="border-b-2 border-transparent px-3 py-2 text-sm font-semibold aria-[current=page]:border-primary"
					>
						Plan
					</a>
					<a
						href="/today?view=focus"
						aria-current={focusView ? 'page' : undefined}
						class="border-b-2 border-transparent px-3 py-2 text-sm font-semibold aria-[current=page]:border-primary"
					>
						Focus
					</a>
				</nav>
			{/if}
			<p role="status" class="sr-only">{timer.announcement}</p>
			{#if !focusView && (today || timer.active)}
				<svelte:boundary>
					<FocusTimer {timer} {today} />
					{#snippet failed(_error, reset)}
						<div role="alert" class="mb-3 alert justify-between text-sm alert-error">
							<span>Focus timer encountered an error.</span>
							<button type="button" class="btn btn-ghost btn-xs" onclick={reset}>Retry</button>
						</div>
					{/snippet}
				</svelte:boundary>
			{/if}
			{@render children()}
		</div>
	</main>
	<ToastHost />
</div>
