<script lang="ts">
	import type { Goal } from '#lib/orpc/types.js';
	import Editor from './actions-input/Editor.svelte';
	import { todaysIntentions } from '#lib/stores/todaysIntentions.js';
	import { highlightIntentions } from '#lib/utils/intentions-parser.js';

	let {
		goals,
		intentionsString = $bindable(),
		onSubmitShortcut
	}: {
		goals: Goal[];
		intentionsString: string;
		onSubmitShortcut?: () => void;
	} = $props();

	let editorRef = $state<ReturnType<typeof Editor>>();

	$effect(() => {
		todaysIntentions.current = intentionsString;
	});

	const highlight = (value: string) => highlightIntentions(value, goals);

	export function focus() {
		editorRef?.focus();
	}
</script>

<div class="flex w-full flex-col gap-2">
	<Editor bind:this={editorRef} {highlight} bind:value={intentionsString} {onSubmitShortcut} />
</div>
