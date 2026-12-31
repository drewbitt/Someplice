<script module lang="ts">
	const reviewHeadingFormatter = new Intl.DateTimeFormat('en-US', {
		weekday: 'long',
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC'
	});
</script>

<script lang="ts">
	import { orpc } from '#lib/orpc/client.js';
	import type {
		Goal,
		Intention,
		IntentionStatus,
		Priority,
		VerdictValue
	} from '#lib/orpc/types.js';
	import ReviewGoalBox from '../../goals/review-outcomes/ReviewGoalBox.svelte';
	import PriorityModal from '../../shared/PriorityModal.svelte';
	import { wallClockInZone, goalsForJourneyDay } from '#lib/utils/index.js';
	import { appDayStartHour, appTimeZone } from '#lib/stores/timezone.svelte.js';
	import { invalidate } from '$app/navigation';
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
	import { untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import LoaderCircle from 'virtual:icons/lucide/loader-circle';

	import {
		guardReviewDraft,
		reviewPayload,
		stageReviewStatus,
		updateOutcomeDraft,
		type VerdictEdit
	} from '../../shared/review-draft.js';

	let {
		today,
		intentionsOnLatestDate,
		setHasOutstandingOutcome,
		initialGoals,
		initialPriorities
	}: {
		today?: string;
		intentionsOnLatestDate: Intention[];
		setHasOutstandingOutcome: (value: boolean) => void;
		initialGoals?: Goal[];
		initialPriorities?: Priority[];
	} = $props();

	let intentionDate = $derived(
		intentionsOnLatestDate[0] ? new Date(intentionsOnLatestDate[0].date) : new Date()
	);
	const computeDaysAgo = (targetDate: Date, todayKey?: string) => {
		const [year, month, day] = todayKey
			? todayKey.split('-').map(Number)
			: (() => {
					const currentDate = wallClockInZone(
						appTimeZone.current,
						new Date(),
						appDayStartHour.current
					);
					return [
						currentDate.getUTCFullYear(),
						currentDate.getUTCMonth() + 1,
						currentDate.getUTCDate()
					];
				})();
		// difference in calendar days (UTC), not elapsed 24h periods
		return Math.round(
			(Date.UTC(year, month - 1, day) -
				Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate())) /
				86400000
		);
	};
	const hasPreloaded = () => initialGoals !== undefined && intentionsOnLatestDate.length > 0;
	const initialDateKey = () =>
		intentionsOnLatestDate[0] ? intentionsOnLatestDate[0].date.slice(0, 10) : '';

	let showPageLoadingSpinner = $state(untrack(() => !hasPreloaded()));
	let loaded = $state(untrack(() => hasPreloaded()));
	let loadError = $state('');
	let retry = $state(0);
	let daysAgo = $derived(
		intentionsOnLatestDate.length > 0 ? computeDaysAgo(intentionDate, today) : 0
	);
	let goalsOnDate = $state<Goal[]>(untrack(() => (hasPreloaded() ? (initialGoals ?? []) : [])));
	let intentionsOnDate = $state<Intention[]>(
		untrack(() => (hasPreloaded() ? intentionsOnLatestDate : []))
	);
	let prioritiesOnDate = $state<Priority[]>(
		untrack(() => (hasPreloaded() ? (initialPriorities ?? []) : []))
	);
	let newIntentionsToInsert = $state<Omit<Intention, 'id'>[]>([]);
	let maxOrderNumber = $derived(
		Math.max(0, ...intentionsOnDate.map(({ orderNumber }) => orderNumber))
	);
	let saveRevision = $state(0);
	let saving = $state(false);
	let verdicts = new SvelteMap<number, VerdictEdit>();
	let statusOverrides = new SvelteMap<number, IntentionStatus>();
	let lastDateKey = untrack(() => initialDateKey());
	let lastInitialPriorities = untrack(() => initialPriorities);
	let displayIntentions = $derived(
		intentionsOnDate.map((intention) =>
			intention.id !== null && statusOverrides.has(intention.id)
				? { ...intention, status: statusOverrides.get(intention.id)! }
				: intention
		)
	);

	let showPriorityModal = $state(false);
	let priorityModalGoal = $state<Goal | null>(null);
	let reviewListEl = $state<HTMLDivElement>();
	let saveButtonEl = $state<HTMLButtonElement>();

	function advanceFromGoal(index: number) {
		const nextBox = reviewListEl?.querySelectorAll(':scope > [role="listitem"]')[index + 1];
		const nextButton = nextBox?.querySelector<HTMLButtonElement>('[data-verdict-yes]');
		if (nextButton) {
			nextButton.focus();
		} else {
			saveButtonEl?.focus();
		}
	}

	guardReviewDraft(
		() => newIntentionsToInsert.length > 0 || verdicts.size > 0 || statusOverrides.size > 0
	);

	const resetDraftState = () => {
		newIntentionsToInsert = [];
		verdicts.clear();
		statusOverrides.clear();
		loadError = '';
		saveRevision += 1;
	};

	$effect(() => {
		if (!intentionsOnLatestDate || intentionsOnLatestDate.length === 0) {
			if (lastDateKey !== '') {
				lastDateKey = '';
				untrack(resetDraftState);
			}
			loaded = false;
			showPageLoadingSpinner = false;
			goalsOnDate = [];
			intentionsOnDate = [];
			return;
		}

		const targetDate = new Date(intentionDate);
		const dateKey = targetDate.toISOString().slice(0, 10);
		if (dateKey !== lastDateKey) {
			lastDateKey = dateKey;
			untrack(resetDraftState);
		}
		if (initialGoals !== undefined) {
			goalsOnDate = initialGoals;
			intentionsOnDate = intentionsOnLatestDate;
			if (initialPriorities !== lastInitialPriorities) {
				lastInitialPriorities = initialPriorities;
				prioritiesOnDate = initialPriorities ?? [];
			}
			loadError = '';
			showPageLoadingSpinner = false;
			loaded = true;
			return;
		}

		void retry;
		loaded = false;
		loadError = '';

		let cancelled = false;
		showPageLoadingSpinner = true;

		(async () => {
			try {
				const [goalsResult, inactiveResult, intentionsResult, prioritiesResult] = await Promise.all(
					[
						listGoalsOnDate(targetDate),
						orpc().goals.listGoalsOnDate({ active: 0, date: targetDate }),
						listIntentionsOnDate(targetDate),
						orpc().priorities.list({ activeOnly: true })
					]
				);
				if (cancelled) return;
				goalsOnDate = goalsForJourneyDay(goalsResult, inactiveResult, intentionsResult);
				loaded = true;
				intentionsOnDate = intentionsResult;
				prioritiesOnDate = prioritiesResult;
			} catch (error) {
				if (cancelled) return;
				loadError = 'Could not load this review. Please retry.';
				todayPageErrorStore.setError(
					error instanceof Error ? error.message : 'Could not load this review. Please retry.'
				);
			} finally {
				if (!cancelled) {
					showPageLoadingSpinner = false;
				}
			}
		})();

		return () => {
			cancelled = true;
		};
	});

	const listGoalsOnDate = async (date: Date) => {
		const goals = await orpc().goals.listGoalsOnDate({ active: 1, date });

		return goals;
	};
	const listIntentionsOnDate = async (date: Date) => {
		const intentions = await orpc().intentions.list({
			startDate: date,
			endDate: date
		});
		return intentions;
	};

	const handleCheckboxClicked = ({ intentionId }: { intentionId: number | null }) => {
		const saved = intentionsOnDate.find((row) => row.id === intentionId);
		if (saved?.id == null) return;
		const current = statusOverrides.get(saved.id) ?? saved.status;
		stageReviewStatus(statusOverrides, saved, current === 'done' ? 'pending' : 'done');
	};

	const handleSaveReview = async () => {
		if (saving || !loaded) return;
		saving = true;
		try {
			await orpc().outcomes.saveReview(
				reviewPayload(
					intentionDate.toISOString().slice(0, 10),
					newIntentionsToInsert,
					statusOverrides,
					verdicts
				)
			);
			saveRevision += 1;
			setHasOutstandingOutcome(false);
			newIntentionsToInsert = [];
			verdicts.clear();
			statusOverrides.clear();
			await invalidate('app:today');
		} catch (error) {
			todayPageErrorStore.setError(
				error instanceof Error ? error.message : 'Could not save your review. Please try again.'
			);
		} finally {
			saving = false;
		}
	};

	function handleNewPriority(detail: { goalId: number | null }) {
		const goal = goalsOnDate.find((goal) => goal.id === detail.goalId);
		if (!goal) return;
		priorityModalGoal = goal;
		showPriorityModal = true;
	}

	function handleNewOutcomeTextChanged(detail: { goalId: number | null; texts: string[] }) {
		newIntentionsToInsert = updateOutcomeDraft(
			newIntentionsToInsert,
			detail,
			intentionDate.toISOString(),
			maxOrderNumber
		);
	}

	function handleVerdictChanged(detail: {
		goalId: number;
		verdict: VerdictValue | null;
		note: string | null;
	}) {
		const { goalId, verdict, note } = detail;
		if (verdict === null && !note) {
			verdicts.delete(goalId);
			return;
		}
		verdicts.set(goalId, { verdict, note });
	}

	// The ✕ toggle used to write immediately — a stray click rewrote a past day
	// while sibling edits waited for Save. It now stages a pending status change
	// that saveReview writes alongside everything else.
	const handleNotTodayToggled = (detail: { intention: Intention }) => {
		const { intention } = detail;
		if (intention.id === null) return;
		const next = intention.status === 'not_today' ? 'pending' : 'not_today';
		stageReviewStatus(
			statusOverrides,
			intentionsOnDate.find((row) => row.id === intention.id),
			next
		);
	};
