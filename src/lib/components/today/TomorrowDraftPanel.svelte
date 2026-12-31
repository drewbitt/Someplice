<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { orpc } from '#lib/orpc/client.js';
	import type { DraftRow } from '#lib/orpc/routes/drafts.js';
	import type { Goal } from '#lib/orpc/types.js';
	import { appLogger } from '#lib/utils/app-logger.js';
	import {
		appendDraftLine,
		formatDraftsAsText,
		parseIntentionDraft
	} from '#lib/utils/intentions-parser.js';
	import CircleX from 'virtual:icons/lucide/x-circle';
	import Editor from './actions-input/Editor.svelte';
	import GoalBadges from './GoalBadges.svelte';

	let {
		drafts,
		goals,
		tomorrowWeekday,
		onHide
	}: {
		drafts: DraftRow[];
		goals: Goal[];
		tomorrowWeekday: string;
		onHide: () => void;
	} = $props();

	const errorId = $props.id();
	const savedDraftText = $derived(formatDraftsAsText(drafts, goals));
	const archivedDrafts = $derived.by(() => {
		const activeGoalIds = new Set(
			goals.filter((g) => g.active === 1 && g.orderNumber > 0 && g.id !== null).map((g) => g.id!)
		);
		return drafts.filter((d) => !activeGoalIds.has(d.goalId));
	});
	const archivedDraftCount = $derived(archivedDrafts.length);

	let pendingSaved = $state.raw<{ drafts: DraftRow[]; text: string } | null>(null);
	const effectiveSavedText = $derived(
		pendingSaved && pendingSaved.drafts === drafts ? pendingSaved.text : savedDraftText
	);
	let dirtyText = $state<string | null>(null);
	const draftText = $derived(dirtyText ?? effectiveSavedText);
	let editorRef = $state<ReturnType<typeof Editor>>();
	let errorMessage = $state('');
	let feedback = $state('');
	let saving = $state(false);

	const insertGoalPrefix = (goal: Goal) => {
		dirtyText = appendDraftLine(draftText, `${goal.orderNumber}) `);
		void editorRef?.focusToEnd();
	};

	const handleSave = async () => {
		if (saving) return;
		feedback = '';
		const { rows, valid } = parseIntentionDraft(draftText, goals, 0, '');
		if (!valid) {
			errorMessage =
				'Please check that your draft intentions are formatted correctly and have valid goal numbers.';
			return;
		}
		const activeItems = rows.map((row, idx) => ({
			goalId: row.goalId,
			orderNumber: idx + 1,
			text: row.text,
			subIntentionQualifier: row.subIntentionQualifier
		}));
		const preservedItems = archivedDrafts.map((draft, idx) => ({
			goalId: draft.goalId,
			orderNumber: activeItems.length + idx + 1,
			text: draft.text,
			subIntentionQualifier: draft.subIntentionQualifier
		}));
		const items = [...activeItems, ...preservedItems];
		if (items.length > 50) {
			errorMessage = 'You can save up to 50 draft intentions.';
			return;
		}
		errorMessage = '';
		saving = true;
		try {
			await orpc().drafts.replaceAll({ items });
			pendingSaved = { drafts, text: formatDraftsAsText(activeItems, goals) };
			dirtyText = null;
			feedback =
				activeItems.length === 0
					? preservedItems.length > 0
						? 'Active draft intentions cleared; archived drafts kept.'
						: 'Tomorrow draft cleared.'
					: 'Draft saved for tomorrow.';
			await invalidate('app:today');
		} catch (error) {
			appLogger.error('Error saving tomorrow draft', error);
			errorMessage = 'Failed to save draft for tomorrow.';
		} finally {
			saving = false;
		}
	};

	const handleClear = async () => {
		if (saving) return;
		errorMessage = '';
		feedback = '';
		saving = true;
		try {
			await orpc().drafts.clear();
			pendingSaved = { drafts, text: '' };
			dirtyText = null;
			feedback = 'Tomorrow draft cleared.';
			await invalidate('app:today');
		} catch (error) {
			appLogger.error('Error clearing tomorrow draft', error);
			errorMessage = 'Failed to clear draft for tomorrow.';
		} finally {
			saving = false;
		}
	};
</script>

<section
	aria-label="Draft intentions for tomorrow"
	class="flex w-full flex-col gap-3 rounded-xl border border-base-300 bg-base-200/40 p-3.5"
>
	<div class="flex items-start justify-between gap-2">
		<div class="flex min-w-0 flex-col gap-0.5">
			<h3 class="text-base font-semibold">Draft for tomorrow ({tomorrowWeekday})</h3>
			<p class="text-xs text-base-content/70">
				Prefills tomorrow's intentions box — won't auto-commit.
			</p>
			{#if archivedDraftCount > 0}
				<p class="text-xs text-warning">
					{archivedDraftCount} saved draft{' '}{archivedDraftCount === 1
						? 'item references'
						: 'items reference'}{' an archived goal and '}{archivedDraftCount === 1 ? 'is' : 'are'}{
						' hidden here.'
					}
				</p>
			{/if}
		</div>
		<button type="button" class="btn shrink-0 btn-ghost btn-sm" onclick={onHide}>Hide</button>
	</div>
	<GoalBadges {goals} label="Insert goal prefix" onSelect={insertGoalPrefix} />
	{#if errorMessage}
		<div id={errorId} role="alert" class="alert border-error alert-error">
			<CircleX class="size-5 shrink-0 stroke-current" aria-hidden="true" />
			<span>{errorMessage}</span>
		</div>
	{/if}
	<Editor
		bind:this={editorRef}
		{goals}
		bind:value={() => draftText, (next) => (dirtyText = next)}
		ariaLabel="Draft intentions for tomorrow"
		autofocus={true}
		ariaInvalid={Boolean(errorMessage)}
		ariaDescribedBy={errorMessage ? errorId : undefined}
		onSubmitShortcut={handleSave}
	/>
	<div class="flex flex-wrap items-center gap-2">
		<button type="button" class="btn btn-primary btn-sm" disabled={saving} onclick={handleSave}>
			Save draft
		</button>
		<button
			type="button"
			class="btn btn-ghost btn-sm"
			disabled={saving || (drafts.length === 0 && !draftText.trim())}
			onclick={handleClear}
		>
			Clear draft
		</button>
		<span role="status" class="text-sm text-base-content/70">{feedback}</span>
	</div>
</section>
