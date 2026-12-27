import type { Goal, Intention } from '../orpc/types';

export const adjustToUTCStartAndEndOfDay = (start: Date, end: Date) => {
	const adjustDate = (
		date: Date,
		hours: number,
		minutes: number,
		seconds: number,
		milliseconds: number
	) => {
		const newDate = new Date(
			Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
		);
		newDate.setUTCHours(hours, minutes, seconds, milliseconds);
		return newDate;
	};

	return {
		startDate: adjustDate(start, 0, 0, 0, 0),
		endDate: adjustDate(end, 23, 59, 59, 999)
	};
};

const utcWeekdayFormatter = new Intl.DateTimeFormat('en-US', {
	weekday: 'long',
	timeZone: 'UTC'
});

const wallClockFormatters = new Map<string, Intl.DateTimeFormat>();
const weekdayFormatters = new Map<string, Intl.DateTimeFormat>();
const MAX_CACHED_FORMATTERS = 64;

function getWallClockFormatter(timeZone: string): Intl.DateTimeFormat {
	let formatter = wallClockFormatters.get(timeZone);
	if (!formatter) {
		if (wallClockFormatters.size >= MAX_CACHED_FORMATTERS) {
			wallClockFormatters.clear();
		}
		formatter = new Intl.DateTimeFormat('en-US', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hourCycle: 'h23'
		});
		wallClockFormatters.set(timeZone, formatter);
	}
	return formatter;
}

function getWeekdayFormatter(timeZone: string): Intl.DateTimeFormat {
	let formatter = weekdayFormatters.get(timeZone);
	if (!formatter) {
		if (weekdayFormatters.size >= MAX_CACHED_FORMATTERS) {
			weekdayFormatters.clear();
		}
		formatter = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone });
		weekdayFormatters.set(timeZone, formatter);
	}
	return formatter;
}

export const dayOfWeekFromDate = (date: Date) => utcWeekdayFormatter.format(date);

/**
 * The instant's wall-clock fields in `timeZone`, expressed as a Date whose
 * UTC components equal those fields (the codebase's fake-Z convention:
 * `toISOString()` reads back the zone-local wall time). When `dayStartHour > 0`
 * and the local hour is before `dayStartHour`, the calendar date shifts back
 * by one day so late-night work stays on the previous logical day.
 */
export const wallClockInZone = (
	timeZone: string,
	instant: Date = new Date(),
	dayStartHour = 0
): Date => {
	if (typeof Temporal !== 'undefined') {
		const zdt = Temporal.Instant.fromEpochMilliseconds(instant.getTime()).toZonedDateTimeISO(
			timeZone
		);
		const day =
			dayStartHour > 0 && zdt.hour < dayStartHour
				? zdt.toPlainDate().subtract({ days: 1 })
				: zdt.toPlainDate();
		return new Date(
			Date.UTC(day.year, day.month - 1, day.day, zdt.hour, zdt.minute, zdt.second, zdt.millisecond)
		);
	}
	const parts = getWallClockFormatter(timeZone).formatToParts(instant);
	const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
	const hour = part('hour');
	const dayOffset = dayStartHour > 0 && hour < dayStartHour ? -1 : 0;
	return new Date(
		Date.UTC(
			part('year'),
			part('month') - 1,
			part('day') + dayOffset,
			hour,
			part('minute'),
			part('second'),
			instant.getMilliseconds()
		)
	);
};

/** `YYYY-MM-DD` logical day key for the instant in `timeZone` with optional `dayStartHour` rollover. */
export const dateKeyInZone = (
	timeZone: string,
	instant: Date = new Date(),
	dayStartHour = 0
): string => {
	if (typeof Temporal !== 'undefined') {
		const zdt = Temporal.Instant.fromEpochMilliseconds(instant.getTime()).toZonedDateTimeISO(
			timeZone
		);
		const day =
			dayStartHour > 0 && zdt.hour < dayStartHour
				? zdt.toPlainDate().subtract({ days: 1 })
				: zdt.toPlainDate();
		return day.toString();
	}
	return wallClockInZone(timeZone, instant, dayStartHour).toISOString().slice(0, 10);
};

/** `YYYY-MM-DD` key for the day before `dateKey` (pure label math). */
export const previousDateKey = (dateKey: string): string => {
	if (typeof Temporal !== 'undefined') {
		return Temporal.PlainDate.from(dateKey).subtract({ days: 1 }).toString();
	}
	const day = new Date(`${dateKey}T00:00:00.000Z`);
	day.setUTCDate(day.getUTCDate() - 1);
	return day.toISOString().slice(0, 10);
};

/** Long weekday name for the instant in `timeZone`. */
export const dayOfWeekInZone = (timeZone: string, instant: Date = new Date()): string =>
	getWeekdayFormatter(timeZone).format(instant);

export const lightenHSL = (color: string, amount: number): string =>
	`hsl(from ${color} h s calc(l + (100 - l) * ${amount}))`;

export const goalColorForIntention = (intention: Pick<Intention, 'goalId'>, goals: Goal[]) => {
	const goal = goals.find((goal) => goal.id === intention.goalId);
	if (goal) {
		return goal.color;
	}
	return 'black';
};

export const goalOrderNumberForId = (goalId: number, goals: Goal[]) => {
	const goal = goals.find((goal) => goal.id === goalId);
	if (goal) {
		return goal.orderNumber;
	}
	return -1;
};

export const readableTextColor = (color: string): string => `contrast-color(${color})`;

// A journey day needs active goals plus inactive goals that have intentions that
// day (e.g. a goal archived the same day), otherwise they render as "-1)".
export const goalsForJourneyDay = (
	active: Goal[],
	inactive: Goal[],
	intentions: Intention[],
	extraGoalIds: Iterable<number> = []
): Goal[] => {
	const referencedGoalIds = new Set(intentions.map((intention) => intention.goalId));
	for (const goalId of extraGoalIds) {
		referencedGoalIds.add(goalId);
	}
	const activeIds = new Set(active.map((goal) => goal.id));
	const extra = inactive.filter(
		(goal) => goal.id !== null && referencedGoalIds.has(goal.id) && !activeIds.has(goal.id)
	);
	return [...active, ...extra].sort((a, b) => a.orderNumber - b.orderNumber);
};
