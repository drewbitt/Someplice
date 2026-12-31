<script lang="ts">
	import { page } from '$app/state';
	import FocusTimer from '#lib/components/FocusTimer.svelte';
	import { getFocusTimer } from '#lib/stores/focus-timer.svelte.js';
	import {
		hasOpenModal,
		isComposingEvent,
		isEditableTarget,
		isPlainKey
	} from '#lib/utils/keyboard.js';

	let { children } = $props();
	const timer = getFocusTimer();
	const focusView = $derived(page.route.id === '/today/focus');
	const hasOutstandingOutcome = $derived(Boolean(page.data.hasOutstandingOutcome));

	function handleTodayKeydown(event: KeyboardEvent) {
		if (
			hasOutstandingOutcome ||
			event.defaultPrevented ||
			event.repeat ||
			isComposingEvent(event) ||
			isEditableTarget(event.target) ||
			hasOpenModal(event.target) ||
			!isPlainKey(event) ||
			event.shiftKey
		) {
			return;
		}
		if (event.key.toLowerCase() !== 't' || timer.pending) return;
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
</script>

<svelte:window onkeydown={handleTodayKeydown} />

<div class="mx-auto max-w-4xl">
	{#if !hasOutstandingOutcome}
		<div
			class="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-base-300"
		>
			<nav aria-label="Today views" class="flex shrink-0 gap-2">
				<a
					href="/today"
					aria-current={!focusView ? 'page' : undefined}
					class="-mb-px border-b-2 border-transparent px-3 pt-1.5 pb-2 text-sm font-semibold aria-[current=page]:border-primary"
				>
					Plan
				</a>
				<a
					href="/today?view=focus"
					aria-current={focusView ? 'page' : undefined}
					class="-mb-px border-b-2 border-transparent px-3 pt-1.5 pb-2 text-sm font-semibold aria-[current=page]:border-primary"
				>
					Focus
				</a>
			</nav>
			{#if !focusView}
				<div class="max-w-full min-w-0 pb-1.5">
					<svelte:boundary>
						<FocusTimer {timer} today inline />
						{#snippet failed(_error, reset)}
							<div role="alert" class="alert justify-between py-1.5 text-sm alert-error">
								<span>Focus timer encountered an error.</span>
								<button type="button" class="btn btn-ghost btn-xs" onclick={reset}>Retry</button>
							</div>
						{/snippet}
					</svelte:boundary>
				</div>
			{/if}
		</div>
	{/if}
	{@render children()}
</div>
