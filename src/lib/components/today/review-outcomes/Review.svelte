<script lang="ts">
	import { orpc } from '#lib/orpc/client.js';
	import type {
		Goal,
		Intention,
		IntentionStatus,
		Priority,
		VerdictValue
	} from '#lib/orpc/types.js';
	import theme from '#lib/stores/theme.js';
	import ReviewGoalBox from '../../goals/review-outcomes/ReviewGoalBox.svelte';
	import PriorityModal from '../../shared/PriorityModal.svelte';
	import { wallClockInZone, goalsForJourneyDay } from '#lib/utils/index.js';
	import { appDayStartHour, appTimeZone } from '#lib/stores/timezone.svelte.js';
	import { refreshAll } from '$app/navigation';
	import { todayPageErrorStore } from '#lib/stores/errors.svelte.js';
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
		intentionsOnLatestDate,
		setHasOutstandingOutcome
	}: { intentionsOnLatestDate: Intention[]; setHasOutstandingOutcome: (value: boolean) => void } =
		$props();

	let intentionDate = $derived(
		intentionsOnLatestDate[0] ? new Date(intentionsOnLatestDate[0].date) : new Date()
	);
	let showPageLoadingSpinner = $state(true);
	let loaded = $state(false);
	let loadError = $state('');
	let retry = $state(0);
	let daysAgo = $state(0);
	let goalsOnDate = $state<Goal[]>([]);
	let intentionsOnDate = $state<Intention[]>([]);
	let prioritiesOnDate = $state<Priority[]>([]);
	let newIntentionsToInsert = $state<Omit<Intention, 'id'>[]>([]);
	let maxOrderNumber = $derived(
		Math.max(0, ...intentionsOnDate.map(({ orderNumber }) => orderNumber))
	);
	let saveRevision = $state(0);
	let saving = $state(false);
	let verdicts = new SvelteMap<number, VerdictEdit>();
	let statusOverrides = new SvelteMap<number, IntentionStatus>();
	let displayIntentions = $derived(
		intentionsOnDate.map((intention) =>
			intention.id !== null && statusOverrides.has(intention.id)
				? { ...intention, status: statusOverrides.get(intention.id)! }
				: intention
		)
	);

	let showPriorityModal = $state(false);
	let priorityModalGoal = $state<Goal | null>(null);

	guardReviewDraft(
		() => newIntentionsToInsert.length > 0 || verdicts.size > 0 || statusOverrides.size > 0
	);

	$effect(() => {
		if (!intentionsOnLatestDate || intentionsOnLatestDate.length === 0) {
			loaded = false;
			showPageLoadingSpinner = false;
			goalsOnDate = [];
			intentionsOnDate = [];
			daysAgo = 0;
			return;
		}

		void retry;
		loaded = false;
		loadError = '';
		const targetDate = new Date(intentionDate);
		const currentDate = wallClockInZone(appTimeZone.current, new Date(), appDayStartHour.current);
		// difference in calendar days (UTC), not elapsed 24h periods
		daysAgo = Math.round(
			(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth(), currentDate.getUTCDate()) -
				Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate())) /
				86400000
		);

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
				if (error instanceof Error) {
					todayPageErrorStore.setError(error.message);
				}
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
			await refreshAll();
		} catch (error) {
			if (error instanceof Error) {
				todayPageErrorStore.setError(error.message);
			}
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

	let darkMode = $derived(theme.current === 'dark');
</script>

<fieldset
	disabled={saving}
	class="flex flex-col items-center p-4"
	class:shadow-sm={darkMode}
	class:shadow-black={darkMode}
	class:shadow-xl={!darkMode}
	id="review-goals-form"
>
	<section class="w-full items-center p-4 pb-6 2xl:pb-7">
		<h1 class="mb-5 text-center text-2xl">
			Finish reviewing {intentionDate.toLocaleDateString('en-US', {
				weekday: 'long',
				month: 'short',
				day: 'numeric',
				timeZone: 'UTC'
			})}
		</h1>
		<p class="mb-5 text-center text-lg">
			Reflect on what you did towards your goals {daysAgo === 1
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
				<button class="btn" onclick={() => (retry += 1)}>Retry</button>
			</div>
		{:else if loaded}
			<div role="list" id="goal-outcome-list-container" class="grid place-items-center gap-6">
				{#each goalsOnDate as goal (goal.id)}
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
					/>
				{/each}
			</div>
		{/if}
	</section>
	<div class="mr-6 flex w-full max-w-screen-2xl flex-col items-center md:mr-6 2xl:mr-0">
		<div class="flex w-4/5 max-w-full min-w-min justify-end gap-2">
			<button class="btn" disabled={saving || !loaded} onclick={handleSaveReview}>Save</button>
		</div>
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
