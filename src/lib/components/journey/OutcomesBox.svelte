<script lang="ts">
	import type {
		Goal,
		Intention,
		IntentionStatus,
		OutcomeVerdict,
		Priority,
		VerdictValue
	} from '#lib/orpc/types.js';
	import ReviewGoalBox from '../goals/review-outcomes/ReviewGoalBox.svelte';
	import PriorityModal from '../shared/PriorityModal.svelte';
	import { journeyPageErrorStore } from '#lib/stores/errors.svelte.js';
	import { orpc } from '#lib/orpc/client.js';
	import { SvelteMap } from 'svelte/reactivity';

	import {
		guardReviewDraft,
		reviewPayload,
		stageReviewStatus,
		updateOutcomeDraft,
		type VerdictEdit
	} from '../shared/review-draft.js';

	let {
		goals,
		intentions,
		allIntentions,
		verdicts = [],
		priorities = [],
		date: dateProp,
		onDayChanged,
		onPrioritiesChanged

		// Day date as ISO midnight; used when the day has no intentions to take it from.
	}: {
		goals: Goal[];
		intentions: Intention[];
		allIntentions?: Intention[];
		verdicts?: OutcomeVerdict[];
		priorities?: Priority[];
		date?: string;
		onDayChanged: () => Promise<void>;
		onPrioritiesChanged: (priorities: Priority[]) => void;
	} = $props();

	let showSaveButton = $state(false);
	let saveRevision = $state(0);
	let saving = $state(false);
	let showPriorityModal = $state(false);
	let priorityModalGoal = $state<Goal | null>(null);
	let outcomesListEl = $state<HTMLFieldSetElement>();
	let saveButtonEl = $state<HTMLButtonElement>();

	let orderSource = $derived(allIntentions ?? intentions);
	let date = $derived(orderSource[orderSource.length - 1]?.date ?? dateProp ?? '');
	let dateWithoutTime = $derived(date.split('T')[0]);
	let newIntentionsToInsert = $state<Omit<Intention, 'id'>[]>([]);
	let maxOrderNumber = $derived(
		Math.max(...orderSource.map((intention) => intention.orderNumber), 0)
	);

	function advanceFromGoal(index: number) {
		const nextBox = outcomesListEl?.querySelectorAll(':scope > [role="listitem"]')[index + 1];
		const nextButton = nextBox?.querySelector<HTMLButtonElement>('[data-verdict-yes]');
		if (nextButton) nextButton.focus();
		else saveButtonEl?.focus();
	}

	let storedVerdictMap = $derived(
		new Map<number, { verdict: VerdictValue; note: string | null }>(
			verdicts.map((verdict) => [
				verdict.goalId,
				{ verdict: verdict.verdict, note: verdict.note ?? null }
			])
		)
	);
	let verdictEdits = new SvelteMap<number, VerdictEdit>();
	let statusOverrides = new SvelteMap<number, IntentionStatus>();
	let displayIntentions = $derived(
		intentions.map((intention) =>
			intention.id !== null && statusOverrides.has(intention.id)
				? { ...intention, status: statusOverrides.get(intention.id)! }
				: intention
		)
	);

	const verdictForGoal = (goalId: number | null) => {
		if (goalId === null) return null;
		return verdictEdits.get(goalId) ?? storedVerdictMap.get(goalId) ?? null;
	};

	guardReviewDraft(
		() => newIntentionsToInsert.length > 0 || verdictEdits.size > 0 || statusOverrides.size > 0
	);

	const handleReviewGoalBoxChange = () => {
		showSaveButton = true;
	};

	const handleVerdictChanged = (detail: {
		goalId: number;
		verdict: VerdictValue | null;
		note: string | null;
	}) => {
		const { goalId, verdict, note } = detail;
		// An empty emit clears a pending edit, but when a stored verdict exists it
		// must be recorded as an explicit deletion instead of reverting to stored.
		if (verdict === null && !note && !storedVerdictMap.has(goalId)) {
			verdictEdits.delete(goalId);
		} else {
			verdictEdits.set(goalId, { verdict, note });
		}
		showSaveButton = true;
	};

	const handleNewPriority = (detail: { goalId: number | null }) => {
		const goal = goals.find((goal) => goal.id === detail.goalId);
		if (!goal) return;
		priorityModalGoal = goal;
		showPriorityModal = true;
	};

	const handleCheckboxClicked = ({ intentionId }: { intentionId: number | null }) => {
		const saved = intentions.find((row) => row.id === intentionId);
		if (saved?.id == null) return;
		const current = statusOverrides.get(saved.id) ?? saved.status;
		stageReviewStatus(statusOverrides, saved, current === 'done' ? 'pending' : 'done');
		showSaveButton = true;
	};

	const handleSaveReview = async () => {
		if (saving) return;
		saving = true;
		try {
			await orpc().outcomes.saveReview(
				reviewPayload(dateWithoutTime, newIntentionsToInsert, statusOverrides, verdictEdits)
			);
			saveRevision += 1;
			showSaveButton = false;
			newIntentionsToInsert = [];
			verdictEdits.clear();
			statusOverrides.clear();
			await onDayChanged();
		} catch (error) {
			journeyPageErrorStore.setError(
				error instanceof Error ? error.message : 'Failed to save outcomes.'
			);
		} finally {
			saving = false;
		}
	};

	function handleNewOutcomeTextChanged(detail: { goalId: number | null; texts: string[] }) {
		newIntentionsToInsert = updateOutcomeDraft(newIntentionsToInsert, detail, date, maxOrderNumber);
	}

	// The ✕ toggle used to write immediately — a stray click rewrote a past day
	// and the resulting refreshAll discarded pending checkbox/verdict edits.
	// It now stages a pending status change that saveReview writes with the rest.
	const handleNotTodayToggled = (detail: { intention: Intention }) => {
		const { intention } = detail;
		if (intention.id === null) return;
		const next = intention.status === 'not_today' ? 'pending' : 'not_today';
		stageReviewStatus(
			statusOverrides,
			intentions.find((row) => row.id === intention.id),
			next
		);
		showSaveButton = true;
	};
