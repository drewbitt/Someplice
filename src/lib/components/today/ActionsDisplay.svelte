<script module lang="ts">
	const todayHeadingFormatter = new Intl.DateTimeFormat('en-US', {
		weekday: 'long',
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC'
	});
</script>

<script lang="ts">
	import { orpc } from '#lib/orpc/client.js';
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
	import { goalColorForIntention } from '#lib/utils/index.js';
	import { intentionMatchKey, pendingMissDays } from '#lib/utils/notDones.js';
	import { tick } from 'svelte';
	import { formatClock, formatPomodoros } from '#lib/focus.js';
	import { getOptionalFocusTimer } from '#lib/stores/focus-timer.svelte.js';
	import { dndzone, SOURCES, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
	import EllipsisVertical from 'virtual:icons/lucide/ellipsis-vertical';
	import GripVertical from 'virtual:icons/lucide/grip-vertical';
	import type { Goal, Intention } from '#lib/orpc/types.js';
	import IntentionsModal from './IntentionsModal.svelte';

	let {
		goals,
		recentIntentions,
		today,
		intentions = $bindable(),
		hideCompleted = $bindable(false)
	}: {
		goals: Goal[];
		recentIntentions: Intention[];
		today: string;
		intentions: Intention[];
		hideCompleted?: boolean;
	} = $props();

	const focusTimer = getOptionalFocusTimer();
	const creditsByIntention = $derived(
		focusTimer?.details?.credits?.day === today ? focusTimer.details.credits.byIntention : undefined
	);

	let showIntentionModal = $state(false);
	// The open modal tracks its own intention id: rendering it under the hover
	// guard meant moving the mouse unmounted the dialog (and lost typed text).
	let modalIntentionId = $state<number | null>(null);
	let hideDoneButtonEl = $state<HTMLButtonElement | null>(null);

	let goalById = $derived(new Map(goals.map((goal) => [goal.id, goal])));
	let goalOrderNumbers = $derived(new Map(goals.map((goal) => [goal.id, goal.orderNumber])));

	const knownIntentions = $derived(
		intentions.filter((intention) => {
			const order = goalOrderNumbers.get(intention.goalId);
			return intention.goalId !== -1 && order !== undefined && order !== -1;
		})
	);
	// Only this derived view is overridden during dragging; the bound list stays saved data.
	let displayedIntentions = $derived(knownIntentions);
	let doneCount = $derived.by(() => {
		let count = 0;
		for (const item of knownIntentions) {
			if (item.status === 'done') count += 1;
		}
		return count;
	});
	let activeCount = $derived.by(() => {
		let count = 0;
		for (const item of knownIntentions) {
			if (item.status !== 'not_today') count += 1;
		}
		return count;
	});
	let visibleIntentions = $derived(
		hideCompleted
			? displayedIntentions.filter((intention) => intention.status !== 'done')
			: displayedIntentions
	);

	function mergeReorderedVisible(reorderedVisible: Intention[]): Intention[] {
		if (!hideCompleted) return reorderedVisible;
		let cursor = 0;
		return displayedIntentions.map((item) =>
			item.status === 'done' ? item : (reorderedVisible[cursor++] ?? item)
		);
	}

	let firstIncompleteIntentionIndex = $derived(
		visibleIntentions.findIndex(
			(intention) => intention.status === 'pending' && !inactiveGoalIds.has(intention.goalId)
		)
	);

	// Propagated items inflate their close parens per prior miss (6))) = 2 skips);
	// not-today items are marked with a leading dash instead.
	const missedDays = $derived(pendingMissDays(recentIntentions));
	const intentionCode = (intention: Intention) => {
		const goalOrder = goalOrderNumbers.get(intention.goalId);
		const qualifier = intention.subIntentionQualifier ?? '';
		// x-prefixed: the goal is inactive, so its number isn't in today's editor.
		if (inactiveGoalIds.has(intention.goalId)) {
			return `x${goalOrder}${qualifier})`;
		}
		if (intention.status === 'not_today') {
			return `-${goalOrder}${qualifier})`;
		}
		const misses = missedDays.get(intentionMatchKey(intention.goalId, intention.text))?.size ?? 0;
		return `${goalOrder}${qualifier}${')'.repeat(1 + misses)}`;
	};

	let inactiveGoalIds = $derived(
		new Set(
			goals
				.filter((goal) => goal.active === 0)
				.map((goal) => goal.id)
				.filter((id): id is number => id !== null)
		)
	);

	let saving = $state(false);
	let dragging = $state(false);

	const updateIntention = async (original: Intention, status: 'done' | 'pending') => {
		const id = original.id;
		if (id === null || saving || dragging) return false;
		const requestDay = today;
		const focused = document.activeElement;
		const restoreFocus =
			focused instanceof HTMLElement &&
			(focused.id === `intention-text-${id}` || focused.id === `intention-${id}`);
		const nextVisibleId =
			hideCompleted && status === 'done'
				? (() => {
						const idx = visibleIntentions.findIndex((item) => item.id === id);
						return (
							visibleIntentions.slice(idx + 1).find((item) => item.id !== null)?.id ??
							visibleIntentions.slice(0, Math.max(0, idx)).findLast((item) => item.id !== null)
								?.id ??
							null
						);
					})()
				: null;
		saving = true;
		try {
			const updated = await orpc().intentions.setCompletion({
				id,
				completed: status === 'done'
			});
			if (today === requestDay) intentions = updated;
			void focusTimer?.refresh();
			return true;
		} catch (error) {
			todayPageErrorStore.setError(
				error instanceof Error ? error.message : 'Could not update intention.'
			);
		} finally {
			saving = false;
			await tick();
			if (restoreFocus && document.activeElement === document.body) {
				if (focused.isConnected) {
					focused.focus({ preventScroll: true });
				} else if (nextVisibleId !== null) {
					document
						.getElementById(`intention-text-${nextVisibleId}`)
						?.focus({ preventScroll: true });
				} else {
					hideDoneButtonEl?.focus({ preventScroll: true });
				}
			}
		}
		return false;
	};

	const handleDndConsider = (event: CustomEvent<DndEvent<Intention>>) => {
		if (event.detail.info.trigger === TRIGGERS.DRAG_STOPPED) {
			dragging = false;
			return;
		}
		if (saving) return;
		dragging = true;
		displayedIntentions = mergeReorderedVisible(event.detail.items);
	};

	const handleDndFinalize = async (event: CustomEvent<DndEvent<Intention>>) => {
		if (event.detail.info.source === SOURCES.POINTER) dragging = false;
		if (saving) return;
		const requestDay = today;
		const fullList = mergeReorderedVisible(event.detail.items);
		displayedIntentions = fullList;
		saving = true;
		try {
			const updated = await orpc().intentions.reorder(
				fullList.map(({ id }, index) => ({ id: id!, orderNumber: index + 1 }))
			);
			if (today === requestDay) intentions = updated;
			void focusTimer?.refresh();
		} catch (error) {
			todayPageErrorStore.setError(
				error instanceof Error ? error.message : 'Could not reorder intentions.'
			);
		} finally {
			displayedIntentions = knownIntentions;
			saving = false;
		}
	};
</script>

<div class="rounded-xl bg-base-100">
	<div class="flex flex-col gap-1.5">
		{#if knownIntentions.length > 0}
			<div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
				<h2 class="text-xl font-bold text-base-content tabular-nums sm:text-2xl">
					{knownIntentions.length}
					{knownIntentions.length === 1 ? 'intention' : 'intentions'} for today,
					<span class="text-base-content/55">
						{todayHeadingFormatter.format(new Date(today))}
					</span>
				</h2>
				<div class="flex items-center gap-2 text-sm text-base-content/65">
					<span class="tabular-nums">{doneCount} / {activeCount} done</span>
					{#if doneCount > 0}
						<button
							bind:this={hideDoneButtonEl}
							type="button"
							class="btn btn-ghost btn-xs"
							aria-pressed={hideCompleted}
							title="Toggle completed intentions (v)"
							onclick={() => (hideCompleted = !hideCompleted)}
						>
							{hideCompleted ? `Show done (${doneCount})` : 'Hide done'}
						</button>
					{/if}
				</div>
			</div>
		{/if}
		{#if hideCompleted && visibleIntentions.length === 0 && doneCount > 0}
			<div
				role="status"
				class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-base-300 px-4 py-6 text-sm text-base-content/75"
			>
				<span>
					{doneCount === 1 ? '1 intention completed.' : `All ${doneCount} intentions completed.`}
				</span>
				<button type="button" class="btn btn-ghost btn-xs" onclick={() => (hideCompleted = false)}>
					Show completed
				</button>
			</div>
		{/if}
		<div
			role="list"
			class="overflow-hidden"
			use:dndzone={{ items: visibleIntentions, dragDisabled: saving }}
			onconsider={handleDndConsider}
			onfinalize={handleDndFinalize}
		>
			{#each visibleIntentions as intention, index (intention.id)}
				{const code = $derived(intentionCode(intention))}
				{const goalColor = $derived(
					goalById.get(intention.goalId)?.color ?? goalColorForIntention(intention, goals)
				)}
				{const credit = $derived(
					creditsByIntention && intention.id !== null ? creditsByIntention[intention.id] : undefined
				)}
				<div
					role="listitem"
					aria-label="{code} {intention.text}"
					aria-current={index === firstIncompleteIntentionIndex ? 'step' : undefined}
					style:--goal-color={goalColor}
					class={[
						'intention-row group flex items-center border-l-4 border-transparent py-1.5 pr-1 pl-1.5',
						{
							'current-intention mb-1': index === firstIncompleteIntentionIndex
						}
					]}
				>
					<GripVertical
						class="mr-1 hidden size-4 shrink-0 text-base-content/35 transition-opacity group-focus-within:opacity-75 group-hover:opacity-75 sm:block"
						aria-hidden="true"
					/>
					<input
						tabindex={-1}
						aria-labelledby="intention-text-{intention.id}"
						id="intention-{intention.id}"
						type="checkbox"
						class={
							index === firstIncompleteIntentionIndex
								? 'checkbox shrink-0 rounded-xs checkbox-md'
								: 'checkbox shrink-0 rounded-xs checkbox-sm'
						}
						disabled={saving || dragging}
						checked={intention.status === 'done'}
						onchange={async (event) => {
							const checkbox = event.currentTarget;
							const saved = await updateIntention(intention, checkbox.checked ? 'done' : 'pending');
							if (!saved) checkbox.checked = intention.status === 'done';
						}}
					/>
					<div
						class="ml-2 flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap"
					>
						<button
							type="button"
							aria-pressed={intention.status === 'done'}
							id="intention-text-{intention.id}"
							disabled={saving || dragging}
							onclick={() =>
								updateIntention(intention, intention.status === 'done' ? 'pending' : 'done')
							}
							oncontextmenu={(e) => {
								e.preventDefault();
								modalIntentionId = intention.id;
								showIntentionModal = true;
							}}
							onkeydown={(e) => {
								if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
									e.preventDefault();
									modalIntentionId = intention.id;
									showIntentionModal = true;
								}
							}}
							class="min-h-8 min-w-0 py-0.5 text-left wrap-break-word goal-text max-sm:basis-full sm:flex-1 {index ===
							firstIncompleteIntentionIndex
								? 'text-xl font-extrabold'
								: intention.status === 'done'
									? 'text-lg font-normal line-through opacity-60'
									: 'text-lg font-bold'} {intention.status === 'not_today' ||
							inactiveGoalIds.has(intention.goalId)
								? 'italic'
								: ''}"
							style:--goal-color={goalColor}
						>
							{`${code} ${intention.text}`}
						</button>
						{#if credit && credit.seconds > 0}
							<span
								class="badge h-auto shrink-0 badge-outline px-2 py-0.5 text-base-content tabular-nums no-underline sm:ml-auto"
							>
								{#if credit.pomodoros > 0}
									{formatPomodoros(credit.pomodoros)} ·
								{/if}
								{formatClock(credit.seconds)}<span class="sr-only">{' '}focus time</span>
							</span>
						{/if}
					</div>
					<button
						type="button"
						disabled={saving || dragging}
						aria-haspopup="dialog"
						aria-label="Open intention menu"
						class="ml-1 flex size-8 shrink-0 items-center justify-center rounded-sm opacity-50 transition-opacity hover:bg-base-300 hover:opacity-100! focus-visible:opacity-100!"
						onclick={() => {
							modalIntentionId = intention.id;
							showIntentionModal = true;
						}}
					>
						<EllipsisVertical class="size-4" aria-hidden="true" />
					</button>
				</div>
			{/each}
		</div>
	</div>
</div>

{#if showIntentionModal && modalIntentionId !== null}
	{const activeModalIntention = $derived(
		knownIntentions.find((item) => item.id === modalIntentionId)
	)}
	{#if activeModalIntention}
		<IntentionsModal bind:opened={showIntentionModal} intention={activeModalIntention} {goals} />
	{/if}
{/if}

<style>
	.current-intention {
		/* The larger, bold current item can carry slightly more of the original lightness. */
		--goal-text-max-l: 0.58;
		background-color: color-mix(in srgb, var(--goal-color) 6%, var(--color-base-100));
		border-left-color: var(--goal-color);
		border-radius: 0.25rem;
	}
</style>
