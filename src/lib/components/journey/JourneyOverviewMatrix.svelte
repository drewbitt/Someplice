<script module lang="ts">
	const colWeekdayFormatter = new Intl.DateTimeFormat('en-US', {
		weekday: 'narrow',
		timeZone: 'UTC'
	});
	const colDateFormatter = new Intl.DateTimeFormat('en-US', {
		month: 'numeric',
		day: 'numeric',
		timeZone: 'UTC'
	});
	const colFullFormatter = new Intl.DateTimeFormat('en-US', {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC'
	});

	function formatShortDuration(seconds: number): string {
		const mins = Math.round(seconds / 60);
		if (mins < 60) return `${mins}m`;
		const hrs = Math.floor(mins / 60);
		const rem = mins % 60;
		return rem > 0 ? `${hrs}h${rem}` : `${hrs}h`;
	}

	interface CellSummary {
		verdict: OutcomeVerdict['verdict'] | undefined;
		done: number;
		total: number;
	}
</script>

<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import type { Goal, Intention, OutcomeVerdict } from '#lib/orpc/types.js';
	import type { JourneyFocusSession, JourneyWindow } from './windows.js';

	let {
		goals,
		dates,
		visibleDates,
		outcomesByDate,
		verdictsByOutcome,
		intentionsByDate,
		focusByDate,
		selectedGoalIds,
		onToggleGoal,
		onJumpToDate
	}: {
		goals: Goal[];
		dates: string[];
		visibleDates?: ReadonlySet<string>;
		outcomesByDate: Map<string, JourneyWindow['outcomes'][number]>;
		verdictsByOutcome: Map<number, OutcomeVerdict[]>;
		intentionsByDate: Record<string, Intention[]>;
		focusByDate: Record<string, JourneyFocusSession[]>;
		selectedGoalIds: ReadonlySet<number>;
		onToggleGoal: (goal: Goal) => void;
		onJumpToDate: (date: string) => void;
	} = $props();

	const captionId = $props.id();
	const hasFilter = $derived(selectedGoalIds.size > 0);
	let activeRow = $state(0);
	let activeCol = $state(0);

	// Precompute column metadata and per-goal summaries in one pass over the recent 21-day window.
	const columns = $derived.by(() =>
		dates
			.slice(0, 21)
			.toReversed()
			.map((date) => {
				const utcDate = new Date(`${date}T00:00:00Z`);
				const outcome = outcomesByDate.get(date);
				const summaryByGoal = new Map<number, CellSummary>();
				for (const item of intentionsByDate[date] ?? []) {
					if (item.status === 'not_today') continue;
					const entry = summaryByGoal.get(item.goalId) ?? {
						verdict: undefined,
						done: 0,
						total: 0
					};
					entry.total += 1;
					if (item.status === 'done') entry.done += 1;
					summaryByGoal.set(item.goalId, entry);
				}
				if (outcome?.id != null) {
					for (const v of verdictsByOutcome.get(outcome.id) ?? []) {
						const entry = summaryByGoal.get(v.goalId) ?? {
							verdict: undefined,
							done: 0,
							total: 0
						};
						entry.verdict = v.verdict;
						summaryByGoal.set(v.goalId, entry);
					}
				}
				const focusSeconds = (focusByDate[date] ?? []).reduce(
					(sum, session) =>
						!hasFilter || (session.goalId !== null && selectedGoalIds.has(session.goalId))
							? sum + session.elapsedSeconds
							: sum,
					0
				);
				return {
					date,
					weekday: colWeekdayFormatter.format(utcDate),
					shortDate: colDateFormatter.format(utcDate),
					fullDate: colFullFormatter.format(utcDate),
					focusSeconds,
					reachable: !visibleDates || visibleDates.has(date),
					summaryByGoal
				};
			})
	);

	const showFocusRow = $derived(columns.some((col) => col.focusSeconds > 0));

	$effect(() => {
		if (columns.length > 0 && activeCol >= columns.length) activeCol = columns.length - 1;
		if (goals.length > 0 && activeRow >= goals.length) activeRow = goals.length - 1;
	});

	const scrollToEnd: Attachment<HTMLDivElement> = (el) => {
		// Start scrolled to the newest date on narrow screens instead of oldest empty columns.
		el.scrollLeft = el.scrollWidth;
	};

	function handleCellKeydown(event: KeyboardEvent, row: number, col: number) {
		let nextRow = row;
		let nextCol = col;
		if (event.key === 'ArrowRight') nextCol = Math.min(columns.length - 1, col + 1);
		else if (event.key === 'ArrowLeft') nextCol = Math.max(0, col - 1);
		else if (event.key === 'ArrowDown') nextRow = Math.min(goals.length - 1, row + 1);
		else if (event.key === 'ArrowUp') nextRow = Math.max(0, row - 1);
		else if (event.key === 'Home') nextCol = 0;
		else if (event.key === 'End') nextCol = columns.length - 1;
		else return;

		event.preventDefault();
		activeRow = nextRow;
		activeCol = nextCol;
		const table = (event.currentTarget as HTMLElement).closest('table');
		table
			?.querySelector<HTMLButtonElement>(`button[data-row="${nextRow}"][data-col="${nextCol}"]`)
			?.focus();
	}

	function cellLabel(goalTitle: string, fullDate: string, summary: CellSummary | undefined) {
		const verdictLabel =
			summary?.verdict === 'enough'
				? 'enough'
				: summary?.verdict === 'not_enough'
					? 'not enough'
					: summary?.verdict === 'day_off'
						? 'day off'
						: (summary?.total ?? 0) > 0
							? 'unreviewed'
							: 'no entry';
		const countLabel =
			summary && summary.total > 0 ? `, ${summary.done} of ${summary.total} done` : '';
		return `${goalTitle}, ${fullDate}: ${verdictLabel}${countLabel}`;
	}
