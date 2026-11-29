<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { onMount, tick, untrack } from 'svelte';
	import { trpc } from '#lib/trpc/client.js';
	import type { RouterOutputs, RouterInputs } from '#lib/trpc/router.js';
	import type { Intention } from '#lib/trpc/types.js';
	import FocusIntentionForm, { type FocusPlan } from './today/FocusIntentionForm.svelte';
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
	import Coffee from 'virtual:icons/lucide/coffee';
	import Hourglass from 'virtual:icons/lucide/hourglass';
	import Pause from 'virtual:icons/lucide/pause';
	import Play from 'virtual:icons/lucide/play';
	import Settings from 'virtual:icons/lucide/settings';
	import SkipForward from 'virtual:icons/lucide/skip-forward';
	import Square from 'virtual:icons/lucide/square';
	import X from 'virtual:icons/lucide/x';

	let {
		today = false,
		focusView = false,
		focusPlan,
		refreshKey = null,
		credits = $bindable()
	}: {
		today?: boolean;
		focusView?: boolean;
		focusPlan?: FocusPlan;
		refreshKey?: unknown;
		credits?: FocusCredits;
	} = $props();
	type Snapshot = RouterOutputs['focus']['state'];
	type StartInput = RouterInputs['focus']['start'];
	type Session = NonNullable<Snapshot['active']>;
	type Mode = Exclude<StartInput['kind'], 'break'>;
	const kindLabel = { pomodoro: 'Pomodoro', hourglass: 'Hourglass', break: 'Break' };
	const kindIcon = { pomodoro: Timer, hourglass: Hourglass, break: Coffee };
	const settings = [
		{ key: 'workMinutes', label: 'Pomodoro minutes', max: MAX_FOCUS_MINUTES },
		{ key: 'hourglassMinutes', label: 'Hourglass minutes', max: MAX_FOCUS_MINUTES },
		{ key: 'shortBreakMinutes', label: 'Short break minutes', max: MAX_FOCUS_MINUTES },
		{ key: 'longBreakMinutes', label: 'Long break minutes', max: MAX_FOCUS_MINUTES },
		{ key: 'longBreakEvery', label: 'Pomodoros per long break', max: MAX_POMODOROS_PER_LONG_BREAK }
	] as const;
	let timerState = $state<Snapshot | null>(null);
	let preferences = $state({ ...FOCUS_DEFAULTS });
	let mode = $state<Mode>('pomodoro');
	let selection = $state<string | null>(null);
	let focusSelection = $state('');
	let settingsDialog: HTMLDialogElement;
	let draftSettings = $state({
		mode: 'pomodoro' as Mode,
		selection: null as string | null,
		preferences: { ...FOCUS_DEFAULTS }
	});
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
	let firstIntentionId = $derived(String(timerState?.intentions[0]?.id ?? ''));
	let planSelection = $derived(selection ?? firstIntentionId);
	let planIntention = $derived(
		timerState?.intentions.find(({ id }) => String(id) === planSelection)
	);
	let planStartTarget = $derived(
		planIntention ? `Work on ${planIntention.text} · ${planIntention.goalTitle}` : 'Unassigned work'
	);
	let selectedId = $derived(focusView ? focusSelection : planSelection);
	let chosenIntention = $derived(
		timerState?.intentions.find(({ id }) => String(id) === focusSelection)
	);
	let activeIntention = $derived(
		timerState?.intentions.find(({ id }) => id === active?.intentionId)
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
	let timerKind = $derived(active?.kind ?? mode);
	let TimerIcon = $derived(kindIcon[timerKind]);
	let startLabel = $derived(`Start ${kindLabel[mode]} · ${workMinutes}m`);
	let breakLabel = $derived(`Take ${longBreakDue ? 'long ' : ''}break · ${breakMinutes}m`);
	let completion = $derived(
		justFinished && last
			? last.kind === 'hourglass'
				? 'Hourglass time saved.'
				: `${kindLabel[last.kind]} complete.`
			: ''
	);

	function openSettings() {
		draftSettings = { mode, selection, preferences: { ...preferences } };
		settingsDialog.showModal();
	}

	function applySettings(event: SubmitEvent) {
		event.preventDefault();
		mode = draftSettings.mode;
		const nextSelection = draftSettings.selection;
		selection =
			nextSelection && !timerState?.intentions.some(({ id }) => String(id) === nextSelection)
				? null
				: nextSelection;
		preferences = { ...draftSettings.preferences };
		settingsDialog.close();
	}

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
				if (settingsDialog?.open && draftSettings.preferences[key] === preferences[key]) {
					draftSettings.preferences[key] = next.preferences[key];
				}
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

	async function addFocusIntention(
		intention: Pick<Intention, 'text' | 'goalId' | 'subIntentionQualifier'>
	) {
		if (pending || active || !focusPlan || focusPlan.today !== timerState?.day) return false;
		const { today, intentions } = focusPlan;
		const existing = intentions.find(
			({ goalId, text, status }) =>
				goalId === intention.goalId && text === intention.text && status === 'pending'
		);
		if (existing?.id != null) {
			await chooseFocus(String(existing.id));
			return true;
		}
		pending = true;
		error = '';
		generation++;
		try {
			const [saved] = await trpc().intentions.updateIntentions.mutate({
				intentions: [
					{
						...intention,
						id: null,
						date: `${today}T00:00:00.000Z`,
						orderNumber: Math.max(0, ...intentions.map(({ orderNumber }) => orderNumber)) + 1,
						status: 'pending'
					}
				]
			});
			focusSelection = String(saved.id);
			const goal = focusPlan?.goals.find(({ id }) => id === saved.goalId);
			if (goal && saved.date.startsWith(timerState.day)) {
				timerState = {
					...timerState,
					intentions: [
						...timerState.intentions,
						{
							id: saved.id,
							text: saved.text,
							goalTitle: goal.title,
							goalColor: goal.color
						}
					]
				};
			}
			announcement = 'Intention added to Today.';
			await tick();
			if (document.activeElement === document.body) focusHeading?.focus();
			return true;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not add the intention.';
			return false;
		} finally {
			pending = false;
			void refresh();
			void refreshAll().catch(() => {
				loadError = 'Could not refresh Today.';
			});
		}
	}

	async function chooseFocus(id: string) {
		focusSelection = id;
		await tick();
		focusHeading?.focus();
	}

	async function finishFocus(id: number | null | undefined, status: 'done' | 'not_today') {
		if (id == null || pending) return;
		pending = true;
		error = '';
		generation++;
		try {
			if (status === 'done') await trpc().intentions.setCompletion.mutate({ id, completed: true });
			else await trpc().intentions.setStatus.mutate({ ids: [id], status });
			if (timerState)
				timerState = {
					...timerState,
					intentions: timerState.intentions.filter((intention) => intention.id !== id)
				};
			if (focusSelection === String(id)) focusSelection = '';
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

{#snippet settingsButton()}
	<button
		type="button"
		class="btn btn-square btn-ghost"
		aria-label="Timer settings"
		title="Timer settings"
		disabled={pending}
		onclick={openSettings}
	>
		<Settings class="size-5" aria-hidden="true" />
	</button>
{/snippet}

{#snippet workPicker(value: string, onchange: (value: string) => void, placeholder: string)}
	<label class="flex min-w-0 flex-col gap-1.5 text-sm">
		Work on
		<select
			class="min-h-10 w-full min-w-0 rounded-lg border border-base-300 bg-base-100 px-2"
			{value}
			onchange={(event) => onchange(event.currentTarget.value)}
			disabled={pending}
		>
			<option value="">{placeholder}</option>
			{#each timerState?.intentions ?? [] as intention (intention.id)}
				<option value={String(intention.id)}>{intention.text} · {intention.goalTitle}</option>
			{/each}
		</select>
	</label>
{/snippet}

{#snippet activeControls(session: Session, compact: boolean)}
	{@const paused = session.status === 'paused'}
	{@const PauseIcon = paused ? Play : Pause}
	{#if session.kind === 'hourglass'}
		<button
			type="button"
			class={compact ? 'btn btn-square btn-ghost' : 'btn'}
			title={paused ? 'Resume' : 'Pause'}
			disabled={pending}
			onclick={() => control(paused ? 'resume' : 'pause')}
		>
			<PauseIcon class="size-4" aria-hidden="true" />
			<span class:sr-only={compact}>{paused ? 'Resume' : 'Pause'}</span>
		</button>
		<button
			type="button"
			class={compact ? 'btn btn-square btn-ghost' : 'btn btn-primary'}
			title="Save & stop"
			disabled={pending}
			onclick={() => control('stop')}
		>
			<Square class="size-4" aria-hidden="true" />
			<span class:sr-only={compact}>Save & stop</span>
		</button>
	{:else}
		{@const pomodoro = session.kind === 'pomodoro'}
		{@const StopIcon = pomodoro ? X : SkipForward}
		{@const label = pomodoro ? 'Cancel Pomodoro' : 'Skip break'}
		<button
			type="button"
			class={compact ? 'btn btn-square btn-ghost' : 'btn'}
			title={label}
			disabled={pending}
			onclick={() => (pomodoro ? askToCancel() : control('cancel'))}
		>
			<StopIcon class="size-4" aria-hidden="true" />
			<span class:sr-only={compact}>{label}</span>
		</button>
	{/if}
{/snippet}

{#snippet intentionActions(id: number | null)}
	<button
		type="button"
		class="btn btn-ghost btn-sm"
		disabled={pending}
		onclick={() => finishFocus(id, 'done')}>Mark done</button
	>
	<button
		type="button"
		class="btn btn-ghost btn-sm"
		disabled={pending}
		onclick={() => finishFocus(id, 'not_today')}>Not today</button
	>
{/snippet}

<p role="status" class="sr-only">{announcement}</p>
{#if today || active}
	<section aria-labelledby={headingId} class={focusView ? 'mx-auto max-w-xl pb-6' : 'mb-3'}>
		<h2 id={headingId} class="sr-only">{active ? kindLabel[active.kind] : 'Focus timer'}</h2>
		{#if focusView}
			{#if active}
				<div class="flex flex-col items-center px-1 py-12 text-center sm:py-16">
					<p class="flex items-center gap-2 font-medium text-base-content/75">
						<TimerIcon class="size-5" aria-hidden="true" />
						{kindLabel[active.kind]}{active.status === 'paused' ? ' · Paused' : ''}
					</p>
					<div
						role="timer"
						aria-label="Time remaining"
						class="text-[clamp(3.75rem,15vw,8rem)] leading-none font-semibold tracking-tight tabular-nums"
						class:text-primary={active.status === 'running'}
					>
						{formatClock(remaining)}
					</div>
					<div
						class="mt-4 h-1 w-full max-w-48 overflow-hidden rounded-full bg-base-300"
						aria-hidden="true"
					>
						<div
							class="h-full rounded-full {active.kind === 'break' ? 'bg-secondary' : 'bg-primary'}"
							style:width={`${(remaining / active.plannedSeconds) * 100}%`}
						></div>
					</div>
					{#if active.kind !== 'break'}
						<h3 class="mt-4 max-w-full text-lg font-semibold wrap-anywhere">
							{active.intentionText ?? 'Unassigned session'}
						</h3>
					{/if}
					{#if active.day !== timerState?.day}<p class="text-sm text-base-content/75">
							Started {active.day}
						</p>{/if}
					<div class="mt-5 flex flex-wrap justify-center gap-2">
						{@render activeControls(active, false)}
					</div>
					{#if activeIntention}
						<div class="mt-2 flex flex-wrap justify-center">
							{@render intentionActions(activeIntention.id)}
						</div>
					{/if}
				</div>
			{:else if timerState}
				<div class="mx-auto max-w-lg pt-2 pb-6">
					<h3
						id="{headingId}-intention"
						bind:this={focusHeading}
						tabindex="-1"
						class="mb-3 py-1 text-2xl font-semibold wrap-anywhere"
					>
						{chosenIntention?.text ?? 'What will you focus on?'}
					</h3>
					{#if chosenIntention}
						<p class="mb-4 flex items-center gap-2 text-sm text-base-content/80">
							<span
								class="size-2.5 shrink-0 rounded-full"
								style:background-color={chosenIntention.goalColor}
								aria-hidden="true"
							></span>
							{chosenIntention.goalTitle}
						</p>
					{:else}
						{#if timerState.intentions.length}
							{@render workPicker(focusSelection, chooseFocus, "Choose from today's intentions")}
						{/if}
						{#if focusPlan?.today === timerState.day}
							<FocusIntentionForm plan={focusPlan} disabled={pending} onSave={addFocusIntention} />
						{/if}
					{/if}
					<div class="mt-4 flex flex-wrap items-center gap-2">
						{#if chosenIntention}
							<button
								type="button"
								class="btn {breakSuggested ? '' : 'btn-primary'}"
								disabled={pending}
								onclick={() => start(mode, workMinutes)}
							>
								<Play class="size-4" aria-hidden="true" />
								{startLabel}
							</button>
						{/if}
						<button
							type="button"
							class="btn {breakSuggested ? 'btn-primary' : 'btn-ghost'}"
							disabled={pending}
							onclick={() => start('break', breakMinutes)}
						>
							<Coffee class="size-4" aria-hidden="true" />
							{breakLabel}
						</button>
						<div class="ms-auto">
							{@render settingsButton()}
						</div>
					</div>
					{#if chosenIntention}
						<div class="mt-2 flex flex-wrap items-center">
							{@render intentionActions(chosenIntention.id)}
							<button
								type="button"
								class="btn btn-ghost btn-sm"
								disabled={pending}
								onclick={() => chooseFocus('')}>Choose another</button
							>
						</div>
					{/if}
					{#if !longBreakDue}
						<details class="mt-2 text-sm text-base-content/75">
							<summary class="w-fit py-1">Break options</summary>
							<button
								type="button"
								class="btn btn-ghost btn-sm"
								disabled={pending}
								onclick={() => start('break', preferences.longBreakMinutes)}
							>
								Start long break · {preferences.longBreakMinutes}m
							</button>
						</details>
					{/if}
					{#if completion && last}
						<div class="mt-3 flex flex-wrap items-center gap-x-2 text-sm">
							<span>{completion}</span>
							{#if last.kind !== 'break' && (last.intentionText || timerState.creditIntentions.length)}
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
				</div>
			{:else if !loadError}
				<p class="py-8 text-center text-sm text-base-content/75">Loading timer…</p>
			{/if}
			{#if timerState && timerState.totals.seconds > 0}
				<p class="border-t border-base-300 pt-3 text-sm text-base-content/75">
					{timerState.totals.pomodoros}
					{timerState.totals.pomodoros === 1 ? 'Pomodoro' : 'Pomodoros'} · {Math.floor(
						timerState.totals.seconds / 60
					)} min recorded today
				</p>
			{/if}
		{:else}
			<div
				class="flex items-center justify-end gap-x-3 gap-y-1 {active
					? ''
					: 'max-[375px]:flex-wrap'}"
			>
				{#if active?.intentionText}
					<p
						class="max-w-64 min-w-0 truncate text-sm text-base-content/75"
						title={active.intentionText}
					>
						{active.intentionText}
					</p>
				{:else if timerState && !active}
					<div
						class="max-w-64 min-w-0 text-right text-sm text-base-content/75 max-[375px]:max-w-full max-[375px]:basis-full"
					>
						<p
							id="{headingId}-work-target"
							class="line-clamp-2 wrap-anywhere"
							title={planStartTarget}
						>
							{planStartTarget}
						</p>
						{#if completion}<p>{completion}</p>{/if}
					</div>
				{/if}
				<div
					class="flex shrink-0 items-center gap-1 rounded-xl border border-base-300 bg-base-200/50"
				>
					<a
						href="/today?view=focus"
						class="flex h-10 items-center gap-2 rounded-lg px-2.5 hover:bg-base-200"
						aria-label="Open Focus timer"
						title="Open Focus timer"
					>
						<TimerIcon
							class="size-4 {active?.status === 'running' ? 'text-primary' : ''}"
							aria-hidden="true"
						/>
						{#if active}
							<span
								role="timer"
								aria-label="Time remaining"
								class="font-semibold text-base-content tabular-nums">{formatClock(remaining)}</span
							>
						{:else}
							<span class="font-semibold tabular-nums"
								>{timerState ? formatClock(workMinutes * 60) : '–:––'}</span
							>
						{/if}
					</a>
					{#if active}
						{@render activeControls(active, true)}
					{:else if timerState}
						<button
							type="button"
							class="btn btn-square {breakSuggested ? 'btn-ghost' : 'btn-primary'}"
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
								class="btn btn-square btn-primary"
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
		{#if focusView && timerState && timerState.recent.length > 0}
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
				<button type="button" class="underline" disabled={pending} onclick={refresh}
					>Retry timer sync</button
				>
			</p>{/if}
	</section>
{/if}

<dialog bind:this={settingsDialog} class="modal" aria-labelledby="{headingId}-settings">
	<form class="modal-box space-y-4" onsubmit={applySettings}>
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
		{#if !focusView}
			{@render workPicker(
				draftSettings.selection ?? firstIntentionId,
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
		<p class="text-sm text-base-content/75">Durations are saved when you start a timer.</p>
		<div class="modal-action">
			<button type="button" class="btn btn-ghost" onclick={() => settingsDialog.close()}
				>Cancel</button
			>
			<button type="submit" class="btn btn-primary">Apply</button>
		</div>
	</form>
</dialog>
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
