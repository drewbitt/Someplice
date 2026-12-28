<script lang="ts">
	import type { Goal, Intention } from '#lib/orpc/types.js';
	import Editor from './actions-input/Editor.svelte';
	import NotDonesPanel from './NotDonesPanel.svelte';
	import { todaysIntentions } from '#lib/stores/todaysIntentions.js';
	import { highlightIntentions } from '#lib/utils/intentions-parser.js';

	let {
		goals,
		today,
		recentIntentions,
		plannedIntentions,
		intentionsString = $bindable()
	}: {
		goals: Goal[];
		today: string;
		recentIntentions: Intention[];
		plannedIntentions: Intention[];
		intentionsString: string;
	} = $props();

	$effect(() => {
		todaysIntentions.current = intentionsString;
	});

	const highlight = (value: string) => highlightIntentions(value, goals);
	const appendIntentionLine = (line: string) => {
		intentionsString = intentionsString.trim() ? `${intentionsString.trimEnd()}\n${line}` : line;
	};
</script>

<div class="flex w-full flex-col gap-2 sm:w-4/5">
	{#key today}
		<NotDonesPanel
			{goals}
			{today}
			{recentIntentions}
			{plannedIntentions}
			onImport={appendIntentionLine}
		/>
	{/key}
	<Editor {highlight} bind:value={intentionsString} />
</div>