</script>

<div class="space-y-1.5">
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		{@attach scrollToEnd}
		tabindex="0"
		role="region"
		aria-labelledby={captionId}
		class="overflow-x-auto overscroll-x-contain rounded-xl border border-base-300 bg-base-100"
	>
		<table class="w-full min-w-max border-separate border-spacing-0 text-xs">
			<caption id={captionId} class="sr-only">
				Overview of daily progress by goal
			</caption>
			<thead>
				<tr>
					<th
						scope="col"
						class="sticky left-0 z-10 border-b border-base-300 bg-base-100 px-3 py-2 text-left text-[11px] font-semibold tracking-wide text-base-content/60 uppercase"
					>
						Goal
					</th>
					{#each columns as col (col.date)}
						<th scope="col" class="border-b border-base-300 px-1 py-1.5 text-center font-normal">
							<button
								type="button"
								disabled={!col.reachable}
								class="flex w-full min-w-9 flex-col items-center rounded-md px-1 py-0.5 text-[11px] leading-tight text-base-content/70 transition hover:bg-base-200 hover:text-base-content disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
								title={col.reachable ? `Jump to ${col.fullDate}` : `${col.fullDate} (filtered out)`}
								onclick={() => onJumpToDate(col.date)}
							>
								<span class="font-medium text-base-content/50">{col.weekday}</span>
								<span class="tabular-nums">{col.shortDate}</span>
							</button>
						</th>
					{/each}
				</tr>
			</thead>
			<tbody aria-label="Filter Journey by goal">
				{#each goals as goal, rowIdx (goal.id)}
					{const isSelected = $derived(Boolean(goal.id !== null && selectedGoalIds.has(goal.id)))}
					{const dimmed = $derived(hasFilter && !isSelected)}
					<tr>
						<th
							scope="row"
							class="sticky left-0 z-10 border-b border-base-200 bg-base-100 px-2.5 py-1.5 text-left font-medium"
						>
							<button
								type="button"
								aria-pressed={isSelected}
								class={[
									'flex max-w-44 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left transition hover:bg-base-200',
									isSelected ? 'bg-base-200 ring-1 ring-base-content/30' : '',
									dimmed ? 'opacity-45' : ''
								]}
								onclick={() => onToggleGoal(goal)}
							>
								<span
									class="inline-flex size-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold goal-contrast"
									style="background-color: {goal.color}; --goal-color: {goal.color}"
								>
									{goal.orderNumber}
								</span>
								<span class="truncate text-xs text-base-content">{goal.title}</span>
							</button>
						</th>
						{#each columns as col, colIdx (col.date)}
							{const summary = $derived(
								goal.id !== null ? col.summaryByGoal.get(goal.id) : undefined
							)}
							{const label = $derived(cellLabel(goal.title, col.fullDate, summary))}
							{const isRoving = $derived(rowIdx === activeRow && colIdx === activeCol)}
							<td class="border-b border-base-200 px-1 py-1.5 text-center">
								<button
									type="button"
									data-row={rowIdx}
									data-col={colIdx}
									tabindex={isRoving ? 0 : -1}
									disabled={!col.reachable}
									aria-label={label}
									title={label}
									class={[
										'mx-auto flex h-7 min-w-8 items-center justify-center rounded-md px-1 font-mono text-[11px] font-semibold tabular-nums transition hover:ring-1 hover:ring-base-content/30 disabled:cursor-default disabled:hover:ring-0',
										summary?.verdict === 'enough'
											? 'goal-surface-soft goal-tint-text'
											: summary?.verdict === 'not_enough'
												? 'bg-base-200 text-base-content/75'
												: summary?.verdict === 'day_off'
													? 'border border-dashed border-base-300 text-base-content/55'
													: (summary?.total ?? 0) > 0
														? 'border border-base-300 text-base-content/75'
														: 'text-base-content/40',
										dimmed ? 'opacity-45' : ''
									]}
									style={summary?.verdict === 'enough' ? `--goal-color: ${goal.color}` : ''}
									onfocus={() => {
										activeRow = rowIdx;
										activeCol = colIdx;
									}}
									onkeydown={(e) => handleCellKeydown(e, rowIdx, colIdx)}
									onclick={() => onJumpToDate(col.date)}
								>
									{#if summary?.verdict === 'day_off'}
										–
									{:else if summary && summary.total > 0}
										{summary.done}/{summary.total}
									{:else if summary?.verdict === 'enough'}
										✓
									{:else}
										·
									{/if}
								</button>
							</td>
						{/each}
					</tr>
				{/each}
				{#if showFocusRow}
					<tr>
						<th
							scope="row"
							class="sticky left-0 z-10 bg-base-100 px-3 py-1.5 text-left text-[11px] font-semibold tracking-wide text-base-content/60 uppercase"
						>
							Focus
						</th>
						{#each columns as col (col.date)}
							<td class="px-1 py-1.5 text-center text-[11px] text-base-content/65 tabular-nums">
								{col.focusSeconds > 0 ? formatShortDuration(col.focusSeconds) : '·'}
							</td>
						{/each}
					</tr>
				{/if}
			</tbody>
		</table>
	</div>
	<p class="px-1 text-[11px] text-base-content/65">
		Tinted = enough · Muted = not enough · Dashed = day off · Outlined = unreviewed · Click a goal
		row to filter
	</p>
</div>
