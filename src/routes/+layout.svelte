<script lang="ts">
	import HeaderContent from '#lib/components/HeaderContent.svelte';
	import '../app.css';
	import theme from '#lib/stores/theme.js';
	import { appDayStartHour, appTimeZone } from '#lib/stores/timezone.svelte.js';
	import { goto, refreshAll } from '$app/navigation';
	import { orpc } from '#lib/orpc/client.js';
	import { onDestroy, onMount } from 'svelte';
	import { page } from '$app/state';
	import FocusTimer from '#lib/components/FocusTimer.svelte';
	import ShortcutsModal from '#lib/components/shared/ShortcutsModal.svelte';
	import ToastHost from '#lib/components/shared/ToastHost.svelte';
	import { createFocusTimer, setFocusTimer } from '#lib/stores/focus-timer.svelte.js';
	import {
		hasOpenModal,
		isComposingEvent,
		isEditableTarget,
		isPlainKey
	} from '#lib/utils/keyboard.js';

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

	let showShortcuts = $state(false);
	let gChordPending = false;
	let gChordTimer: ReturnType<typeof setTimeout> | undefined;

	function clearGChord() {
		gChordPending = false;
		if (gChordTimer) {
			clearTimeout(gChordTimer);
			gChordTimer = undefined;
		}
	}

	onDestroy(clearGChord);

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

	const chordRoutes: Record<string, string> = {
		t: '/today',
		f: '/today?view=focus',
		g: '/goals',
		j: '/journey',
		s: '/settings'
	};

	function handleGlobalKeydown(event: KeyboardEvent) {
		if (!data.user || event.repeat || isComposingEvent(event) || isEditableTarget(event.target))
			return;
		if (!isPlainKey(event)) {
			clearGChord();
			return;
		}
		if (event.key === '?') {
			if (hasOpenModal(event.target) && !showShortcuts) return;
			event.preventDefault();
			clearGChord();
			showShortcuts = !showShortcuts;
			return;
		}
		if (hasOpenModal(event.target)) {
			clearGChord();
			return;
		}
		const key = event.key.toLowerCase();
		if (gChordPending && !event.shiftKey) {
			clearGChord();
			const route = chordRoutes[key];
			if (route) {
				event.preventDefault();
				void goto(route);
				return;
			}
		}
		if (key === 'g' && !event.shiftKey) {
			gChordPending = true;
			if (gChordTimer) clearTimeout(gChordTimer);
			gChordTimer = setTimeout(clearGChord, 800);
			return;
		}
		clearGChord();
		if (key === 't' && !event.shiftKey && today) {
			if (timer.pending) return;
			if (!timer.active && timer.details) {
				const targetId = timer.selectedIntentionId(focusView);
				if (focusView && targetId == null) return;
				event.preventDefault();
				void timer.start(timer.mode, timer.workMinutes, targetId);
			} else if (timer.active?.kind === 'hourglass') {
				event.preventDefault();
				void timer.control(timer.active.status === 'paused' ? 'resume' : 'pause');
			}
		}
	}

	const containerClass = $derived(
		focusView ? 'mx-auto max-w-4xl' : today ? 'mx-auto max-w-6xl' : ''
	);
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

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
		<HeaderContent {toggleTheme} onOpenShortcuts={() => (showShortcuts = true)} />
	</header>
	<main id="main" class="mx-auto max-w-screen-2xl p-4">
		<div class={containerClass}>
			<p role="status" class="sr-only">{timer.announcement}</p>
			{#if today}
				<div
					class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-base-300 pb-2"
				>
					<nav aria-label="Today views" class="flex shrink-0 gap-2">
						<a
							href="/today"
							aria-current={!focusView ? 'page' : undefined}
							class="border-b-2 border-transparent px-3 py-1.5 text-sm font-semibold aria-[current=page]:border-primary"
						>
							Plan
						</a>
						<a
							href="/today?view=focus"
							aria-current={focusView ? 'page' : undefined}
							class="border-b-2 border-transparent px-3 py-1.5 text-sm font-semibold aria-[current=page]:border-primary"
						>
							Focus
						</a>
					</nav>
					{#if !focusView}
						<svelte:boundary>
							<FocusTimer {timer} {today} inline />
							{#snippet failed(_error, reset)}
								<div role="alert" class="alert justify-between py-1.5 text-sm alert-error">
									<span>Focus timer encountered an error.</span>
									<button type="button" class="btn btn-ghost btn-xs" onclick={reset}>Retry</button>
								</div>
							{/snippet}
						</svelte:boundary>
					{/if}
				</div>
			{:else if timer.active}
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
	{#if data.user}
		<ShortcutsModal bind:open={showShortcuts} />
	{/if}
	<ToastHost />
</div>
