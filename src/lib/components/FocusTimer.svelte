<script module lang="ts">
	import type { Snippet } from 'svelte';
	import type { TimerSession } from '#lib/stores/focus-timer.svelte.js';

	export type WorkPicker = Snippet<
		[getValue: () => number | null, setValue: (id: number | null) => void, placeholder: string]
	>;

	type FocusControls = {
		settingsButton: Snippet;
		workPicker: WorkPicker;
		activeControls: Snippet<[session: TimerSession, compact: boolean]>;
	};
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { modalDialog } from '#lib/attachments/modal-dialog.js';
	import {
		timerLabels as kindLabel,
		timerSettings as settings,
		type FocusTimerState,
		type TimerMode
	} from '#lib/stores/focus-timer.svelte.js';
	import { IsMounted } from 'runed';
	import { FOCUS_DEFAULTS, formatClock, formatSessionEndTime } from '#lib/focus.js';
	import { appTimeZone } from '#lib/stores/timezone.svelte.js';
	import Timer from 'virtual:icons/lucide/timer';
	import Coffee from 'virtual:icons/lucide/coffee';
	import Hourglass from 'virtual:icons/lucide/hourglass';
	import Pause from 'virtual:icons/lucide/pause';
	import Play from 'virtual:icons/lucide/play';
	import Settings from 'virtual:icons/lucide/settings';
	import SkipForward from 'virtual:icons/lucide/skip-forward';
	import Square from 'virtual:icons/lucide/square';
	import X from 'virtual:icons/lucide/x';

	let {
		timer,
		today,
		inline = false,
		focus
	}: {
		timer: FocusTimerState;
		today: boolean;
		inline?: boolean;
		focus?: Snippet<[FocusControls]>;
	} = $props();

	let {
		active,
		details: timerState,
		pending,
		mode,
		preferences,
		completion,
		remaining,
		workMinutes,
		breakMinutes,
		startLabel,
		breakLabel,
		breakSuggested,
		error,
		loadError
	} = $derived(timer);
	const mounted = new IsMounted();
	const kindIcon = { pomodoro: Timer, hourglass: Hourglass, break: Coffee };
	let TimerIcon = $derived(kindIcon[active?.kind ?? mode]);
	let firstIntentionId = $derived(timerState?.intentions[0]?.id ?? null);
	let planSelection = $derived(timer.selectedIntentionId(false));
	let planIntention = $derived(timerState?.intentions.find(({ id }) => id === planSelection));
	let planStartTarget = $derived(
		planIntention ? `Work on ${planIntention.text} · ${planIntention.goalTitle}` : 'Unassigned work'
	);
	let endTimeLabel = $derived(
		mounted.current ? formatSessionEndTime(active, appTimeZone.current) : ''
	);
	const headingId = $props.id();

	let showSettingsModal = $state(false);
	let draftSettings = $state({
		mode: FOCUS_DEFAULTS.defaultMode as TimerMode,
		selection: undefined as number | null | undefined,
		preferences: { ...FOCUS_DEFAULTS }
	});
	let originalPreferences = { ...FOCUS_DEFAULTS };
	let showCancelModal = $state(false);
	let cancelTarget: { id: string; revision: number } | null = null;

	$effect(() => {
		const current = { ...preferences };
		untrack(() => {
			if (!showSettingsModal) return;
			for (const { key } of settings) {
				if (draftSettings.preferences[key] === originalPreferences[key]) {
					draftSettings.preferences[key] = current[key];
				}
			}
			if (draftSettings.preferences.soundEnabled === originalPreferences.soundEnabled) {
				draftSettings.preferences.soundEnabled = current.soundEnabled;
			}
			if (draftSettings.mode === originalPreferences.defaultMode) {
				draftSettings.mode = current.defaultMode;
			}
			originalPreferences = current;
		});
	});

	function openSettings() {
		if (pending) return;
		originalPreferences = { ...preferences };
		draftSettings = { mode, selection: timer.selections.plan, preferences: { ...preferences } };
		showSettingsModal = true;
	}

	function applySettings(event: SubmitEvent) {
		event.preventDefault();
		const nextSelection = draftSettings.selection;
		timer.selections.plan =
			nextSelection != null && !timerState?.intentions.some(({ id }) => id === nextSelection)
				? undefined
				: nextSelection;
		const nextPreferences = {
			...draftSettings.preferences,
			defaultMode: draftSettings.mode
		};
		showSettingsModal = false;
		void timer.savePreferences(nextPreferences);
	}

	function start(kind: TimerMode | 'break', minutes: number) {
		void timer.start(kind, minutes, kind === 'break' ? null : (planIntention?.id ?? null));
	}

	function askToCancel() {
		if (!active) return;
		cancelTarget = { id: active.id, revision: active.revision };
		showCancelModal = true;
	}
	function confirmCancel() {
		const target = cancelTarget;
		showCancelModal = false;
		// A timer finishing or another device starting one while the dialog was
		// open must never make this button cancel that newer session.
		if (target && active?.id === target.id && active.revision === target.revision)
			void timer.control('cancel', active);
	}
</script>

