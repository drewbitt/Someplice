<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { invalidate } from '$app/navigation';
	import { modalDialog } from '#lib/attachments/modal-dialog.js';
	import FocusTimer, { type WorkPicker } from '../FocusTimer.svelte';
	import FocusIntentionForm, { type FocusPlan } from './FocusIntentionForm.svelte';
	import type { Intention } from '#lib/orpc/types.js';
	import { orpc } from '#lib/orpc/client.js';
	import { IsMounted } from 'runed';
	import {
		detectDurationMinutes,
		formatClock,
		formatPomodoros,
		formatSessionEndTime
	} from '#lib/focus.js';
	import { appTimeZone } from '#lib/stores/timezone.svelte.js';
	import { hasOpenModal, isComposingEvent } from '#lib/utils/keyboard.js';
	import {
		timerLabels as kindLabel,
		type FocusTimerState,
		type TimerSession,
		type TimerSnapshot
	} from '#lib/stores/focus-timer.svelte.js';
	import Timer from 'virtual:icons/lucide/timer';
	import ChevronDown from 'virtual:icons/lucide/chevron-down';
	import Coffee from 'virtual:icons/lucide/coffee';
	import Hourglass from 'virtual:icons/lucide/hourglass';
	import Play from 'virtual:icons/lucide/play';
	import Shuffle from 'virtual:icons/lucide/shuffle';

	let { plan, timer }: { plan: FocusPlan; timer: FocusTimerState } = $props();
	const mounted = new IsMounted();
	let {
		active,
		details: timerState,
		latestToday: last,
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
		longBreakDue,
		loadError
	} = $derived(timer);
	const kindIcon = { pomodoro: Timer, hourglass: Hourglass, break: Coffee };
	let TimerIcon = $derived(kindIcon[active?.kind ?? mode]);
	let focusHeading = $state<HTMLHeadingElement>();
	let focusSelection = $derived(timer.selections.focus);
	let chosenIntention = $derived(timerState?.intentions.find(({ id }) => id === focusSelection));
	let detectedMinutes = $derived(
		chosenIntention ? detectDurationMinutes(chosenIntention.text) : null
	);
	let activeIntention = $derived(
		timerState?.intentions.find(({ id }) => id === active?.intentionId)
	);
	let endTimeLabel = $derived(
		mounted.current ? formatSessionEndTime(active, appTimeZone.current) : ''
	);

	const headingId = $props.id();
	let showAssignmentModal = $state(false);
	let assignmentTarget: TimerSession | null = null;
	let assignmentIntentions = $state.raw<TimerSnapshot['creditIntentions']>([]);
	let attribution = $state<number | null>(null);
	let assignmentError = $state('');

	const refreshError = 'Could not refresh Today.';
	let requestedDay: string | undefined;
	$effect(() => {
		const day = timerState?.day;
		if (day && day !== plan.today && day !== requestedDay) {
			requestedDay = day;
			void refreshToday().then((updated) => {
				if (!updated && requestedDay === day) requestedDay = undefined;
			});
		}
	});

	function startWork(id: number | null, minutes = workMinutes) {
		if (id !== null) void timer.start(mode, minutes, id);
	}

	async function chooseFocus(id: number | null) {
		timer.selections.focus = id;
		await tick();
		focusHeading?.focus();
	}

	async function addFocusIntention(
		intention: Pick<Intention, 'text' | 'goalId' | 'subIntentionQualifier'>
	) {
		if (pending || active || plan.today !== timerState?.day) return false;
		const { today, intentions } = plan;
		const existing = timerState.intentions.find(
			({ goalId, text }) => goalId === intention.goalId && text === intention.text
		);
		if (existing?.id != null) {
			await chooseFocus(existing.id);
			return true;
		}
		try {
			await timer.mutate(async () => {
				const [saved] = await orpc().intentions.updateIntentions({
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
				const goal = plan.goals.find(({ id }) => id === saved.goalId);
				if (goal && timerState && saved.date.startsWith(timerState.day)) {
					timer.details = {
						...timerState,
						intentions: [
							...timerState.intentions,
							{
								id: saved.id,
								goalId: saved.goalId,
								text: saved.text,
								goalTitle: goal.title,
								goalColor: goal.color
							}
						]
					};
					timer.selections.focus = saved.id;
				}
				timer.announcement = 'Intention added to Today.';
				await tick();
				if (document.activeElement === document.body) focusHeading?.focus();
			});
			return true;
		} catch (cause) {
			timer.error = cause instanceof Error ? cause.message : 'Could not add the intention.';
			return false;
		} finally {
			void refreshToday();
		}
	}

	async function finishFocus(id: number | null | undefined, status: 'done' | 'not_today') {
		if (id == null || pending) return;
		try {
			await timer.mutate(async () => {
				if (status === 'done') await orpc().intentions.setCompletion({ id, completed: true });
				else await orpc().intentions.setStatus({ ids: [id], status });
				if (timerState) {
					timer.details = {
						...timerState,
						intentions: timerState.intentions.filter((intention) => intention.id !== id)
					};
				}
				if (focusSelection === id) timer.selections.focus = null;
				timer.announcement =
					status === 'done' ? 'Intention completed.' : 'Intention deferred for today.';
				await tick();
				if (document.activeElement === document.body) focusHeading?.focus();
			});
			void refreshToday();
		} catch (cause) {
			timer.error = cause instanceof Error ? cause.message : 'Could not update the intention.';
		}
	}

	async function deferToEnd(id: number) {
		if (pending || !timerState || plan.today !== timerState.day) return;
		const ordered = plan.intentions.filter(
			(item): item is Intention & { id: number } => item.id !== null
		);
		const target = ordered.find((item) => item.id === id);
		if (!target) return;
		const nextOrder = [...ordered.filter((item) => item.id !== id), target];
		try {
			await timer.mutate(async () => {
				await orpc().intentions.reorder(
					nextOrder.map((item, index) => ({ id: item.id, orderNumber: index + 1 }))
				);
				if (timerState) {
					const moved = timerState.intentions.find((item) => item.id === id);
					if (moved) {
						timer.details = {
							...timerState,
							intentions: [...timerState.intentions.filter((item) => item.id !== id), moved]
						};
					}
				}
				if (focusSelection === id) timer.selections.focus = null;
				timer.announcement = 'Intention moved to the end of today.';
				await tick();
				if (document.activeElement === document.body) focusHeading?.focus();
			});
			void refreshToday();
		} catch (cause) {
			timer.error = cause instanceof Error ? cause.message : 'Could not reorder intentions.';
		}
	}

	function pickRandomIntention() {
		const list = timerState?.intentions ?? [];
		if (list.length === 0) return;
		const choice = list[Math.floor(Math.random() * list.length)];
		if (choice) void chooseFocus(choice.id);
	}

	async function refreshToday() {
		try {
			await invalidate('app:focus-plan');
			if (timer.error === refreshError) timer.error = '';
			return true;
		} catch {
			timer.error = refreshError;
			return false;
		}
	}
	function openAssignment(session: TimerSession) {
		assignmentTarget = session;
		assignmentIntentions = timerState?.creditIntentions ?? [];
		attribution = session.intentionId;
		assignmentError = '';
		showAssignmentModal = true;
	}

	async function saveAssignment() {
		if (!assignmentTarget || pending) return;
		const intentionId = attribution;
		const { id, revision } = assignmentTarget;
		assignmentError = '';
		try {
			await timer.mutate(async () => {
				timer.acceptDetails(await orpc().focus.assign({ id, revision, intentionId }), true);
				showAssignmentModal = false;
				timer.announcement = intentionId ? 'Focus time assigned.' : 'Focus time unassigned.';
			});
		} catch (cause) {
			assignmentError = cause instanceof Error ? cause.message : 'Could not assign focus time.';
		}
	}

	const detailsLightDismiss: Attachment<HTMLDetailsElement> = (details) => {
		let attached = false;
		const onPointerDown = (event: PointerEvent) => {
			if (details.open && !details.contains(event.target as Node)) {
				details.open = false;
			}
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (
				!details.open ||
				event.key !== 'Escape' ||
				event.defaultPrevented ||
				isComposingEvent(event) ||
				hasOpenModal(event.target)
			) {
				return;
			}
			details.open = false;
			details.querySelector('summary')?.focus();
		};
		const sync = () => {
			if (details.open && !attached) {
				attached = true;
				document.addEventListener('pointerdown', onPointerDown);
				document.addEventListener('keydown', onKeyDown);
			} else if (!details.open && attached) {
				attached = false;
				document.removeEventListener('pointerdown', onPointerDown);
				document.removeEventListener('keydown', onKeyDown);
			}
		};
		details.addEventListener('toggle', sync);
		sync();
		return () => {
			details.removeEventListener('toggle', sync);
			if (attached) {
				document.removeEventListener('pointerdown', onPointerDown);
				document.removeEventListener('keydown', onKeyDown);
			}
		};
	};
</script>

{#snippet intentionActions(id: number | null)}
	<button
		type="button"
		class="btn min-h-11 rounded-lg border-transparent btn-soft"
		disabled={pending}
		onclick={() => finishFocus(id, 'done')}
	>
		Mark done
	</button>
	<button
		type="button"
		class="btn min-h-11 rounded-lg border-transparent btn-soft"
		disabled={pending}
		onclick={() => finishFocus(id, 'not_today')}
	>
		Not today
	</button>
{/snippet}

{#snippet runningView(active: TimerSession, activeControls: Snippet<[TimerSession, boolean]>)}
	<div class="flex flex-col items-center px-1 py-8 text-center sm:py-12">
		<p class="flex items-center gap-2 font-medium text-base-content/75">
			<TimerIcon class="size-5" aria-hidden="true" />
			{kindLabel[active.kind]}{active.status === 'paused' ? ' · Paused' : ''}
		</p>
		<div
			role="timer"
			aria-label="Time remaining"
			class={[
				'text-[clamp(3.75rem,15vw,8rem)] leading-none font-semibold tracking-tight tabular-nums',
				{ 'text-primary': active.status === 'running' }
			]}
		>
			{formatClock(remaining)}
		</div>
		<progress
			aria-label="Focus progress"
			max={active.plannedSeconds}
			value={Math.max(0, Math.min(active.plannedSeconds, Math.round(remaining)))}
			class="focus-progress mt-4 h-1 w-full max-w-48"
			style:--progress-bar-fill={
				active.kind === 'break' ? 'var(--color-secondary)' : 'var(--color-primary)'
			}
		></progress>
		{#if active.status === 'running' && endTimeLabel}
			<p class="mt-2 text-xs text-base-content/65 tabular-nums">Ends at {endTimeLabel}</p>
		{/if}
		{#if active.kind !== 'break'}
			<h3 class="mt-4 max-w-full text-lg font-semibold wrap-anywhere">
				{active.intentionText ?? 'Unassigned session'}
			</h3>
		{/if}
		{#if active.day !== timerState?.day}
			<p class="text-sm text-base-content/75">Started {active.day}</p>
		{/if}
		<div class="mt-5 flex flex-wrap justify-center gap-2">
			{@render activeControls(active, false)}
		</div>
		{#if activeIntention}
			<div class="mt-3 flex flex-wrap justify-center gap-2">
				{@render intentionActions(activeIntention.id)}
			</div>
		{/if}
	</div>
{/snippet}

{#snippet idleView(timerState: TimerSnapshot, workPicker: WorkPicker, settingsButton: Snippet)}
	<div class="pt-3">
		<h3
			bind:this={focusHeading}
			tabindex="-1"
			class="mb-3 text-2xl font-semibold tracking-tight wrap-anywhere"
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
			<div class="flex flex-wrap gap-2">
				<button
					type="button"
					class="btn min-h-11 rounded-lg {breakSuggested
						? 'border-transparent btn-soft'
						: 'btn-primary'}"
					disabled={pending}
					onclick={() => startWork(chosenIntention.id)}
				>
					<Play class="size-4" aria-hidden="true" />
					{startLabel}
				</button>
				{#if detectedMinutes !== null && detectedMinutes !== workMinutes}
					<button
						type="button"
						class="btn min-h-11 rounded-lg border-transparent btn-soft"
						disabled={pending}
						onclick={() => startWork(chosenIntention.id, detectedMinutes)}
					>
						<Play class="size-4" aria-hidden="true" />
						Start {detectedMinutes}m (detected)
					</button>
				{/if}
			</div>
			<div class="mt-3 flex flex-wrap gap-2">
				{@render intentionActions(chosenIntention.id)}
				{#if
					plan.today === timerState.day &&
					chosenIntention.id !== null &&
					timerState.intentions.length > 1 &&
					timerState.intentions[timerState.intentions.length - 1]?.id !== chosenIntention.id
				}
					<button
						type="button"
						class="btn min-h-11 rounded-lg border-transparent btn-soft"
						disabled={pending}
						onclick={() => chosenIntention.id !== null && void deferToEnd(chosenIntention.id)}
					>
						Defer to end
					</button>
				{/if}
				<button
					type="button"
					class="btn min-h-11 rounded-lg border-transparent btn-soft"
					disabled={pending}
					onclick={() => chooseFocus(null)}
				>
					Choose another
				</button>
			</div>
		{:else}
			<div class="space-y-3">
				{#if timerState.intentions.length}
					<div class="flex flex-wrap items-center gap-2">
						<button
							type="button"
							class="btn min-h-10 rounded-lg border-transparent btn-soft btn-sm"
							disabled={pending}
							onclick={() => chooseFocus(timerState.intentions[0].id)}
						>
							<Play class="size-3.5" aria-hidden="true" />
							Next up
						</button>
						{#if timerState.intentions.length > 1}
							<button
								type="button"
								class="btn min-h-10 rounded-lg border-transparent btn-soft btn-sm"
								disabled={pending}
								onclick={pickRandomIntention}
							>
								<Shuffle class="size-3.5" aria-hidden="true" />
								Pick random
							</button>
						{/if}
					</div>
					{@render workPicker(() => focusSelection, chooseFocus, "Choose from today's intentions")}
				{/if}
				{#if plan.today === timerState.day}
					<FocusIntentionForm
						{plan}
						disabled={pending}
						primary={!timerState.intentions.length && !breakSuggested}
						onSave={addFocusIntention}
					/>
				{/if}
			</div>
		{/if}
		<div
			class="mt-5 grid gap-2 border-t border-base-content/15 pt-4 min-[560px]:flex min-[560px]:flex-wrap min-[560px]:items-start"
		>
			<button
				type="button"
				class="btn min-h-11 rounded-lg {breakSuggested
					? 'btn-primary'
					: 'border-transparent btn-soft'}"
				disabled={pending}
				onclick={() => timer.start('break', breakMinutes, null)}
			>
				<Coffee class="size-4" aria-hidden="true" />
				{breakLabel}
			</button>
			{#if !longBreakDue}
				<details class="group relative" {@attach detailsLightDismiss}>
					<summary
						class="btn min-h-11 w-full list-none rounded-lg border-transparent btn-soft min-[560px]:w-fit [&::-webkit-details-marker]:hidden"
					>
						Break options
						<ChevronDown class="size-4 group-open:rotate-180" aria-hidden="true" />
					</summary>
					<div
						class="mt-2 min-[560px]:absolute min-[560px]:top-full min-[560px]:left-0 min-[560px]:z-20 min-[560px]:mt-1 min-[560px]:rounded-lg min-[560px]:bg-base-100 min-[560px]:shadow-lg min-[560px]:ring-1 min-[560px]:ring-base-300"
					>
						<button
							type="button"
							class="btn min-h-11 w-full rounded-lg border-transparent btn-soft min-[560px]:w-fit min-[560px]:whitespace-nowrap"
							disabled={pending}
							onclick={() => timer.start('break', preferences.longBreakMinutes, null)}
						>
							Start long break · {preferences.longBreakMinutes}m
						</button>
					</div>
				</details>
			{/if}
			{@render settingsButton()}
		</div>
		{#if completion && last}
			<div class="mt-3 flex flex-wrap items-center gap-2 text-sm">
				<span>{completion}</span>
				{#if last.kind !== 'break' && (last.intentionText || timerState.creditIntentions.length)}
					<button
						type="button"
						class="btn min-h-11 rounded-lg border-transparent btn-soft"
						disabled={pending}
						onclick={() => openAssignment(last)}
					>
						{last.intentionText ? 'Change intention' : 'Assign focus time'}
					</button>
				{/if}
			</div>
		{/if}
	</div>
{/snippet}

{#snippet sessionSummary(timerState: TimerSnapshot)}
	{#if timerState.totals.seconds > 0}
		<p class="mt-5 border-t border-base-300 pt-4 text-sm text-base-content/75">
			{formatPomodoros(timerState.totals.pomodoros)}{' · '}{Math.floor(
				timerState.totals.seconds / 60
			)}{' min recorded today'}
		</p>
	{/if}
	{#if timerState.recent.length > 0}
		<details class="group mt-3 text-sm">
			<summary
				class="btn min-h-11 w-fit list-none rounded-lg border-transparent btn-soft [&::-webkit-details-marker]:hidden"
			>
				Today's sessions
				<ChevronDown class="size-4 group-open:rotate-180" aria-hidden="true" />
			</summary>
			<ul class="mt-2 space-y-2">
				{#each timerState.recent as session (session.id)}
					<li class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
						<span class="min-w-0 break-words">
							{session.kind === 'break' ? 'Break' : (session.intentionText ?? 'Unassigned')}
							<span class="text-base-content/75">
								{'· '}{session.kind === 'break' ? 'Rest' : kindLabel[session.kind]}
							</span>
						</span>
						<span class="flex shrink-0 items-center gap-2 tabular-nums">
							{session.status === 'cancelled'
								? session.kind === 'break'
									? 'Skipped'
									: 'Interrupted · no credit'
								: formatClock(session.elapsedSeconds)}
							{#if
								session.status === 'completed' &&
								session.kind !== 'break' &&
								(session.intentionText || timerState.creditIntentions.length)
							}
								<button
									type="button"
									class="btn rounded-lg border-transparent btn-soft btn-sm"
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
			{#if timerState.recent.length === 20}
				<p class="mt-2">Showing the 20 most recent sessions. Totals include the full day.</p>
			{/if}
		</details>
	{/if}
{/snippet}

<FocusTimer {timer} today>
	{#snippet focus({ settingsButton, workPicker, activeControls })}
		{#if active}
			{@render runningView(active, activeControls)}
		{:else if timerState}
			{@render idleView(timerState, workPicker, settingsButton)}
		{:else if !loadError}
			<p class="py-8 text-center text-sm text-base-content/75">Loading timer…</p>
		{/if}
		{#if timerState}
			{@render sessionSummary(timerState)}
		{/if}
	{/snippet}
</FocusTimer>

<dialog
	{@attach modalDialog(() => showAssignmentModal, { restoreFocus: true })}
	class="modal"
	closedby="any"
	aria-labelledby="{headingId}-assign"
	onclose={() => (showAssignmentModal = false)}
>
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
				<option value={null}>Unassigned</option>
				{#each assignmentIntentions as intention (intention.id)}
					<option value={intention.id}>{intention.text} · {intention.goalTitle}</option>
				{/each}
			</select>
		</label>
		{#if assignmentError}<p role="alert" class="mt-2 text-sm text-error">{assignmentError}</p>{/if}
		<div class="modal-action">
			<button type="button" class="btn" onclick={() => (showAssignmentModal = false)}>Close</button>
			<button type="submit" class="btn btn-primary" disabled={pending}>Save assignment</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1" aria-hidden="true">close</button>
	</form>
</dialog>
