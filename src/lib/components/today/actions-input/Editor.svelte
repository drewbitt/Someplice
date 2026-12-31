<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { Goal } from '#lib/orpc/types.js';
	import { tokenizeIntentions } from '#lib/utils/intentions-parser.js';
	import { isComposingEvent } from '#lib/utils/keyboard.js';
	import './Editor.css';

	let {
		goals,
		highlight,
		value = $bindable(),
		ariaLabel = 'Daily intentions',
		autofocus = true,
		ariaInvalid = false,
		ariaDescribedBy,
		onSubmitShortcut
	}: {
		goals?: Goal[];
		highlight?: (value: string) => string;
		value: string;
		ariaLabel?: string;
		autofocus?: boolean;
		ariaInvalid?: boolean;
		ariaDescribedBy?: string;
		onSubmitShortcut?: () => void;
	} = $props();

	let input: HTMLTextAreaElement;
	let preEl = $state<HTMLPreElement>();
	// During IME composition the value updates are intermediate; freezing the
	// rendered overlay avoids disrupting pending composition text.
	let composing = $state(false);
	let frozenValue = $state<string | null>(null);
	const displayValue = $derived(frozenValue ?? value);
	const tokens = $derived(goals ? tokenizeIntentions(displayValue, goals) : []);

	$effect(() => {
		if (!goals && highlight && preEl && !composing) {
			preEl.innerHTML = highlight(value);
		}
	});

	onMount(() => {
		if (autofocus) input.focus();
	});

	export function focus() {
		input?.focus();
	}

	export async function focusToEnd() {
		await tick();
		if (!input) return;
		input.focus();
		const end = input.value.length;
		input.setSelectionRange(end, end);
	}

	function handleKeydown(event: KeyboardEvent) {
		if (!onSubmitShortcut) return;
		// Guard IME composition so confirming a candidate with Enter never submits.
		if (isComposingEvent(event)) return;
		if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
			event.preventDefault();
			onSubmitShortcut();
		}
	}

	// The highlight pre doesn't scroll on its own — mirror the textarea's
	// scrollTop or the overlay text drifts out of view past ~7 lines.
	function handleScroll(event: Event) {
		const textarea = event.currentTarget as HTMLTextAreaElement;
		if (preEl) preEl.scrollTop = textarea.scrollTop;
	}

	function handleInput(event: Event) {
		const textarea = event.target as HTMLTextAreaElement;
		// Expand "N " only on the caret's own line: a first-match replace would
		// rewrite an earlier "N " line instead (e.g. "1) read 2" -> "1) read 2)").
		const caret = textarea.selectionStart;
		const lineStart = textarea.value.lastIndexOf('\n', caret - 1) + 1;
		const nextBreak = textarea.value.indexOf('\n', caret);
		const lineEnd = nextBreak === -1 ? textarea.value.length : nextBreak;
		const line = textarea.value.slice(lineStart, lineEnd);
		if (/^[1-9] $/.test(line)) {
			value =
				textarea.value.slice(0, lineStart) +
				line.replace(/^([1-9]) $/, '$1) ') +
				textarea.value.slice(lineEnd);
			textarea.value = value;
			textarea.setSelectionRange(caret + 1, caret + 1);
		}
	}
</script>

<div class="goal__editor text-base-content">
	<pre
		bind:this={preEl}
		class="goal__editor__pre"
		aria-hidden="true"
	>{#if goals}{#each tokens as token, i (i)}{#if i > 0}{'\n'}{/if}{#if token.kind === 'goal'}<span class="goal__editor__span goal-text" style:--goal-color={token.color}>{token.text}</span>{:else if token.kind === 'unknown'}<span class="border-b-2 border-dashed border-blue-600">{token.text}</span>{:else}{token.text}{/if}{/each}{#if displayValue.endsWith('\n')}{' '}{/if}{/if}</pre>
	<textarea
		class="goal__editor__textarea rounded-field border-2 border-base-content/30 caret-base-content transition duration-200 ease-in-out focus:border-primary"
		aria-label={ariaLabel}
		aria-invalid={ariaInvalid}
		aria-describedby={ariaDescribedBy}
		spellcheck="false"
		bind:this={input}
		bind:value
		tabindex="0"
		onkeydown={handleKeydown}
		oninput={handleInput}
		onscroll={handleScroll}
		oncompositionstart={() => {
			composing = true;
			frozenValue = value;
		}}
		oncompositionend={() => {
			composing = false;
			frozenValue = null;
		}}
	></textarea>
</div>
