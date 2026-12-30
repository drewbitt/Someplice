import { afterEach, expect, it, vi } from 'vite-plus/test';
import {
	createSessionId,
	detectDurationMinutes,
	elapsedSeconds,
	formatClock,
	formatEndTime,
	timerEndsAtMs
} from './focus.js';

afterEach(() => vi.unstubAllGlobals());

it('can create retry IDs on HTTP LAN installations without randomUUID', () => {
	const getRandomValues = crypto.getRandomValues.bind(crypto);
	vi.stubGlobal('crypto', { getRandomValues });
	const first = createSessionId();
	expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	expect(createSessionId()).not.toBe(first);
});

it('clamps clock skew and oversleep while rounding display time upwards', () => {
	const session = { plannedSeconds: 60, elapsedSeconds: 10, lastStartedAt: 1000 };
	expect(elapsedSeconds(session, 0)).toBe(10);
	expect(elapsedSeconds(session, 100_000)).toBe(60);
	expect(formatClock(59.1)).toBe('01:00');
	expect(formatClock(-1)).toBe('00:00');
});

it('detects bounded duration mentions in intention text', () => {
	expect(detectDurationMinutes('Do yoga for 15 minutes')).toBe(15);
	expect(detectDurationMinutes('Read 1.5 hours')).toBe(90);
	expect(detectDurationMinutes('Quick 10m triage')).toBe(10);
	expect(detectDurationMinutes('Fix 404 error')).toBeNull();
	expect(detectDurationMinutes('Run 500 minutes')).toBeNull();
});

it('computes and formats timer completion wall-clock time', () => {
	const start = Date.UTC(2026, 11, 29, 15, 0, 0);
	expect(
		timerEndsAtMs({
			status: 'running',
			lastStartedAt: start,
			plannedSeconds: 1500,
			elapsedSeconds: 300
		})
	).toBe(start + 1200 * 1000);
	expect(
		timerEndsAtMs({
			status: 'running',
			lastStartedAt: start,
			plannedSeconds: 60,
			elapsedSeconds: 90
		})
	).toBe(start);
	expect(
		timerEndsAtMs({
			status: 'paused',
			lastStartedAt: null,
			plannedSeconds: 1500,
			elapsedSeconds: 300
		})
	).toBeNull();
	expect(
		timerEndsAtMs({
			status: 'running',
			lastStartedAt: null,
			plannedSeconds: 1500,
			elapsedSeconds: 0
		})
	).toBeNull();

	expect(formatEndTime(start + 20 * 60_000, 'UTC')).toMatch(/3:20|15:20/);
	expect(formatEndTime(start + 20 * 60_000, 'Invalid/Timezone')).toMatch(/\d{1,2}:20/);
});
