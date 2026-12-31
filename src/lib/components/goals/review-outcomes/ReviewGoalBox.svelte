<script lang="ts">
	import { tick } from 'svelte';
	import type { Goal, Intention, Priority, VerdictValue } from '#lib/orpc/types.js';
	import { isComposingEvent, isPlainKey } from '#lib/utils/keyboard.js';
	import CalendarX from 'virtual:icons/lucide/calendar-x';
	import Plus from 'virtual:icons/lucide/plus';
	import Undo2 from 'virtual:icons/lucide/undo-2';
	import NewOutcomeTextBox from './NewOutcomeTextBox.svelte';

	let {
		goal,
		intentions,
		showTitle,
		saveRevision,
		verdict = null,
		verdictAsBar = false,
		priority,
		onUpdateNewOutcomeTexts,
		onPlusNewOutcomeButtonPressed,
		onCheckboxClicked,
		onNotTodayToggled,
		onVerdictChanged,
		onNewPriority,
		onAdvanceNextGoal
	}: {
		goal: Goal;
		intentions: Intention[];
		showTitle: boolean;
		saveRevision: number;
		verdict?: { verdict: VerdictValue | null; note: string | null } | null;
		verdictAsBar?: boolean;
		priority?: Priority | null;
		onUpdateNewOutcomeTexts?: (detail: { goalId: number | null; texts: string[] }) => void;
		onPlusNewOutcomeButtonPressed?: (detail: { goalId: number | null }) => void;
		onCheckboxClicked?: (detail: { intentionId: number | null }) => void;
		onNotTodayToggled?: (detail: { intention: Intention }) => void;
		onVerdictChanged?: (detail: {
			goalId: number;
			verdict: VerdictValue | null;
			note: string | null;
		}) => void;
		onNewPriority?: (detail: { goalId: number | null }) => void;
		onAdvanceNextGoal?: () => void;
	} = $props();

	let newOutcomeTexts = $state<string[]>([]);
	let noteInput = $state<HTMLInputElement>();

	$effect(() => {
		void saveRevision;
		newOutcomeTexts = [];
	});

	function handlePlusNewOutcome() {
		newOutcomeTexts = [...newOutcomeTexts, ''];
		onPlusNewOutcomeButtonPressed?.({ goalId: goal.id });
	}

	function handleCheckboxClick(intentionId: number | null) {
		onCheckboxClicked?.({ intentionId });
	}

	function handleNewOutcomeTextChanged(detail: { value: string; index: number }) {
		newOutcomeTexts[detail.index] = detail.value;
		onUpdateNewOutcomeTexts?.({ goalId: goal.id, texts: newOutcomeTexts });
	}

	function emitVerdict(next: VerdictValue | null, note: string | null) {
		if (goal.id === null) return;
		onVerdictChanged?.({ goalId: goal.id, verdict: next, note });
	}

	function handleVerdictButton(next: VerdictValue) {
		emitVerdict(
			verdict?.verdict === next ? null : next,
			verdict?.verdict === next ? null : (verdict?.note ?? null)
		);
	}

	function handleVerdictKeydown(event: KeyboardEvent) {
		if (event.repeat || isComposingEvent(event) || !isPlainKey(event)) return;
		const key = event.key.toLowerCase();
		const next: VerdictValue | null =
			key === 'y' || key === 'e'
				? 'enough'
				: key === 'n'
					? 'not_enough'
					: key === 'd'
						? 'day_off'
						: null;
		if (!next) return;
		event.preventDefault();
		emitVerdict(next, verdict?.note ?? null);
		void tick().then(() => noteInput?.focus());
	}

	function handleVerdictNoteInput(event: Event) {
		if (!verdict?.verdict) return;
		emitVerdict(verdict.verdict, (event.currentTarget as HTMLInputElement).value);
	}

	function handleNoteKeydown(event: KeyboardEvent) {
		if (isComposingEvent(event)) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			const group = (event.currentTarget as HTMLElement).closest('[role="group"]');
			const target =
				group?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
				group?.querySelector<HTMLButtonElement>('[data-verdict-yes]');
			target?.focus();
			return;
		}
		if (event.key === 'Enter' && onAdvanceNextGoal) {
			event.preventDefault();
			onAdvanceNextGoal();
		}
	}

	const barText = $derived(
		verdict?.note ? `${goal.orderNumber} ⬅ ${verdict.note}` : `${goal.orderNumber}`
	);
	const barClass = $derived(
		verdict?.verdict === 'enough'
			? 'goal-surface-soft goal-tint-text'
			: verdict?.verdict === 'day_off'
				? 'border border-dashed bg-transparent'
				: 'bg-base-300 text-base-content'
	);
	const goalIntentions = $derived(intentions.filter((intention) => intention.goalId === goal.id));
</script>

