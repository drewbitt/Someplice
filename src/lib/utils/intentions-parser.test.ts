import { describe, expect, it } from 'vite-plus/test';
import type { Goal } from '#lib/orpc/types.js';
import {
	appendDraftLine,
	classifyHighlightLine,
	formatDraftsAsText,
	highlightIntentions,
	parseIntentionDraft,
	parseIntentionLine,
	tokenizeIntentions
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

	describe('formatDraftsAsText', () => {
		it('formats active-goal drafts and skips archived or missing goals', () => {
			const withArchived: Goal[] = [
				...goals,
				{ id: 30, active: 0, orderNumber: 0, title: 'Archived', description: null, color: '#999' }
			];
			expect(
				formatDraftsAsText(
					[
						{ goalId: 10, text: 'Run 5k', subIntentionQualifier: null },
						{ goalId: 30, text: 'Should skip archived', subIntentionQualifier: null },
						{ goalId: 99, text: 'Should skip missing', subIntentionQualifier: null },
						{ goalId: 20, text: 'Write tests', subIntentionQualifier: 'a' }
					],
					withArchived
				)
			).toBe('1) Run 5k\n2a) Write tests');
			expect(formatDraftsAsText([], goals)).toBe('');
		});
	});

	describe('appendDraftLine', () => {
		it('replaces a trailing bare goal prefix instead of stacking blank prefix lines', () => {
			expect(appendDraftLine('', '1) ')).toBe('1) ');
			expect(appendDraftLine('1)', '2) ')).toBe('2) ');
			expect(appendDraftLine('1)   ', '2) ')).toBe('2) ');
			expect(appendDraftLine('1) Run\n2a) ', '3) ')).toBe('1) Run\n3) ');
			expect(appendDraftLine('1) Run', '2) ')).toBe('1) Run\n2) ');
		});
	});

	describe('tokenizeIntentions', () => {
		it('classifies lines and strips unsafe CSS colors', () => {
			const unsafeGoals: Goal[] = [
				{
					id: 1,
					active: 1,
					orderNumber: 1,
					title: 'Unsafe',
					description: null,
					color: 'red;background:url(x)'
				},
				goals[1]
			];
			expect(tokenizeIntentions('1) Unsafe\n2) Work\n3) Unknown\nPlain', unsafeGoals)).toEqual([
				{ kind: 'goal', text: '1) Unsafe' },
				{ kind: 'goal', text: '2) Work', color: '#3b82f6' },
				{ kind: 'unknown', text: '3) Unknown' },
				{ kind: 'plain', text: 'Plain' }
			]);
		});
	});

	describe('highlightIntentions', () => {
		it('escapes HTML and guards CSS color values', () => {
			const unsafeGoals: Goal[] = [
				{
					id: 1,
					active: 1,
					orderNumber: 1,
					title: 'Unsafe',
					description: null,
					color: 'red;background:url(x)'
				}
			];
			const html = highlightIntentions('1) <script>\n3) Unknown\nPlain & text', [
				...unsafeGoals,
				goals[1]
			]);
			expect(html).toContain('<span class="goal__editor__span goal-text">1) &lt;script&gt;</span>');
			expect(html).not.toContain('background:url');
			expect(html).toContain(
				'<span class="border-b-2 border-dashed border-blue-600">3) Unknown</span>'
			);
			expect(html).toContain('Plain &amp; text');
		});
	});
});
