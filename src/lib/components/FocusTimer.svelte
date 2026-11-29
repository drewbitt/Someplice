<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { onMount, tick, untrack } from 'svelte';
	import { trpc } from '#lib/trpc/client.js';
	import type { RouterOutputs, RouterInputs } from '#lib/trpc/router.js';
	import {
		createSessionId,
		elapsedSeconds,
		FOCUS_DEFAULTS,
		formatClock,
		MAX_FOCUS_MINUTES,
		MAX_POMODOROS_PER_LONG_BREAK,
		type FocusCredits
	} from '#lib/focus.js';
	import Timer from 'virtual:icons/lucide/timer';

	let {
		today = false,
		focusView = false,
		refreshKey = null,
		credits = $bindable()
	}: {
		today?: boolean;
		focusView?: boolean;
		refreshKey?: unknown;
		credits?: FocusCredits;
	} = $props();
	type Snapshot = RouterOutputs['focus']['state'];
	type StartInput = RouterInputs['focus']['start'];
	type Session = NonNullable<Snapshot['active']>;
	const settings = [
		{ key: 'workMinutes', label: 'Pomodoro minutes', max: MAX_FOCUS_MINUTES },
		{ key: 'hourglassMinutes', label: 'Hourglass minutes', max: MAX_FOCUS_MINUTES },
		{ key: 'shortBreakMinutes', label: 'Short break minutes', max: MAX_FOCUS_MINUTES },
		{ key: 'longBreakMinutes', label: 'Long break minutes', max: MAX_FOCUS_MINUTES },
		{ key: 'longBreakEvery', label: 'Pomodoros per long break', max: MAX_POMODOROS_PER_LONG_BREAK }
	] as const;
	let timerState = $state<Snapshot | null>(null);
	let preferences = $state({ ...FOCUS_DEFAULTS });
	let mode = $state<'pomodoro' | 'hourglass'>('pomodoro');
	let selection = $state<string | null>(null);
	let focusSelection = $state('');
	let focusHeading = $state<HTMLHeadingElement>();
	let pending = $state(false);
	let loadError = $state('');
	let error = $state('');
	let clock = $state(0);
	let offset = $state(0);
	let announcement = $state('');
	let cancelDialog: HTMLDialogElement;
	let cancelTarget: { id: string; revision: number } | null = null;
	let assignmentDialog: HTMLDialogElement;
	let assignmentTarget: Session | null = null;
	let assignmentIntentions = $state<Snapshot['creditIntentions']>([]);
	let attribution = $state('');
	let assignmentError = $state('');
	let fetching = false;
	let generation = 0;
	let retryStart: StartInput | null = null;
	const headingId = $props.id();
	let active = $derived(timerState?.active);
	let remaining = $derived(
		active ? active.plannedSeconds - elapsedSeconds(active, clock + offset) : 0
	);
	let selectedId = $derived(
		focusView ? focusSelection : (selection ?? String(timerState?.intentions[0]?.id ?? ''))
	);
	let chosenIntention = $derived(
		timerState?.intentions.find(({ id }) => String(id) === focusSelection)
	);
	let last = $derived(timerState?.latest);
	let justFinished = $derived(
		!active && last?.status === 'completed' && last.day === timerState?.day
	);
	let breakSuggested = $derived(justFinished && last?.kind !== 'break');
	let workMinutes = $derived(
		mode === 'pomodoro' ? preferences.workMinutes : preferences.hourglassMinutes
	);
	let longBreakDue = $derived(
		breakSuggested &&
			last?.kind === 'pomodoro' &&
			(timerState?.totals.pomodoros ?? 0) > 0 &&
			(timerState?.totals.pomodoros ?? 0) % preferences.longBreakEvery === 0
	);
	let breakMinutes = $derived(
		longBreakDue ? preferences.longBreakMinutes : preferences.shortBreakMinutes
	);
	let previewMinutes = $derived(breakSuggested ? breakMinutes : workMinutes);

	function accept(next: Snapshot) {
		const previous = timerState?.active;
		if (previous && !next.active && next.latest?.id === previous.id) {
			announcement =
				next.latest.status === 'completed'
					? previous.kind === 'hourglass'
						? 'Hourglass time saved.'
						: `${previous.kind === 'break' ? 'Break' : 'Pomodoro'} complete.`
					: previous.kind === 'break'
						? 'Break skipped.'
						: 'Pomodoro cancelled.';
		}
		for (const { key } of settings) {
			if (!timerState || preferences[key] === timerState.preferences[key]) {
				preferences[key] = next.preferences[key];
			}
		}
		timerState = next;
		credits = next.credits;
		const available = (id: string) => next.intentions.some((item) => String(item.id) === id);
		if (selection && !next.active && !available(selection)) selection = null;
		if (focusSelection && !available(focusSelection)) focusSelection = '';
		clock = Date.now();
		offset = next.now - clock;
		loadError = '';
	}

	async function refresh() {
		if (fetching || pending) return;
		fetching = true;
		const request = generation;
		try {
			const next = await trpc().focus.state.query();
			if (request === generation) accept(next);
		} catch {
			if (request === generation) loadError = 'Could not sync the timer. Reconnect and retry.';
		} finally {
			fetching = false;
		}
	}

	$effect(() => {
		void refreshKey;
		untrack(() => void refresh());
	});

	onMount(() => {
		const tick = window.setInterval(() => {
			clock = Date.now();
			if (active?.status === 'running' && remaining <= 0) void refresh();
		}, 1000);
		const poll = window.setInterval(() => {
			if (document.visibilityState === 'visible') void refresh();
		}, 5000);
		const onReturn = () => {
			if (document.visibilityState === 'visible') void refresh();
		};
		document.addEventListener('visibilitychange', onReturn);
		window.addEventListener('online', onReturn);
		return () => {
			clearInterval(tick);
			clearInterval(poll);
			document.removeEventListener('visibilitychange', onReturn);
			window.removeEventListener('online', onReturn);
		};
	});

	async function start(kind: StartInput['kind'], minutes: number) {
		if (pending || active || (focusView && kind !== 'break' && !chosenIntention)) return;
		const invalid = settings.find(({ key, max }) => {
			const value = preferences[key];
			return !Number.isInteger(value) || value < 1 || value > max;
		});
		if (invalid) {
			error = `${invalid.label} must be a whole number from 1 to ${invalid.max}.`;
			return;
		}
		const payload = {
			kind,
			minutes,
			intentionId: kind === 'break' || !selectedId ? null : Number(selectedId),
			preferences: { ...preferences }
		};
		// Reuse the request ID when retrying the same start after a lost response.
		const prior = retryStart;
		retryStart =
			prior && JSON.stringify({ ...prior, id: undefined }) === JSON.stringify(payload)
				? prior
				: { ...payload, id: createSessionId() };
		pending = true;
		error = '';
		generation++;
		try {
			accept(await trpc().focus.start.mutate(retryStart));
			retryStart = null;
			announcement = `${kind === 'break' ? 'Break' : kind === 'pomodoro' ? 'Pomodoro' : 'Hourglass'} started.`;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not start timer.';
		} finally {
			pending = false;
			void refresh();
		}
	}

	async function control(action: RouterInputs['focus']['control']['action'], target = active) {
		if (!target || pending) return;
		pending = true;
		error = '';
		generation++;
		try {
			accept(
				await trpc().focus.control.mutate({ id: target.id, revision: target.revision, action })
			);
			if (action === 'pause') announcement = 'Hourglass paused.';
			if (action === 'resume') announcement = 'Hourglass resumed.';
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not update timer.';
		} finally {
			pending = false;
			void refresh();
		}
	}

	async function finishFocus(status: 'done' | 'not_today') {
		const id = chosenIntention?.id;
		if (id == null || pending) return;
		pending = true;
		error = '';
		generation++;
		try {
			if (status === 'done') await trpc().intentions.setCompletion.mutate({ id, completed: true });
			else await trpc().intentions.setStatus.mutate({ ids: [id], status });
			focusSelection = '';
			announcement = status === 'done' ? 'Intention completed.' : 'Intention deferred for today.';
			await tick();
			if (document.activeElement === document.body) focusHeading?.focus();
			void refreshAll().catch(() => {
				error = 'Intention saved. Could not refresh Today.';
			});
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not update the intention.';
		} finally {
			pending = false;
			void refresh();
		}
	}

	function askToCancel() {
		if (!active) return;
		cancelTarget = { id: active.id, revision: active.revision };
		cancelDialog.showModal();
	}
	function confirmCancel() {
		const target = cancelTarget;
		cancelDialog.close();
		// A timer finishing or another device starting one while the dialog was
		// open must never make this button cancel that newer session.
		if (target && active?.id === target.id && active.revision === target.revision)
			void control('cancel');
	}

	function openAssignment(session: Session) {
		assignmentTarget = session;
		assignmentIntentions = timerState?.creditIntentions ?? [];
		attribution = String(session.intentionId ?? '');
		assignmentError = '';
		assignmentDialog.showModal();
	}

	async function saveAssignment() {
		if (!assignmentTarget || pending) return;
		const intentionId = attribution ? Number(attribution) : null;
		const { id, revision } = assignmentTarget;
		pending = true;
		assignmentError = '';
		generation++;
		try {
			accept(await trpc().focus.assign.mutate({ id, revision, intentionId }));
			assignmentDialog.close();
			announcement = intentionId ? 'Focus time assigned.' : 'Focus time unassigned.';
		} catch (cause) {
			assignmentError = cause instanceof Error ? cause.message : 'Could not assign focus time.';
		} finally {
			pending = false;
			void refresh();
		}
	}