<div role="listitem" aria-label="Review Goal Box" class="flex w-full max-w-full min-w-0 flex-col">
	<div class="goal-review-item-content flex w-full min-w-0 flex-col">
		{#if showTitle}
			<div class="min-w-0">
				<span class="flex min-w-0">
					<span
						style:--goal-color={goal.color}
						class="shrink-0 goal-surface px-1.5 font-mono text-2xl leading-none font-bold goal-tint-text"
					>
						{goal.orderNumber}
					</span>
					<span
						style="background-color: {goal.color}; --goal-color: {goal.color}"
						class="min-w-0 px-1.5 text-[1.1rem] leading-6 font-semibold tracking-wider wrap-anywhere goal-contrast"
					>
						{goal.title}
					</span>
				</span>
			</div>
		{/if}
		<div
			class="grid max-w-full min-w-0 gap-2.5 border-2 p-1.5 px-3 py-2.5"
			style="border-color: {goal.color}"
		>
			<div
				class="flex min-w-0 justify-end font-semibold wrap-anywhere goal-text"
				style:--goal-color={goal.color}
			>
				{#if priority}
					<span>
						{goal.orderNumber} : {priority.text}{#if priority.checkInDate}
							&nbsp;by {priority.checkInDate}
						{/if}
					</span>
				{:else}
					<button
						type="button"
						class="hover:underline"
						onclick={() => onNewPriority?.({ goalId: goal.id })}
					>
						{goal.orderNumber} : + new top priority
					</button>
				{/if}
			</div>
			{#if goal.description}
				<p class="pl-5 font-mono text-lg tracking-wide wrap-anywhere text-base-content/60">
					{goal.description}
				</p>
			{/if}
			{#if verdict?.verdict === 'day_off'}
				<p class="text-base-content/60 italic">day off</p>
			{/if}
			{#if goalIntentions.length > 0}
				<div class="grid gap-2.5 {verdict?.verdict === 'day_off' ? 'opacity-60' : ''}">
					{#each goalIntentions as intention (intention.id)}
						<div class="flex items-center">
							<input
								type="checkbox"
								id="intention-{intention.id}"
								value={intention.id}
								checked={intention.status === 'done'}
								class="checkbox mr-2 shrink-0 rounded-xs checkbox-md"
								onchange={() => handleCheckboxClick(intention.id)}
							/>
							<label
								for="intention-{intention.id}"
								class="text-lg leading-6 font-semibold goal-text {intention.status === 'not_today'
									? 'italic opacity-60'
									: ''}"
								style:--goal-color={goal.color}
							>
								{#if intention.status === 'not_today'}
									-{goal.orderNumber}{intention.subIntentionQualifier ?? ''})
								{/if}{intention.text}
							</label>
							{#if onNotTodayToggled}
								<button
									type="button"
									class="ml-1 flex opacity-60 transition-opacity hover:opacity-100 focus-visible:opacity-100"
									title={intention.status === 'not_today' ? 'Mark pending' : 'Not today'}
									aria-label={
										intention.status === 'not_today'
											? `Mark ${intention.text} as pending`
											: `Mark ${intention.text} as not today`
									}
									onclick={() => onNotTodayToggled({ intention })}
								>
									{#if intention.status === 'not_today'}
										<Undo2 class="size-4 hover:bg-base-300" aria-hidden="true" />
									{:else}
										<CalendarX class="size-4 hover:bg-base-300" aria-hidden="true" />
									{/if}
								</button>
							{/if}
						</div>
					{/each}
				</div>
			{:else if verdict?.verdict !== 'day_off'}
				<p class="text-base-content/60 italic">NOTHING</p>
			{/if}
			{#each newOutcomeTexts as text, index (index)}
				<NewOutcomeTextBox
					{goal}
					{index}
					newOutcomeText={text}
					onTextChanged={handleNewOutcomeTextChanged}
				/>
			{/each}
			<button
				type="button"
				class="flex justify-self-start pe-1 pb-1 transition-colors duration-300"
				title="Add another outcome not already listed"
				aria-label="Add another outcome not already listed"
				onclick={handlePlusNewOutcome}
			>
				<Plus class="size-5 hover:bg-base-300" aria-hidden="true" />
			</button>
			{#if onVerdictChanged}
				{#if verdictAsBar && verdict?.verdict}
					<span
						class={`w-fit px-1.5 font-mono text-lg leading-none font-bold ${barClass}`}
						style={verdict.verdict === 'enough' ? `--goal-color: ${goal.color}` : ''}
					>
						{barText}
					</span>
				{:else}
					<div
						role="group"
						aria-label="Is this enough?"
						class="flex flex-wrap items-center gap-x-1.5 gap-y-1"
					>
						<span class="text-sm text-base-content/80">Is this enough?</span>
						<button
							type="button"
							data-verdict-yes
							class={['btn btn-xs', { 'btn-active': verdict?.verdict === 'enough' }]}
							aria-pressed={verdict?.verdict === 'enough'}
							onclick={() => handleVerdictButton('enough')}
							onkeydown={handleVerdictKeydown}
						>
							yes
						</button>
						<button
							type="button"
							class={['btn btn-xs', { 'btn-active': verdict?.verdict === 'not_enough' }]}
							aria-pressed={verdict?.verdict === 'not_enough'}
							onclick={() => handleVerdictButton('not_enough')}
							onkeydown={handleVerdictKeydown}
						>
							no
						</button>
						<button
							type="button"
							class={['btn btn-xs', { 'btn-active': verdict?.verdict === 'day_off' }]}
							aria-pressed={verdict?.verdict === 'day_off'}
							onclick={() => handleVerdictButton('day_off')}
							onkeydown={handleVerdictKeydown}
						>
							day off
						</button>
						<input
							bind:this={noteInput}
							type="text"
							class="input min-w-32 flex-1 input-xs"
							aria-label="Note for {goal.title}"
							placeholder="say more…"
							value={verdict?.verdict ? (verdict.note ?? '') : ''}
							disabled={!verdict?.verdict}
							oninput={handleVerdictNoteInput}
							onkeydown={handleNoteKeydown}
						/>
					</div>
				{/if}
			{/if}
		</div>
	</div>
</div>
