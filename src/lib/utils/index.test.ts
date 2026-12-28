import { describe, expect, it } from 'vite-plus/test';
import {
	adjustToUTCStartAndEndOfDay,
	dateKeyInZone,
	dayOfWeekFromDate,
	goalColorForIntention,
	goalOrderNumberForId,
	goalsForJourneyDay,
	nextDateKey,
	previousDateKey,
	wallClockInZone
} from './index.ts';
import type { Goal, Intention } from '../orpc/types';

const goal = (over: Partial<Goal>): Goal =>
	({
		id: 1,
		title: 'g',
		description: '',
		color: 'red',
		orderNumber: 1,
		active: 1,
		...over
	}) as Goal;

describe('utils', () => {
	it("wallClockInZone gives the instant's wall time in the zone as fake-Z UTC fields", () => {
		const instant = new Date('2024-06-03T20:30:00.000Z');
		// UTC+14: the wall clock is June 4 10:30 there
		expect(wallClockInZone('Pacific/Kiritimati', instant).toISOString()).toBe(
			'2024-06-04T10:30:00.000Z'
		);
		expect(wallClockInZone('America/New_York', instant).toISOString()).toBe(
			'2024-06-03T16:30:00.000Z'
		);
	});

	it("dateKeyInZone buckets the instant by the zone's calendar day", () => {
		const instant = new Date('2024-06-03T20:30:00.000Z');
		expect(dateKeyInZone('Pacific/Kiritimati', instant)).toBe('2024-06-04');
		expect(dateKeyInZone('UTC', instant)).toBe('2024-06-03');
		expect(previousDateKey('2024-06-04')).toBe('2024-06-03');
		expect(nextDateKey('2024-06-03')).toBe('2024-06-04');
		expect(nextDateKey('2026-12-31')).toBe('2027-01-01');
		expect(nextDateKey('2024-02-28')).toBe('2024-02-29');
	});

	it('respects dayStartHour rollover before and at the cutoff hour', () => {
		// 2026-03-01 01:30 in America/New_York (EST, UTC-5) -> 06:30Z
		const lateNight = new Date('2026-03-01T06:30:00.000Z');
		expect(dateKeyInZone('America/New_York', lateNight, 0)).toBe('2026-03-01');
		expect(dateKeyInZone('America/New_York', lateNight, 5)).toBe('2026-02-28');
		expect(wallClockInZone('America/New_York', lateNight, 5).toISOString()).toBe(
			'2026-02-28T01:30:00.000Z'
		);

		// 04:59 vs 05:00 exact cutoff in UTC
		expect(dateKeyInZone('UTC', new Date('2026-05-10T04:59:59.999Z'), 5)).toBe('2026-05-09');
		expect(dateKeyInZone('UTC', new Date('2026-05-10T05:00:00.000Z'), 5)).toBe('2026-05-10');

		// dayStartHour = 0 and max dayStartHour = 11
		expect(dateKeyInZone('UTC', new Date('2026-05-10T00:00:00.000Z'), 0)).toBe('2026-05-10');
		expect(dateKeyInZone('UTC', new Date('2026-05-10T10:59:59.999Z'), 11)).toBe('2026-05-09');
		expect(dateKeyInZone('UTC', new Date('2026-05-10T11:00:00.000Z'), 11)).toBe('2026-05-10');

		// Half-hour zone Asia/Kolkata (UTC+5:30): 2026-05-09T23:29Z is 04:59 IST on May 10
		expect(dateKeyInZone('Asia/Kolkata', new Date('2026-05-09T23:29:00.000Z'), 5)).toBe(
			'2026-05-09'
		);
		expect(dateKeyInZone('Asia/Kolkata', new Date('2026-05-09T23:30:00.000Z'), 5)).toBe(
			'2026-05-10'
		);

		// Exactly 05:00 in America/New_York -> flips to 2026-03-01
		const rollover = new Date('2026-03-01T10:00:00.000Z');
		expect(dateKeyInZone('America/New_York', rollover, 5)).toBe('2026-03-01');
		expect(wallClockInZone('America/New_York', rollover, 5).toISOString()).toBe(
			'2026-03-01T05:00:00.000Z'
		);

		// Year boundary (Jan 1 02:00 UTC) and leap-year March 1 (03:00 UTC)
		expect(dateKeyInZone('UTC', new Date('2026-01-01T02:00:00.000Z'), 5)).toBe('2025-12-31');
		expect(dateKeyInZone('UTC', new Date('2024-03-01T03:00:00.000Z'), 5)).toBe('2024-02-29');

		// DST spring-forward in America/Los_Angeles (2026-03-08: 04:59 PDT = 11:59Z, 05:00 PDT = 12:00Z)
		expect(dateKeyInZone('America/Los_Angeles', new Date('2026-03-08T11:59:00.000Z'), 5)).toBe(
			'2026-03-07'
		);
		expect(dateKeyInZone('America/Los_Angeles', new Date('2026-03-08T12:00:00.000Z'), 5)).toBe(
			'2026-03-08'
		);
		// DST fall-back in America/Los_Angeles (2026-11-01: 04:59 PST = 12:59Z, 05:00 PST = 13:00Z)
		expect(dateKeyInZone('America/Los_Angeles', new Date('2026-11-01T12:59:00.000Z'), 5)).toBe(
			'2026-10-31'
		);
		expect(dateKeyInZone('America/Los_Angeles', new Date('2026-11-01T13:00:00.000Z'), 5)).toBe(
			'2026-11-01'
		);
		// DST spring-forward in America/New_York (2026-03-08 03:30 EDT -> 07:30Z)
		expect(dateKeyInZone('America/New_York', new Date('2026-03-08T07:30:00.000Z'), 5)).toBe(
			'2026-03-07'
		);
		expect(dateKeyInZone('America/New_York', new Date('2026-03-08T09:00:00.000Z'), 5)).toBe(
			'2026-03-08'
		);
	});

	it('adjustToUTCStartAndEndOfDay bounds the UTC day', () => {
		const { startDate, endDate } = adjustToUTCStartAndEndOfDay(
			new Date('2024-03-10T15:30:00Z'),
			new Date('2024-03-10T15:30:00Z')
		);
		expect(startDate.toISOString()).toBe('2024-03-10T00:00:00.000Z');
		expect(endDate.toISOString()).toBe('2024-03-10T23:59:59.999Z');
	});

	it('dayOfWeekFromDate returns the UTC weekday name', () => {
		expect(dayOfWeekFromDate(new Date('2024-06-03T00:00:00Z'))).toBe('Monday');
	});

	it('goalColorForIntention falls back to black', () => {
		const goals = [goal({ id: 5, color: 'green' })];
		expect(goalColorForIntention({ goalId: 5 } as Intention, goals)).toBe('green');
		expect(goalColorForIntention({ goalId: 9 } as Intention, goals)).toBe('black');
	});

	it('goalOrderNumberForId returns -1 for unknown ids', () => {
		const goals = [goal({ id: 2, orderNumber: 7 })];
		expect(goalOrderNumberForId(2, goals)).toBe(7);
		expect(goalOrderNumberForId(99, goals)).toBe(-1);
	});

	it('goalsForJourneyDay merges in inactive goals that have intentions that day', () => {
		const active = [goal({ id: 1, orderNumber: 1 })];
		const inactive = [
			goal({ id: 2, orderNumber: 2, active: 0 }),
			goal({ id: 3, orderNumber: 3, active: 0 })
		];
		const intentions = [{ goalId: 2 } as Intention];
		expect(goalsForJourneyDay(active, inactive, intentions).map((g) => g.id)).toEqual([1, 2]);
	});

	it('goalsForJourneyDay merges inactive goals referenced by extra goal ids', () => {
		const active = [goal({ id: 1, orderNumber: 1 })];
		const inactive = [goal({ id: 2, orderNumber: 2, active: 0 })];

		expect(goalsForJourneyDay(active, inactive, [], [2]).map((g) => g.id)).toEqual([1, 2]);
	});
});
