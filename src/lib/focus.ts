// Shared clock arithmetic. Database timestamps are real UTC milliseconds, unlike
// the fake-Z wall dates used to label intention days.
export const FOCUS_KINDS = ['pomodoro', 'hourglass', 'break'] as const;
export const FOCUS_STATUSES = ['running', 'paused', 'completed', 'cancelled'] as const;
export const MAX_FOCUS_MINUTES = 180;
export const MAX_POMODOROS_PER_LONG_BREAK = 12;
export const FOCUS_DEFAULTS = {
	workMinutes: 25,
	hourglassMinutes: 25,
	shortBreakMinutes: 5,
	longBreakMinutes: 20,
	longBreakEvery: 4,
	defaultMode: 'pomodoro' as 'pomodoro' | 'hourglass',
	soundEnabled: true
};

const DURATION_PATTERN = /\b(\d+(?:\.\d+)?)\s*(?:(hours?|hrs?|h)|(minutes?|mins?|m))\b/i;

/** Detects an explicit duration mention in an intention (e.g. "15 min", "1.5 hours") within allowed timer bounds. */
export function detectDurationMinutes(text: string): number | null {
	const match = DURATION_PATTERN.exec(text);
	if (!match) return null;
	const amount = Number(match[1]);
	if (!Number.isFinite(amount) || amount <= 0) return null;
	const minutes = Math.round(match[2] ? amount * 60 : amount);
	return minutes >= 1 && minutes <= MAX_FOCUS_MINUTES ? minutes : null;
}

export interface FocusCredits {
	day: string;
	byIntention: Record<number, { pomodoros: number; seconds: number }>;
}

export function createSessionId(): string {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	// Self-hosted installations can use HTTP on a LAN, where randomUUID is
	// unavailable. getRandomValues is also available in insecure contexts.
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface ClockSession {
	plannedSeconds: number;
	elapsedSeconds: number;
	lastStartedAt: number | null;
}

export function elapsedSeconds(session: ClockSession, now: number): number {
	return Math.min(
		session.plannedSeconds,
		session.elapsedSeconds +
			(session.lastStartedAt === null ? 0 : Math.max(0, (now - session.lastStartedAt) / 1000))
	);
}

export function formatClock(seconds: number): string {
	const whole = Math.max(0, Math.ceil(seconds));
	return `${Math.floor(whole / 60)
		.toString()
		.padStart(2, '0')}:${(whole % 60).toString().padStart(2, '0')}`;
}

export function timerEndsAtMs(session: ClockSession & { status: string }): number | null {
	if (session.status !== 'running' || session.lastStartedAt == null) return null;
	const remainingMs = Math.max(0, session.plannedSeconds - session.elapsedSeconds) * 1000;
	return session.lastStartedAt + remainingMs;
}

const endTimeFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatEndTime(endsAtMs: number, timeZone?: string): string {
	const key = timeZone || '__default__';
	let formatter = endTimeFormatters.get(key);
	if (!formatter) {
		const options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
		if (timeZone) {
			try {
				formatter = new Intl.DateTimeFormat(undefined, { ...options, timeZone });
			} catch {
				// Fall back to runtime default zone if an invalid IANA zone is provided.
			}
		}
		formatter ??= new Intl.DateTimeFormat(undefined, options);
		endTimeFormatters.set(key, formatter);
	}
	return formatter.format(new Date(endsAtMs));
}

export function formatSessionEndTime(
	session: (ClockSession & { status: string }) | null | undefined,
	timeZone?: string
): string {
	if (!session) return '';
	const endsAt = timerEndsAtMs(session);
	return endsAt === null ? '' : formatEndTime(endsAt, timeZone);
}

export function formatPomodoros(count: number): string {
	return `${count} ${count === 1 ? 'Pomodoro' : 'Pomodoros'}`;
}