</script>

<fieldset
	disabled={saving}
	class="mx-auto flex w-full max-w-3xl flex-col rounded-xl border border-base-300/70 p-4 shadow-xl sm:p-6 dark:shadow-sm dark:shadow-black"
	id="review-goals-form"
>
	<section class="w-full pb-6">
		<h1 class="mb-2 text-center text-2xl font-bold">
			Finish reviewing {reviewHeadingFormatter.format(intentionDate)}
		</h1>
		<p class="mb-5 text-center text-base text-base-content/75">
			Reflect on what you did towards your goals{' '}{daysAgo === 1
				? 'yesterday'
				: `${daysAgo} days ago`}:
		</p>
		{#if showPageLoadingSpinner}
			<div class="flex justify-center" role="status" aria-label="Loading review">
				<LoaderCircle
					class="size-8 animate-spin text-base-content/70 motion-reduce:[animation-duration:2s]"
					aria-hidden="true"
				/>
			</div>
		{:else if loadError}
			<div role="alert" class="alert alert-error">
				<span>{loadError}</span>
				<button type="button" class="btn" onclick={() => (retry += 1)}>Retry</button>
			</div>
		{:else if loaded}
			<div
				bind:this={reviewListEl}
				role="list"
				id="goal-outcome-list-container"
				class="grid w-full gap-6"
			>
				{#each goalsOnDate as goal, index (goal.id)}
					<ReviewGoalBox
						{goal}
						{saveRevision}
						showTitle={true}
						intentions={displayIntentions}
						verdict={verdicts.get(goal.id ?? -1) ?? null}
						priority={prioritiesOnDate.find((priority) => priority.goalId === goal.id)}
						onUpdateNewOutcomeTexts={handleNewOutcomeTextChanged}
						onCheckboxClicked={handleCheckboxClicked}
						onVerdictChanged={handleVerdictChanged}
						onNotTodayToggled={handleNotTodayToggled}
						onNewPriority={handleNewPriority}
						onAdvanceNextGoal={() => advanceFromGoal(index)}
					/>
				{/each}
			</div>
		{/if}
	</section>
	<div class="flex w-full flex-wrap items-center justify-between gap-2">
		<p class="text-xs text-base-content/60">y yes · n no · d day off · Enter next</p>
		<button
			type="button"
			bind:this={saveButtonEl}
			class="btn btn-primary"
			disabled={saving || !loaded}
			onclick={handleSaveReview}
		>
			Save
		</button>
	</div>
</fieldset>

{#if priorityModalGoal}
	<PriorityModal
		bind:showModal={showPriorityModal}
		goal={priorityModalGoal}
		onSaved={async () => {
			prioritiesOnDate = await orpc().priorities.list({ activeOnly: true });
		}}
		onError={(message) => todayPageErrorStore.setError(message)}
	/>
{/if}
