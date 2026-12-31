<script lang="ts">
	import { invalidate } from '$app/navigation';
	import GoalBoxComponent from '#lib/components/goals/GoalBox.svelte';
	import NewGoalBoxComponent from '#lib/components/goals/NewGoalBox.svelte';
	import { goalPageErrorStore } from '#lib/stores/errors.svelte.js';
	import { orpc } from '#lib/orpc/client.js';
	import { ORPCError } from '@orpc/client';
	import { dndzone, SOURCES, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
	import type { PageServerData } from './$types';

	let { data }: { data: PageServerData } = $props();
	type Goals = (typeof data.goals)[0];

	type GoalFields = Pick<Goals, 'title' | 'description' | 'color'>;
	const editableFields = ['title', 'description', 'color'] as const;
	let goals = $derived(data.goals);
	const inactiveGoals = $derived(data.inactiveGoals);
	const noGoals = $derived(goals.length === 0);
	let edits = $state<Record<number, Partial<GoalFields>>>({});
	const editableGoals = $derived(
		goals.map((goal) => ({
			...goal,
			...(goal.id === null ? undefined : edits[goal.id])
		}))
	);
	const saveButtonEnabled = $derived(editableGoals.every((goal) => goal.title.trim().length > 0));
	let dragDisabled = $state(true);
	let editButtonActive = $state(false);
	let saving = $state(false);
	let creatingGoal = $state(false);

	function editGoal(id: number | null, fields: Partial<GoalFields>) {
		if (id === null) return;
		const saved = goals.find((goal) => goal.id === id);
		if (!saved) return;
		const changes = { ...edits[id], ...fields };
		for (const key of editableFields) {
			if (changes[key] === saved[key]) delete changes[key];
		}
		if (Object.keys(changes).length > 0) edits[id] = changes;
		else delete edits[id];
	}

	function closeEditor() {
		edits = {};
		editButtonActive = false;
	}

	async function handleEditButtonClick() {
		if (saving) return;
		if (!editButtonActive) {
			editButtonActive = true;
			return;
		}
		const changes = goals.flatMap(({ id }) =>
			id !== null && edits[id] ? [{ id, ...edits[id] }] : []
		);
		if (changes.length === 0) {
			closeEditor();
			return;
		}
		saving = true;
		try {
			goals = await orpc().goals.edit(changes);
			closeEditor();
		} catch (error) {
			goalPageErrorStore.setError(error instanceof Error ? error.message : 'Failed to save goals');
			if (error instanceof ORPCError && error.code === 'CONFLICT') {
				closeEditor();
				await invalidate('app:goals').catch(() => {});
			}
		} finally {
			saving = false;
		}
	}

	function handleRenumberButtonClick() {
		dragDisabled = !dragDisabled;
	}
	let reorderPreview = $state.raw<Goals[]>();
	let displayedGoals = $derived(reorderPreview ?? (editButtonActive ? editableGoals : goals));

	function previewOrder(items: Goals[]) {
		reorderPreview = items.map((goal, index) => ({ ...goal, orderNumber: index + 1 }));
	}

	const handleDndConsider = (event: CustomEvent<DndEvent<Goals>>) => {
		if (saving) return;
		const { info, items } = event.detail;
		if (info.trigger === TRIGGERS.DRAG_STOPPED) {
			void saveOrder(items);
		} else {
			reorderPreview = items;
		}
	};

	const handleDndFinalize = (event: CustomEvent<DndEvent<Goals>>) => {
		if (saving) return;
		const { info, items } = event.detail;
		// Keyboard movement emits finalize for every arrow press. Save at the
		// end of the drag so locking the list cannot swallow the drop key.
		if (info.source === SOURCES.KEYBOARD) previewOrder(items);
		else void saveOrder(items);
	};

	async function saveOrder(items: Goals[]) {
		const ids = items.map(({ id }) => id!);
		if (ids.length === goals.length && ids.every((id, index) => id === goals[index]?.id)) {
			reorderPreview = undefined;
			return;
		}
		previewOrder(items);
		saving = true;
		try {
			goals = await orpc().goals.reorder(ids);
		} catch (error) {
			goalPageErrorStore.setError(
				error instanceof Error ? error.message : 'Could not reorder goals.'
			);
			if (error instanceof ORPCError && error.code === 'CONFLICT') {
				await invalidate('app:goals').catch(() => {});
			}
		} finally {
			reorderPreview = undefined;
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>Someplice - Your Goals</title>
</svelte:head>

<div class="mx-auto max-w-4xl">
	<fieldset disabled={saving} class="min-w-0" aria-label="Goals">
		<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
			<h1 class="text-3xl font-bold">Goals</h1>
			<div class="flex flex-wrap items-center gap-2">
				<div class="relative inline-flex items-center gap-2">
					{#if editButtonActive}
						<span
							aria-hidden="true"
							class="pointer-events-none absolute -top-1 right-0 z-10 badge badge-xs badge-secondary"
						></span>
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							disabled={saving}
							onclick={closeEditor}
						>
							Cancel
						</button>
					{/if}
					<button
						type="button"
						class="btn btn-sm {editButtonActive ? 'btn-primary' : ''}"
						disabled={
							saving ||
							creatingGoal ||
							!dragDisabled ||
							(editButtonActive && !saveButtonEnabled) ||
							(noGoals && inactiveGoals.length === 0)
						}
						onclick={handleEditButtonClick}
					>
						{editButtonActive ? 'Save' : 'Edit'}
					</button>
				</div>
				<div class="relative inline-flex items-center">
					{#if !dragDisabled}
						<span
							aria-hidden="true"
							class="pointer-events-none absolute -top-1 right-0 z-10 badge badge-xs badge-secondary"
						></span>
					{/if}
					<button
						type="button"
						class="btn btn-ghost btn-sm"
						disabled={creatingGoal || editButtonActive || noGoals}
						onclick={handleRenumberButtonClick}
					>
						{dragDisabled ? 'Enable renumber goals' : 'Disable renumber goals'}
					</button>
				</div>
			</div>
		</div>
		<div
			role="list"
			id="goals-list-container"
			class={[
				'grid gap-3 overflow-hidden',
				dragDisabled && !editButtonActive ? 'md:grid-cols-2' : ''
			]}
			use:dndzone={{ items: displayedGoals, dragDisabled: dragDisabled || saving }}
			onconsider={handleDndConsider}
			onfinalize={handleDndFinalize}
		>
			{#each displayedGoals as goal (goal.id)}
				<GoalBoxComponent
					{goal}
					allGoals={editableGoals}
					onEdit={(fields) => editGoal(goal.id, fields)}
					currentlyEditing={editButtonActive}
					priority={data.priorities.find((p) => p.goalId === goal.id)}
				/>
			{/each}
		</div>
		<!-- Inside the dndzone it became a droppable item: dragging the "+ New
		Goal" card appended a broken goal instead of opening the editor. -->
		<NewGoalBoxComponent
			{goals}
			bind:creating={creatingGoal}
			disabled={editButtonActive || saving}
			onstart={() => (dragDisabled = true)}
		/>
		{#if inactiveGoals.length > 0}
			<h2 class="mt-8 text-2xl font-bold">Inactive Goals</h2>
			<div
				role="list"
				id="inactive-goals-list-container"
				class={['mt-3 grid gap-3 overflow-hidden', editButtonActive ? '' : 'md:grid-cols-2']}
			>
				{#each inactiveGoals as goal (goal.id)}
					<GoalBoxComponent {goal} currentlyEditing={editButtonActive} isInactiveGoal={true} />
				{/each}
			</div>
		{/if}
	</fieldset>
</div>
