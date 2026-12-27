import { describe, expect, it } from 'vite-plus/test';
import type { Goal } from '#lib/orpc/types.js';
import {
	classifyHighlightLine,
	parseIntentionDraft,
	parseIntentionLine
} from './intentions-parser.js';

const goals: Goal[] = [
	{ id: 10, active: 1, orderNumber: 1, title: 'Health', description: null, color: '#22c55e' },
	{ id: 20, active: 1, orderNumber: 2, title: 'Work', description: null, color: '#3b82f6' }
];
const DATE = '2026-06-15T09:00:00.000Z';

describe('intentions-parser', () => {
	describe('parseIntentionLine', () => {
		it('parses valid goal prefixes and optional lowercase qualifiers', () => {
			expect(parseIntentionLine('1) Run 5k')).toEqual({
				goalOrderNumber: 1,
				subIntentionQualifier: null,
				text: 'Run 5k'
			});
			expect(parseIntentionLine('2a) Write spec')).toEqual({
				goalOrderNumber: 2,
				subIntentionQualifier: 'a',
				text: 'Write spec'
			});
			expect(parseIntentionLine('9abc) Ship release')).toEqual({
				goalOrderNumber: 9,
				subIntentionQualifier: 'abc',
				text: 'Ship release'
			});
			expect(parseIntentionLine('1)No space')).toEqual({
				goalOrderNumber: 1,
				subIntentionQualifier: null,
				text: 'No space'
			});
			expect(parseIntentionLine('1) Trailing spaces   ')).toEqual({
				goalOrderNumber: 1,
				subIntentionQualifier: null,
				text: 'Trailing spaces'
			});
		});

		it('rejects 0), uppercase qualifiers, 4-letter qualifiers, and empty text', () => {
			expect(parseIntentionLine('0) Invalid')).toBeNull();
			expect(parseIntentionLine('1A) Uppercase')).toBeNull();
			expect(parseIntentionLine('1abcd) Too long')).toBeNull();
			expect(parseIntentionLine('1)')).toBeNull();
			expect(parseIntentionLine('1)   ')).toBeNull();
			expect(parseIntentionLine('just text')).toBeNull();
		});
	});

	describe('parseIntentionDraft', () => {
		it('skips blank lines and assigns sequential order numbers starting after maxOrder', () => {
			const result = parseIntentionDraft('\n1) Run\r\n   \r\n2ab) Ship  \r\n', goals, 3, DATE);
			expect(result.valid).toBe(true);
			expect(result.rows).toEqual([
				{
					id: null,
					goalId: 10,
					orderNumber: 4,
					status: 'pending',
					subIntentionQualifier: null,
					text: 'Run',
					date: DATE
				},
				{
					id: null,
					goalId: 20,
					orderNumber: 5,
					status: 'pending',
					subIntentionQualifier: 'ab',
					text: 'Ship',
					date: DATE
				}
			]);
		});

		it('marks drafts invalid for unknown goal numbers or null goal ids', () => {
			expect(parseIntentionDraft('3) Unknown goal', goals, 0, DATE)).toEqual({
				rows: [],
				valid: false
			});
			expect(
				parseIntentionDraft(
					'1) Missing id',
					[
						{
							id: null,
							active: 1,
							orderNumber: 1,
							title: 'Draft',
							description: null,
							color: '#000'
						}
					],
					0,
					DATE
				)
			).toEqual({ rows: [], valid: false });
			expect(parseIntentionDraft('0) Zero\n1) Valid', goals, 0, DATE).valid).toBe(false);
		});
	});

	describe('classifyHighlightLine', () => {
		it('matches parser strictness on prefixes and goal lookup', () => {
			expect(classifyHighlightLine('1) Run', goals)).toEqual({ kind: 'goal', goal: goals[0] });
			expect(classifyHighlightLine('2abc) Ship', goals)).toEqual({ kind: 'goal', goal: goals[1] });
			expect(classifyHighlightLine('3) Unknown', goals)).toEqual({ kind: 'unknown' });
			expect(classifyHighlightLine('0) Zero', goals)).toEqual({ kind: 'plain' });
			expect(classifyHighlightLine('1A) Uppercase', goals)).toEqual({ kind: 'plain' });
			expect(classifyHighlightLine('1abcd) Too long', goals)).toEqual({ kind: 'plain' });
			expect(classifyHighlightLine('1)foo', goals)).toEqual({ kind: 'plain' });
			expect(classifyHighlightLine('plain text', goals)).toEqual({ kind: 'plain' });
		});
	});
});
