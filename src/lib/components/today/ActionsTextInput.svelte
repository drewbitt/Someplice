<script lang="ts">
	import type { Goal, Intention } from '#lib/orpc/types.js';
	import Editor from './actions-input/Editor.svelte';
	import NotDonesPanel from './NotDonesPanel.svelte';
	import { todaysIntentions } from '#lib/stores/todaysIntentions.js';
	import { classifyHighlightLine } from '#lib/utils/intentions-parser.js';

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

	// Everything interpolated below lands in an innerHTML write, so escape
	// text content and only allow injection-proof CSS color forms inline.
	const escapeHtml = (text: string) =>
		text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
	const SAFE_CSS_COLOR = /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]+$|^[a-zA-Z]+\([^"'<>;{}\\]{1,64}\)$/;

	const highlight = (value: string) => {
		const lines = value.split('\n');
		const highlightedLines = lines.map((line) => {
			const escaped = escapeHtml(line);
			const result = classifyHighlightLine(line, goals);
			if (result.kind === 'goal') {
				const style = SAFE_CSS_COLOR.test(result.goal.color)
					? ` style="--goal-color: ${result.goal.color}"`
					: '';
				return `<span class="goal__editor__span goal-text"${style}>${escaped}</span>`;
			}
			if (result.kind === 'unknown') {
				return `<span class="border-b-2 border-dashed border-blue-600">${escaped}</span>`;
			}
			return escaped;
		});
		return highlightedLines.join('\n');
	};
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