{#snippet settingsButton()}
	<button
		type="button"
		class={
			focus ? 'btn min-h-11 rounded-lg border-transparent btn-soft' : 'btn btn-square btn-ghost'
		}
		aria-label={focus ? undefined : 'Timer settings'}
		title={focus ? undefined : 'Timer settings'}
		disabled={pending}
		onclick={openSettings}
	>
		<Settings class={focus ? 'size-4' : 'size-5'} aria-hidden="true" />
		{#if focus}Timer settings{/if}
	</button>
{/snippet}

{#snippet workPicker(
	getValue: () => number | null,
	setValue: (id: number | null) => void,
	placeholder: string
)}
	<label class="flex min-w-0 flex-col gap-1.5 text-sm">
		Work on
		<select
			class="min-h-11 w-full min-w-0 rounded-field border border-base-content/30 bg-base-100 px-3"
			bind:value={getValue, setValue}
			disabled={pending}
		>
			<option value={null}>{placeholder}</option>
			{#each timerState?.intentions ?? [] as intention (intention.id)}
				<option value={intention.id}>{intention.text} · {intention.goalTitle}</option>
			{/each}
		</select>
	</label>
{/snippet}

{#snippet activeControls(session: TimerSession, compact: boolean)}
	{const paused = $derived(session.status === 'paused')}
	{const PauseIcon = $derived(paused ? Play : Pause)}
	{const controlClass = (primary: boolean) =>
		compact
			? 'btn btn-square btn-ghost'
			: primary
				? 'btn min-h-11 rounded-lg btn-primary'
				: 'btn min-h-11 rounded-lg border-transparent btn-soft'}
	{#if session.kind === 'hourglass'}
		<button
			type="button"
			class={controlClass(paused)}
			title={paused ? 'Resume' : 'Pause'}
			disabled={pending}
			onclick={() => timer.control(paused ? 'resume' : 'pause')}
		>
			<PauseIcon class="size-4" aria-hidden="true" />
			<span class={{ 'sr-only': compact }}>{paused ? 'Resume' : 'Pause'}</span>
		</button>
		<button
			type="button"
			class={controlClass(!paused)}
			title="Save & stop"
			disabled={pending}
			onclick={() => timer.control('stop')}
		>
			<Square class="size-4" aria-hidden="true" />
			<span class={{ 'sr-only': compact }}>Save & stop</span>
		</button>
		{#if !compact}
			<button
				type="button"
				class="btn min-h-11 rounded-lg border-transparent btn-soft tabular-nums"
				aria-label="Remove 5 minutes"
				disabled={pending}
				onclick={() => timer.adjust(-5)}
			>
				−5m
			</button>
			<button
				type="button"
				class="btn min-h-11 rounded-lg border-transparent btn-soft tabular-nums"
				aria-label="Add 5 minutes"
				disabled={pending}
				onclick={() => timer.adjust(5)}
			>
				+5m
			</button>
		{/if}
	{:else}
		{const pomodoro = $derived(session.kind === 'pomodoro')}
		{const StopIcon = $derived(pomodoro ? X : SkipForward)}
		{const label = $derived(pomodoro ? 'Cancel Pomodoro' : 'Skip break')}
		<button
			type="button"
			class={
				compact ? 'btn btn-square btn-ghost' : 'btn min-h-11 rounded-lg border-transparent btn-soft'
			}
			title={label}
			disabled={pending}
			onclick={() => (pomodoro ? askToCancel() : timer.control('cancel'))}
		>
			<StopIcon class="size-4" aria-hidden="true" />
			<span class={{ 'sr-only': compact }}>{label}</span>
		</button>
	{/if}
{/snippet}

{#if today || active}
	<section
		aria-labelledby={headingId}
		class={
			focus ? 'mx-auto max-w-xl pb-6' : inline ? 'min-w-0 max-w-full' : 'mb-3 min-w-0 max-w-full'
		}
	>
		<h2 id={headingId} class="sr-only">{active ? kindLabel[active.kind] : 'Focus timer'}</h2>
		{#if focus}
			{@render focus({ settingsButton, workPicker, activeControls })}
		{:else}
			<div class="flex min-w-0 items-center justify-end gap-x-2.5 gap-y-1.5 max-[520px]:flex-wrap">
				{#if active?.intentionText}
					<p
						class="max-w-40 min-w-0 truncate text-sm text-base-content/75 sm:max-w-56"
						title={active.intentionText}
					>
						{active.intentionText}
					</p>
				{:else if timerState && !active}
					<div
						class="flex max-w-48 min-w-0 flex-col items-end text-right text-xs text-base-content/75 sm:max-w-64 sm:text-sm {inline
							? 'max-[520px]:hidden'
							: 'max-[520px]:max-w-full max-[520px]:basis-full max-[520px]:items-start max-[520px]:text-left'}"
					>
						<p id="{headingId}-work-target" class="max-w-full truncate" title={planStartTarget}>
							{planStartTarget}
						</p>
						{#if completion}<p class="text-xs text-base-content/60">{completion}</p>{/if}
					</div>
				{/if}
				<div
					class="flex shrink-0 items-center gap-0.5 rounded-xl border border-base-300 bg-base-200/50 p-0.5"
				>
					<a
						href="/today?view=focus"
						class="flex h-9 items-center gap-1.5 rounded-lg px-2 hover:bg-base-200"
						aria-label="Open Focus timer"
						title="Open Focus timer"
					>
						<TimerIcon
							class="size-4 shrink-0 {active?.status === 'running' ? 'text-primary' : ''}"
							aria-hidden="true"
						/>
						{#if active}
							<span
								role="timer"
								aria-label="Time remaining"
								class="text-sm font-semibold text-base-content tabular-nums"
							>
								{formatClock(remaining)}
							</span>
							{#if endTimeLabel}
								<span
									class="hidden text-xs font-normal text-base-content/60 tabular-nums sm:inline"
								>
									til {endTimeLabel}
								</span>
							{/if}
						{:else}
							<span class="text-sm font-semibold tabular-nums">
								{timerState ? formatClock(workMinutes * 60) : '–:––'}
							</span>
						{/if}
					</a>
					{#if active}
						{@render activeControls(active, true)}
					{:else if timerState}
						<button
							type="button"
							class="btn btn-square btn-sm {breakSuggested ? 'btn-ghost' : 'btn-primary'}"
							aria-label={startLabel}
							aria-describedby="{headingId}-work-target"
							title={startLabel}
							disabled={pending}
							onclick={() => start(mode, workMinutes)}
						>
							<Play class="size-4" aria-hidden="true" />
						</button>
						{#if breakSuggested}
							<button
								type="button"
								class="btn btn-square btn-primary btn-sm"
								aria-label={breakLabel}
								title={breakLabel}
								disabled={pending}
								onclick={() => start('break', breakMinutes)}
							>
								<Coffee class="size-4" aria-hidden="true" />
							</button>
						{/if}
						{@render settingsButton()}
					{/if}
				</div>
			</div>
		{/if}
		{#if error}<p role="alert" class="mt-2 text-sm text-error">{error}</p>{/if}
		{#if loadError}
			<p role="alert" class="mt-2 text-sm">
				{loadError}
				<button
					type="button"
					class="underline"
					disabled={pending}
					onclick={() => void timer.refresh()}
				>
					Retry timer sync
				</button>
			</p>
		{/if}
	</section>
{/if}

<dialog
	{@attach modalDialog(() => showSettingsModal, { restoreFocus: true })}
	class="modal"
	closedby="any"
	aria-labelledby="{headingId}-settings"
	onclose={() => (showSettingsModal = false)}
>
	<form
		class="modal-box space-y-4 border border-base-300 bg-base-100 shadow-xl"
		onsubmit={applySettings}
	>
		<h2 id="{headingId}-settings" class="text-lg font-bold">Timer settings</h2>
		<label class="flex flex-col gap-1.5 text-sm">
			Mode
			<select
				class="min-h-10 rounded-lg border border-base-300 bg-base-100 px-2"
				bind:value={draftSettings.mode}
			>
				<option value="pomodoro">Pomodoro</option>
				<option value="hourglass">Hourglass</option>
			</select>
		</label>
		{#if !focus}
			{@render workPicker(
				() => (draftSettings.selection === undefined ? firstIntentionId : draftSettings.selection),
				(value) => (draftSettings.selection = value),
				'Unassigned'
			)}
		{/if}
		<fieldset class="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-base-300">
			<legend class="mb-2 pe-2 text-sm font-medium">Durations</legend>
			{#each settings as { key, label, max } (key)}
				<label class="flex min-w-0 flex-col gap-1 text-sm">
					{label}
					<input
						type="number"
						class="input w-full input-sm"
						min="1"
						{max}
						step="1"
						bind:value={draftSettings.preferences[key]}
						required
					/>
				</label>
			{/each}
		</fieldset>
		<label class="flex cursor-pointer items-center gap-2 text-sm">
			<input
				type="checkbox"
				class="checkbox rounded-xs checkbox-sm"
				bind:checked={draftSettings.preferences.soundEnabled}
			/>
			Sound on completion
		</label>
		<div class="modal-action">
			<button type="button" class="btn btn-ghost" onclick={() => (showSettingsModal = false)}>
				Cancel
			</button>
			<button type="submit" class="btn btn-primary">Apply</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1" aria-hidden="true">close</button>
	</form>
</dialog>
<dialog
	{@attach modalDialog(() => showCancelModal, { restoreFocus: true })}
	class="modal"
	closedby="any"
	aria-labelledby="{headingId}-cancel"
	onclose={() => (showCancelModal = false)}
>
	<div class="modal-box">
		<h2 id="{headingId}-cancel" class="text-lg font-bold">Cancel this Pomodoro?</h2>
		<p class="mt-2">
			This unfinished block won't count as a completed Pomodoro. Your intention will stay as it is.
		</p>
		<div class="modal-action">
			<button type="button" class="btn" onclick={() => (showCancelModal = false)}>
				Keep working
			</button>
			<button type="button" class="btn btn-error" onclick={confirmCancel}>Cancel Pomodoro</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1" aria-hidden="true">close</button>
	</form>
</dialog>
