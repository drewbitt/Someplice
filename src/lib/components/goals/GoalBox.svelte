<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { orpc } from '#lib/orpc/client.js';
	import GenericModal from '../shared/GenericModal.svelte';
	import GoalDateDisplay from './GoalDateDisplay.svelte';
	import GoalDescription from './GoalDescription.svelte';
	import GoalTitleRow from './GoalTitleRow.svelte';
	import PriorityModal from '../shared/PriorityModal.svelte';
	import type { Goal, Priority } from '#lib/orpc/types.js';
	import { goalPageErrorStore } from '#lib/stores/errors.svelte.js';

	let {
		goal,
		allGoals,
		onEdit,
		currentlyEditing,
		priority,
		isInactiveGoal = false
	}: {
		goal: Goal;
		allGoals?: Pick<Goal, 'id' | 'color'>[];
		onEdit?: (fields: Partial<Pick<Goal, 'title' | 'description' | 'color'>>) => void;
		currentlyEditing: boolean;
		priority?: Priority | null;
		isInactiveGoal?: boolean;
	} = $props();

	let showDeletionPrompt = $state(false);
	let showArchivePrompt = $state(false);
	let showRestorePrompt = $state(false);
	let showPriorityModal = $state(false);
	const editing = $derived(currentlyEditing && !isInactiveGoal);

	const handleDeleteGoal = async () => {
		if (goal.id) {
			showDeletionPrompt = true;
		}
	};
	const deleteGoal = async () => {
		if (goal.id) {
			try {
				const deleteResult = await orpc().goals.delete(goal.id);
				if (deleteResult.length > 0) {
					await invalidate('app:goals');
				}
			} catch (error: unknown) {
				goalPageErrorStore.setError(
					error instanceof Error ? error.message : 'Could not delete goal.'
				);
			}
		}
	};
	const handleArchiveGoal = async () => {
		if (goal.id) {
			showArchivePrompt = true;
		}
	};
	const archiveGoal = async () => {
		if (goal.id) {
			try {
				const archiveResult = await orpc().goals.archive(goal.id);
				if (archiveResult[0]?.numUpdatedRows !== undefined && archiveResult[0].numUpdatedRows > 0) {
					await invalidate('app:goals');
				}
			} catch (error: unknown) {
				goalPageErrorStore.setError(
					error instanceof Error ? error.message : 'Could not archive goal.'
				);
			}
		}
	};
	const handleRestoreGoal = async () => {
		if (goal.id) {
			showRestorePrompt = true;
		}
	};
	const restoreGoal = async () => {
		if (goal.id) {
			try {
				await orpc().goals.restore(goal.id);
				await invalidate('app:goals');
			} catch (error: unknown) {
				goalPageErrorStore.setError(
					error instanceof Error ? error.message : 'Could not restore goal.'
				);
			}
		}
	};

	const openPriorityModal = () => {
		showPriorityModal = true;
	};
</script>

<div
	role="listitem"
	class="flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-base-300/60"
>
	<div
		style:--goal-color={goal.color}
		class="grid min-h-24 flex-1 grid-cols-[minmax(0,3rem)_minmax(0,1fr)] gap-3 leading-none {editing
			? 'border-s-4 border-(--goal-color) bg-base-200 py-2'
			: 'bg-(--goal-color) p-1'}"
	>
		<span
			class={[
				['pl-2 font-mono ', editing ? 'text-4xl font-semibold' : 'text-6xl'].join(''),
				{ 'goal-contrast': !editing }
			]}
		>
			{goal.active ? goal.orderNumber : 'X'}
		</span>
		{#if showDeletionPrompt}
			<GenericModal
				bind:showModal={showDeletionPrompt}
				onconfirm={deleteGoal}
				title="Delete Goal"
				message="Are you sure you want to delete this goal? This action is irreversible and will delete all associated history with this goal."
				action="Delete"
				actionButtonClass="btn btn-error"
			/>
		{/if}
		{#if showArchivePrompt}
			<GenericModal
				bind:showModal={showArchivePrompt}
				onconfirm={archiveGoal}
				title="Archive Goal"
				message="Are you sure you want to archive this goal?"
				action="Archive"
				actionButtonClass="btn btn-accent"
			/>
		{/if}
		{#if showRestorePrompt}
			<GenericModal
				bind:showModal={showRestorePrompt}
				onconfirm={restoreGoal}
				title="Restore Goal"
				message="Are you sure you want to restore this goal?"
				action="Restore"
				actionButtonClass="btn btn-accent"
			/>
		{/if}
		<div class="goal-box-details flex min-w-0 flex-col gap-2 py-1 pr-2">
			<GoalTitleRow
				goalId={goal.id}
				{allGoals}
				bind:title={() => goal.title, (title) => onEdit?.({ title })}
				{currentlyEditing}
				{isInactiveGoal}
				bind:goalColor={() => goal.color, (color) => onEdit?.({ color })}
			/>
			<GoalDescription
				bind:description={() => goal.description, (description) => onEdit?.({ description })}
				goalColor={goal.color}
				{currentlyEditing}
				{handleDeleteGoal}
				{handleArchiveGoal}
				{isInactiveGoal}
				{handleRestoreGoal}
			/>
		</div>
	</div>
	{#if !isInactiveGoal}
		<button
			type="button"
			class="line-clamp-2 block w-full goal-surface px-3 py-1.5 text-left text-sm font-semibold wrap-anywhere goal-tint-text hover:underline"
			style:--goal-color={goal.color}
			onclick={openPriorityModal}
		>
			Top Priority | {priority?.text ?? '+'}{#if priority?.checkInDate}
				{' | by '}{priority.checkInDate}
			{/if}
		</button>
		{#if showPriorityModal}
			<PriorityModal
				bind:showModal={showPriorityModal}
				{goal}
				{priority}
				onSaved={() => invalidate('app:goals')}
				onError={(message) => goalPageErrorStore.setError(message)}
			/>
		{/if}
	{:else}
		<GoalDateDisplay {goal} />
	{/if}
</div>
