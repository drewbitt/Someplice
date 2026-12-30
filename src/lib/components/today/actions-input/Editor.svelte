<script lang="ts">
	import { onMount } from 'svelte';
	import './Editor.css';

	let {
		highlight,
		value = $bindable(),
		ariaLabel = 'Daily intentions',
		autofocus = true,
		ariaInvalid = false,
		ariaDescribedBy,
		onSubmitShortcut
	}: {
		highlight: (value: string) => string;
		value: string;
		ariaLabel?: string;
		autofocus?: boolean;
		ariaInvalid?: boolean;
		ariaDescribedBy?: string;
		onSubmitShortcut?: () => void;
	} = $props();

	let input: HTMLTextAreaElement;
	// During IME composition the value updates are intermediate; rewriting the
	// overlay's innerHTML mid-composition corrupts the pending text.
	let composing = $state(false);

	$effect(() => {
		if (input && input.previousElementSibling && !composing) {
			const highlighted = highlight(value);
			input.previousElementSibling.innerHTML = highlighted;
		}
	});

	onMount(() => {
		if (autofocus) input.focus();
	});

	export function focus() {
		input?.focus();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (!onSubmitShortcut) return;
		// Guard IME composition so confirming a candidate with Enter never submits.
		if (event.isComposing || event.keyCode === 229) return;
		if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
			event.preventDefault();
			onSubmitShortcut();
		}
	}

	// The highlight pre doesn't scroll on its own — mirror the textarea's
	// scrollTop or the overlay text drifts out of view past ~7 lines.
	function handleScroll(event: Event) {
		const textarea = event.currentTarget as HTMLTextAreaElement;
		const pre = textarea.previousElementSibling as HTMLElement | null;
		if (pre) pre.scrollTop = textarea.scrollTop;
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
		if (/^\d $/.test(line)) {
			value =
				textarea.value.slice(0, lineStart) +
				line.replace(/(\d) $/, '$1) ') +
				textarea.value.slice(lineEnd);
			textarea.value = value;
			textarea.setSelectionRange(caret + 1, caret + 1);
		}
	}
</script>

<div class="goal__editor text-base-content">
	<pre class="goal__editor__pre" aria-hidden="true"></pre>
	<textarea
		class="goal__editor__textarea rounded-field border border-base-content caret-base-content transition duration-200 ease-in-out"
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
		oncompositionstart={() => (composing = true)}
		oncompositionend={() => (composing = false)}
	></textarea>
</div>
