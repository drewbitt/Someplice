<script module lang="ts">
	import type { Goal, Intention } from '#lib/orpc/types.js';

	export interface FocusPlan {
		today: string;
		goals: Goal[];
		intentions: Intention[];
		recentIntentions: Intention[];
	}
</script>

<script lang="ts">
	import NotDonesPanel, { type IntentionDraft } from './NotDonesPanel.svelte';
	import ChevronDown from 'virtual:icons/lucide/chevron-down';

	let {
		plan,
		disabled,
		primary,
		onSave
	}: {
		plan: FocusPlan;
		disabled: boolean;
		primary: boolean;
		onSave: (intention: IntentionDraft) => Promise<boolean>;
	} = $props();
	let editor = $state<HTMLDetailsElement>();
	let input = $state<HTMLInputElement>();
	let text = $state('');
	let goalId = $state<number>();
	let subIntentionQualifier = $state<string | null>(null);
	let selectedGoal = $derived(plan.goals.find(({ id }) => id === (goalId ?? plan.goals[0]?.id)));

	function importIntention(intention: IntentionDraft) {
		text = intention.text;
		goalId = intention.goalId;
		subIntentionQualifier = intention.subIntentionQualifier;
		if (editor) editor.open = true;
		requestAnimationFrame(() => input?.focus());
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (disabled || !selectedGoal?.id || !text.trim()) return;
		if (await onSave({ text: text.trim(), goalId: selectedGoal.id, subIntentionQualifier })) {
			text = '';
			goalId = undefined;
			subIntentionQualifier = null;
			if (editor) editor.open = false;
		}
	}
</script>

{#if plan.goals.length}
	<div class="space-y-2">
		<details class="group" bind:this={editor}>
			<summary
				class="btn min-h-11 w-full list-none rounded-lg border-transparent min-[560px]:w-fit [&::-webkit-details-marker]:hidden {primary
					? 'btn-primary group-open:bg-base-content/10 group-open:text-base-content group-open:shadow-none'
					: 'btn-soft'}"
			>
				New intention
				<ChevronDown class="size-4 group-open:rotate-180" aria-hidden="true" />
			</summary>
			<form class="mt-3 space-y-3 border-s border-base-300 ps-3" onsubmit={save}>
				<label class="flex flex-col gap-1 text-sm">
					Next action
					<input
						bind:this={input}
						bind:value={text}
						{disabled}
						required
						class="input min-h-11 w-full border-base-content/30"
						placeholder="Write the first paragraph"
					/>
				</label>
				<label class="flex flex-col gap-1 text-sm">
					Goal
					<select
						value={selectedGoal?.id}
						onchange={(event) => (goalId = Number(event.currentTarget.value))}
						{disabled}
						required
						class="min-h-11 rounded-field border border-base-content/30 bg-base-100 px-3"
					>
						<option value="">Choose a goal</option>
						{#each plan.goals as goal (goal.id)}<option value={goal.id}>{goal.title}</option>{/each}
					</select>
				</label>
				<button
					type="submit"
					class="btn min-h-11 rounded-lg btn-primary"
					disabled={disabled || !text.trim() || !selectedGoal}
				>
					Add intention
				</button>
			</form>
		</details>
		<NotDonesPanel
			goals={plan.goals}
			today={plan.today}
			recentIntentions={plan.recentIntentions}
			plannedIntentions={plan.intentions}
			initiallyCollapsed
			onImport={(_line, intention) => importIntention(intention)}
		/>
	</div>
{:else}
	<p class="text-sm text-base-content/75">
		<a class="underline" href="/goals">Add a goal</a> to create an intention.
	</p>
{/if}
