import { describe, expect, it } from 'vite-plus/test';
import type { Intention } from '../orpc/types';
import { groupNotDones, intentionMatchKey, pendingMissDays } from './notDones.ts';

const intention = (over: Partial<Intention>): Intention =>
	({
		id: 1,
		goalId: 1,
		orderNumber: 1,
		status: 'pending',
		text: 'do the thing',
		subIntentionQualifier: null,
		date: '2026-09-21T10:00:00.000Z',
		...over
	}) as Intention;

describe('NotDones helpers', () => {
	it('intentionMatchKey strips only the appended strategy suffix', () => {
		expect(intentionMatchKey(1, 'Call mom')).toBe('1|call mom');
		expect(intentionMatchKey(1, 'Call mom ⟶ set an alarm')).toBe('1|call mom');
		expect(intentionMatchKey(1, 'Call mom — keep the em dash')).toBe(
			'1|call mom — keep the em dash'
		);
		expect(intentionMatchKey(1, 'call mom')).toBe(intentionMatchKey(1, 'Call mom'));
		expect(intentionMatchKey(2, 'call mom')).not.toBe(intentionMatchKey(1, 'call mom'));
	});

	it('pendingMissDays tracks distinct pending days per key and excludes deferred or completed items', () => {
		const recent = [
			intention({ id: 1, date: '2026-09-21T09:00:00.000Z' }),
			intention({ id: 2, date: '2026-09-21T12:00:00.000Z', text: 'Do the thing ⟶ a strategy' }),
			intention({ id: 3, date: '2026-09-22T09:00:00.000Z' }),
			intention({ id: 4, date: '2026-09-23T09:00:00.000Z', status: 'not_today' }),
			intention({ id: 5, date: '2026-09-23T00:00:00.000Z', status: 'done', text: 'Finished task' }),
			intention({ id: 6, goalId: 2, text: 'other', date: '2026-09-23T09:00:00.000Z' })
		];
		const days = pendingMissDays(recent);
		expect(days.get(intentionMatchKey(1, 'do the thing'))).toEqual(
			new Set(['2026-09-21', '2026-09-22'])
		);
		expect(days.get(intentionMatchKey(2, 'other'))).toEqual(new Set(['2026-09-23']));
		expect(days.get(intentionMatchKey(1, 'Finished task'))).toBeUndefined();
		expect(days.get(intentionMatchKey(2, 'missing'))).toBeUndefined();
		expect(
			pendingMissDays([
				intention({ id: 1, date: '2026-09-21T12:00:00.000Z' }),
				intention({ id: 2, date: '2026-09-22T09:00:00.000Z', status: 'done' })
			]).size
		).toBe(0);
	});

	it('groupNotDones counts distinct pending days per matched goal+text only', () => {
		const recent = [
			intention({ id: 1, date: '2026-09-21T09:00:00.000Z' }),
			intention({ id: 2, date: '2026-09-21T12:00:00.000Z', text: 'Do the thing ⟶ a strategy' }),
			intention({ id: 3, date: '2026-09-22T09:00:00.000Z' }),
			intention({ id: 4, date: '2026-09-23T09:00:00.000Z', status: 'not_today' }),
			intention({ id: 5, date: '2026-09-23T00:00:00.000Z', status: 'done', text: 'Finished task' }),
			intention({ id: 6, goalId: 2, text: 'other', date: '2026-09-23T09:00:00.000Z' })
		];
		const groups = groupNotDones(recent);
		expect(groups).toHaveLength(2);
		expect(groups.find((g) => g.representative.goalId === 1)?.missCount).toBe(2);
		expect(groups.find((g) => g.representative.goalId === 2)?.missCount).toBe(1);
	});

	it('groupNotDones groups by goal+text with the latest unresolved row representative', () => {
		const recent = [
			intention({ id: 1, date: '2026-09-21T09:00:00.000Z', orderNumber: 3 }),
			intention({ id: 2, date: '2026-09-22T09:00:00.000Z', orderNumber: 4 }),
			intention({ id: 3, date: '2026-09-22T10:00:00.000Z', status: 'done', text: 'Finished task' }),
			intention({ id: 4, goalId: 2, text: 'another', date: '2026-09-22T11:00:00.000Z' })
		];
		const groups = groupNotDones(recent);
		expect(groups).toHaveLength(2);
		expect(groups.find((g) => g.representative.goalId === 1)?.missCount).toBe(2);
		expect(groups.map((g) => Number(g.representative.id)).sort((a, b) => a - b)).toEqual([2, 4]);
	});

	it('offers deferred items without counting a deliberate deferral as a miss', () => {
		const deferred = intention({ status: 'not_today', text: 'Watch an episode' });
		expect(groupNotDones([deferred])).toEqual([{ representative: deferred, missCount: 0 }]);
	});

	it('groups pending and deferred copies together and excludes completed items', () => {
		const pending = intention({ id: 1 });
		const deferred = intention({ id: 2, date: '2026-09-22T10:00:00.000Z', status: 'not_today' });
		const done = intention({ id: 3, status: 'done', text: 'Finished task' });
		expect(groupNotDones([pending, deferred, done])).toEqual([
			{ representative: deferred, missCount: 1 }
		]);
	});

	it('completion resolves older copies and resets misses even with unsorted input', () => {
		const old = intention({ id: 1, date: '2026-09-21T12:00:00.000Z' });
		const completed = intention({ id: 2, date: '2026-09-22T09:00:00.000Z', status: 'done' });
		const sameDay = intention({ id: 3, date: '2026-09-22T12:00:00.000Z' });
		expect(groupNotDones([completed, old, sameDay])).toEqual([]);
		const fresh = intention({ id: 4, date: '2026-09-23T12:00:00.000Z' });
		expect(groupNotDones([fresh, old, completed, sameDay])).toEqual([
			{ representative: fresh, missCount: 1 }
		]);
	});
});
