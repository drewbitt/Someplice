<script lang="ts">
	import type { Goal } from '#lib/orpc/types.js';
	import Editor from './actions-input/Editor.svelte';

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

	export function focus() {
		editorRef?.focus();
	}

	export function focusToEnd() {
		return editorRef?.focusToEnd();
	}
</script>

<div class="flex w-full flex-col gap-2">
	<Editor bind:this={editorRef} {goals} bind:value={intentionsString} {onSubmitShortcut} />
</div>