</script>

<p role="status" class="sr-only">{announcement}</p>
{#if today || active}
	<section
		aria-labelledby={headingId}
		class="mb-4 rounded-xl border border-base-300 bg-base-200/50 px-3 py-2.5 sm:px-4"
	>
		<div class="flex flex-wrap items-center gap-3">
			<div class="flex min-w-0 flex-1 items-center gap-3">
				<Timer class="size-5 shrink-0" aria-hidden="true" />
				<div class="min-w-0">
					<h2 id={headingId} class="font-semibold">
						{active
							? active.kind === 'break'
								? 'Break'
								: active.kind === 'pomodoro'
									? 'Pomodoro'
									: 'Hourglass'
							: 'Focus timer'}
					</h2>
					{#if active}
						<p class="text-sm break-words text-base-content/75">
							{active.kind === 'break'
								? 'Step away and recharge.'
								: (active.intentionText ?? 'Unassigned session')}{active.status === 'paused'
								? ' · Paused'
								: ''}
						</p>
						{#if timerState && active.day !== timerState.day}<p
								class="text-xs text-base-content/75"
							>
								Started {active.day}
							</p>{/if}
					{:else if timerState && timerState.totals.seconds > 0}
						<p class="text-sm text-base-content/75">
							{timerState.totals.pomodoros}
							{timerState.totals.pomodoros === 1 ? 'Pomodoro' : 'Pomodoros'} · {Math.floor(
								timerState.totals.seconds / 60
							)} min recorded today
						</p>
					{/if}
				</div>
			</div>
			{#if active}
				<span
					role="timer"
					aria-label="Time remaining"
					class="shrink-0 text-2xl font-semibold tabular-nums sm:text-3xl"
				>
					{formatClock(remaining)}
				</span>
				<div class="flex w-full flex-wrap gap-2 sm:w-auto">
					{#if active.kind === 'hourglass'}
						<button
							type="button"
							class="btn btn-sm"
							disabled={pending}
							onclick={() => control(active?.status === 'paused' ? 'resume' : 'pause')}
						>
							{active.status === 'paused' ? 'Resume' : 'Pause'}
						</button>
						<button
							type="button"
							class="btn btn-sm"
							disabled={pending}
							onclick={() => control('stop')}
						>
							Save & stop
						</button>
					{:else if active.kind === 'pomodoro'}
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							disabled={pending}
							onclick={askToCancel}
						>
							Cancel Pomodoro
						</button>
					{:else}
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							disabled={pending}
							onclick={() => control('cancel')}
						>
							Skip break
						</button>
					{/if}
					{#if !today}<a href="/today" class="btn btn-sm">Today</a>{/if}
				</div>
			{:else if today && timerState}
				<span
					class="shrink-0 text-2xl font-semibold text-base-content/75 tabular-nums"
					role="group"
					aria-label={breakSuggested ? 'Suggested break duration' : 'Focus duration'}
				>
					{Number.isFinite(previewMinutes) ? formatClock(previewMinutes * 60) : '–:–'}
				</span>
			{/if}
		</div>
		{#if active}
			<div class="mt-2 h-1 overflow-hidden rounded-full bg-base-300" aria-hidden="true">
				<div
					class="h-full rounded-full {active.kind === 'break' ? 'bg-secondary' : 'bg-primary'}"
					style:width={`${(remaining / active.plannedSeconds) * 100}%`}
				></div>
			</div>
		{/if}
		{#if !timerState}
			<p class="mt-2 text-sm">{loadError ? 'Timer unavailable.' : 'Loading timer…'}</p>
		{:else if today && !active}
			{#if justFinished && last}
				<div class="mt-2 flex flex-wrap items-center gap-x-3 text-sm">
					<p class="font-medium">
						{last.kind === 'break'
							? 'Break complete.'
							: last.kind === 'pomodoro'
								? 'Pomodoro complete.'
								: 'Hourglass time saved.'}
					</p>
					{#if last.kind !== 'break' && (last.intentionText || timerState.creditIntentions.length)}
						{#if last.intentionText}<span class="break-words text-base-content/75">
								{last.intentionText}
							</span>{/if}
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							disabled={pending}
							onclick={() => openAssignment(last)}
						>
							{last.intentionText ? 'Change intention' : 'Assign focus time'}
						</button>
					{/if}
				</div>
			{/if}
			<form
				class="mt-3 flex flex-wrap items-end gap-2"
				onsubmit={(event) => {
					event.preventDefault();
					void start(mode, workMinutes);
				}}
			>
				<label class="flex flex-col gap-1 text-sm">
					Mode
					<select
						class="min-h-10 rounded-lg border border-base-300 bg-base-100 px-2"
						bind:value={mode}
						disabled={pending}
					>
						<option value="pomodoro">Pomodoro</option><option value="hourglass">Hourglass</option>
					</select>
				</label>
				<label class="flex min-w-0 flex-1 basis-40 flex-col gap-1 text-sm sm:basis-64">
					Work on
					<select
						class="min-h-10 w-full min-w-0 rounded-lg border border-base-300 bg-base-100 px-2"
						value={selectedId}
						onchange={(event) => {
							if (focusView) focusSelection = event.currentTarget.value;
							else selection = event.currentTarget.value;
						}}
						disabled={pending}
					>
						<option value="">{focusView ? 'Choose an intention' : 'Unassigned'}</option>
						{#each timerState.intentions as intention (intention.id)}<option
								value={String(intention.id)}
							>
								{intention.text} · {intention.goalTitle}
							</option>{/each}
					</select>
				</label>
				<div class="flex flex-wrap gap-2">
					{#if breakSuggested}{@render takeBreak(true)}{/if}
					<button
						type="submit"
						class="btn min-h-10 px-3 {breakSuggested ? '' : 'btn-primary'}"
						disabled={pending || (focusView && !chosenIntention)}
					>
						Start {mode === 'pomodoro' ? 'Pomodoro' : 'hourglass'} · {workMinutes}m
					</button>
					{#if !breakSuggested}{@render takeBreak(false)}{/if}
				</div>
			</form>
			<details class="mt-2 text-sm">
				<summary class="w-fit rounded-sm py-1">Timer settings</summary>
				<fieldset class="mt-2 flex flex-wrap gap-3" disabled={pending}>
					{#each settings as { key, label, max } (key)}
						<label class="flex flex-col gap-1">
							{label}<input
								class="input w-24 input-sm"
								type="number"
								min="1"
								{max}
								step="1"
								bind:value={preferences[key]}
								required
							/>
						</label>
					{/each}
				</fieldset>
				<p class="mt-2 text-base-content/75">Settings save when you start a timer.</p>
				<button
					type="button"
					class="btn mt-2 btn-ghost btn-sm"
					disabled={pending}
					onclick={() => start('break', preferences.longBreakMinutes)}
				>
					Start long break · {preferences.longBreakMinutes}m
				</button>
			</details>
		{/if}
		{#if today && timerState && timerState.recent.length > 0}
			<details class="mt-3 text-sm">
				<summary class="w-fit rounded-sm py-1">Today's sessions</summary>
				<ul class="mt-2 space-y-2">
					{#each timerState.recent as session (session.id)}
						<li class="flex flex-wrap justify-between gap-x-3">
							<span class="min-w-0 break-words">
								{session.kind === 'break' ? 'Break' : (session.intentionText ?? 'Unassigned')}
								<span class="text-base-content/75">
									· {session.kind === 'pomodoro'
										? 'Pomodoro'
										: session.kind === 'hourglass'
											? 'Hourglass'
											: 'Rest'}
								</span>
							</span>
							<span class="flex shrink-0 items-center gap-2 tabular-nums">
								{session.status === 'cancelled'
									? session.kind === 'break'
										? 'Skipped'
										: 'Interrupted · no credit'
									: formatClock(session.elapsedSeconds)}
								{#if session.status === 'completed' && session.kind !== 'break' && (session.intentionText || timerState.creditIntentions.length)}
									<button
										type="button"
										class="btn btn-ghost btn-sm"
										disabled={pending}
										onclick={() => openAssignment(session)}
									>
										{session.intentionText ? 'Change intention' : 'Assign focus time'}
									</button>
								{/if}
							</span>
						</li>
					{/each}
				</ul>
				{#if timerState.recent.length === 20}<p class="mt-2">
						Showing the 20 most recent sessions. Totals include the full day.
					</p>{/if}
			</details>
		{/if}
		{#if error}<p role="alert" class="mt-2 text-sm text-error">{error}</p>{/if}
		{#if loadError}<p role="alert" class="mt-2 text-sm">
				{loadError}
				<button type="button" class="underline" disabled={pending} onclick={refresh}>
					Retry timer sync
				</button>
			</p>{/if}
	</section>
{/if}
{#if today && focusView}
	<section
		aria-labelledby="{headingId}-intention"
		class="rounded-xl border border-base-300 px-4 py-5 sm:px-6"
	>
		<h2
			id="{headingId}-intention"
			bind:this={focusHeading}
			tabindex="-1"
			class="text-xl font-semibold wrap-anywhere"
		>
			{chosenIntention?.text ?? 'What will you focus on?'}
		</h2>
		{#if chosenIntention}
			<p class="mt-1 flex items-center gap-2 text-sm text-base-content/80">
				<span
					class="size-2.5 shrink-0 rounded-full"
					style:background-color={chosenIntention.goalColor}
					aria-hidden="true"
				></span>
				{chosenIntention.goalTitle}
			</p>
			<div class="mt-4 flex flex-wrap gap-2">
				<button type="button" class="btn" onclick={() => finishFocus('done')} disabled={pending}>
					Mark done
				</button>
				<button
					type="button"
					class="btn btn-ghost"
					onclick={() => finishFocus('not_today')}
					disabled={pending}
				>
					Not today
				</button>
			</div>
		{:else if timerState?.intentions.length === 0}
			<p class="mt-1 text-sm text-base-content/75">Return to Plan to add an intention.</p>
		{/if}
	</section>
{/if}
{#snippet takeBreak(primary: boolean)}
	<button
		type="button"
		class="btn min-h-10 px-3 {primary ? 'btn-primary' : 'btn-ghost'}"
		disabled={pending}
		onclick={() => start('break', breakMinutes)}
	>
		Take {longBreakDue ? 'long ' : ''}break · {breakMinutes}m
	</button>
{/snippet}
<dialog bind:this={cancelDialog} class="modal" aria-labelledby="{headingId}-cancel">
	<div class="modal-box">
		<h2 id="{headingId}-cancel" class="text-lg font-bold">Cancel this Pomodoro?</h2>
		<p class="mt-2">
			This unfinished block won't count as a completed Pomodoro. Your intention will stay as it is.
		</p>
		<div class="modal-action">
			<button type="button" class="btn" onclick={() => cancelDialog.close()}>Keep working</button>
			<button type="button" class="btn btn-error" onclick={confirmCancel}>Cancel Pomodoro</button>
		</div>
	</div>
</dialog>
<dialog bind:this={assignmentDialog} class="modal" aria-labelledby="{headingId}-assign">
	<form
		class="modal-box"
		onsubmit={(event) => {
			event.preventDefault();
			void saveAssignment();
		}}
	>
		<h2 id="{headingId}-assign" class="text-lg font-bold">Assign focus time</h2>
		<label class="mt-3 flex flex-col gap-1 text-sm">
			Credit to
			<select
				class="min-h-10 w-full rounded-lg border border-base-300 bg-base-100 px-2"
				bind:value={attribution}
				disabled={pending}
			>
				<option value="">Unassigned</option>
				{#each assignmentIntentions as intention (intention.id)}
					<option value={String(intention.id)}>{intention.text} · {intention.goalTitle}</option>
				{/each}
			</select>
		</label>
		{#if assignmentError}<p role="alert" class="mt-2 text-sm text-error">{assignmentError}</p>{/if}
		<div class="modal-action">
			<button type="button" class="btn" onclick={() => assignmentDialog.close()}>Close</button>
			<button type="submit" class="btn btn-primary" disabled={pending}>Save assignment</button>
		</div>
	</form>
</dialog>