</script>

<fieldset
	bind:this={outcomesListEl}
	disabled={saving}
	class="mx-4 grid gap-4 sm:mx-5"
	id={`journey-outcomes-box-${dateWithoutTime}`}
	aria-label="List of Outcomes for the day"
>
	{#each goals as goal, index (goal.id)}
		<ReviewGoalBox
			{goal}
			intentions={displayIntentions}
			{saveRevision}
			showTitle={false}
			verdict={verdictForGoal(goal.id)}
			verdictAsBar={!showSaveButton}
			priority={priorities.find((priority) => priority.goalId === goal.id)}
			onUpdateNewOutcomeTexts={handleNewOutcomeTextChanged}
			onPlusNewOutcomeButtonPressed={handleReviewGoalBoxChange}
			onCheckboxClicked={handleCheckboxClicked}
			onNotTodayToggled={handleNotTodayToggled}
			onVerdictChanged={handleVerdictChanged}
			onNewPriority={handleNewPriority}
			onAdvanceNextGoal={() => advanceFromGoal(index)}
		/>
	{/each}
	{#if showSaveButton}
		<div class="flex w-full justify-end">
			<button
				bind:this={saveButtonEl}
				type="button"
				class="btn btn-primary btn-sm"
				disabled={saving}
				onclick={handleSaveReview}
			>
				Save
			</button>
		</div>
	{/if}
</fieldset>

{#if priorityModalGoal}
	<PriorityModal
		bind:showModal={showPriorityModal}
		goal={priorityModalGoal}
		onSaved={async () => {
			onPrioritiesChanged(await orpc().priorities.list({ activeOnly: true }));
		}}
		onError={(message) => journeyPageErrorStore.setError(message)}
	/>
{/if}
