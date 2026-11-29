<script module lang="ts">
	import type { Goal, Intention } from '#lib/trpc/types.js';

	export interface FocusPlan {
		today: string;
		goals: Goal[];
		intentions: Intention[];
		recentIntentions: Intention[];
	}
</script>

<script lang="ts">
	import NotDonesPanel, { type IntentionDraft } from './NotDonesPanel.svelte';
	import Plus from 'virtual:icons/lucide/plus';

	let {
		plan,
		disabled,
		onSave
	}: {
		plan: FocusPlan;
		disabled: boolean;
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
	<div class="mt-2 space-y-2">
		<details bind:this={editor}>
			<summary
				class="inline-flex min-h-10 w-fit list-none items-center gap-2 rounded-lg px-2 text-sm font-medium hover:bg-base-200 [&::-webkit-details-marker]:hidden"
			>
				<Plus class="size-4" aria-hidden="true" /> New intention
			</summary>
			<form class="mt-2 space-y-3" onsubmit={save}>
				<label class="flex flex-col gap-1 text-sm">
					Next action
					<input
						bind:this={input}
						bind:value={text}
						{disabled}
						required
						class="input w-full"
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
						class="min-h-10 rounded-lg border border-base-300 bg-base-100 px-2"
					>
						<option value="">Choose a goal</option>
						{#each plan.goals as goal (goal.id)}<option value={goal.id}>{goal.title}</option>{/each}
					</select>
				</label>
				<button
					type="submit"
					class="btn btn-sm"
					disabled={disabled || !text.trim() || !selectedGoal}>Add intention</button
				>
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
