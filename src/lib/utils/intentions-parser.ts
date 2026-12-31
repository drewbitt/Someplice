import type { Goal, Intention } from '#lib/orpc/types.js';

const INTENTION_PREFIX_RE = /^([1-9])([a-z]{0,3})\)(?![a-zA-Z0-9])/;
const INTENTION_LINE_RE = /^([1-9])([a-z]{0,3})\)\s*(\S.*)$/;

export interface ParsedIntentionLine {
	goalOrderNumber: number;
	subIntentionQualifier: string | null;
	text: string;
}

export function parseIntentionLine(line: string): ParsedIntentionLine | null {
	const match = INTENTION_LINE_RE.exec(line);
	if (!match) return null;
	return {
		goalOrderNumber: Number(match[1]),
		subIntentionQualifier: match[2] || null,
		text: match[3].trimEnd()
	};
}

export function parseIntentionDraft(
	draft: string,
	goals: Goal[],
	maxOrder: number,
	date: string
): { rows: Intention[]; valid: boolean } {
	const rows: Intention[] = [];
	let valid = true;
	for (const line of draft.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const parsed = parseIntentionLine(line);
		const goal = parsed
			? goals.find(({ orderNumber }) => orderNumber === parsed.goalOrderNumber)
			: undefined;
		if (!parsed || !goal || goal.id === null) {
			valid = false;
			continue;
		}
		rows.push({
			id: null,
			goalId: goal.id,
			orderNumber: maxOrder + rows.length + 1,
			status: 'pending',
			subIntentionQualifier: parsed.subIntentionQualifier,
			text: parsed.text,
			date
		});
	}
	return { rows, valid };
}

export type HighlightLineKind =
	| { kind: 'goal'; goal: Goal }
	| { kind: 'unknown' }
	| { kind: 'plain' };

export function classifyHighlightLine(line: string, goals: Goal[]): HighlightLineKind {
	const match = INTENTION_PREFIX_RE.exec(line);
	if (!match) return { kind: 'plain' };
	const goalOrderNumber = Number(match[1]);
	const goal = goals.find((g) => g.orderNumber === goalOrderNumber);
	return goal ? { kind: 'goal', goal } : { kind: 'unknown' };
}

/**
 * Render saved intention drafts as `N) text` shorthand lines against active goals.
 * Drafts referencing archived/inactive or missing goals are omitted so invalid `0)` lines are never emitted.
 */
export function formatDraftsAsText(
	drafts: ReadonlyArray<{ goalId: number; text: string; subIntentionQualifier: string | null }>,
	goals: ReadonlyArray<Goal>
): string {
	const activeOrderById = new Map(
		goals
			.filter((g) => g.active === 1 && g.orderNumber > 0 && g.id !== null)
			.map((g) => [g.id!, g.orderNumber])
	);
	const lines: string[] = [];
	for (const draft of drafts) {
		const orderNumber = activeOrderById.get(draft.goalId);
		if (orderNumber === undefined) continue;
		lines.push(`${orderNumber}${draft.subIntentionQualifier ?? ''}) ${draft.text}`);
	}
	return lines.join('\n');
}

const TRAILING_BARE_PREFIX_RE = /^\d+[a-z]*\)\s*$/;

export function appendDraftLine(current: string, line: string): string {
	const trimmed = current.trimEnd();
	if (!trimmed) return line;
	const lines = trimmed.split('\n');
	if (TRAILING_BARE_PREFIX_RE.test(lines[lines.length - 1])) {
		lines[lines.length - 1] = line;
		return lines.join('\n');
	}
	return `${trimmed}\n${line}`;
}

// Everything interpolated into highlight output lands in an innerHTML write, so escape
// text content and only allow injection-proof CSS color forms inline.
const escapeHtml = (text: string) =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const SAFE_CSS_COLOR = /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]+$|^[a-zA-Z]+\([^"'<>;{}\\]{1,64}\)$/;

export type IntentionLineToken =
	| { kind: 'goal'; text: string; color?: string }
	| { kind: 'unknown'; text: string }
	| { kind: 'plain'; text: string };

export function tokenizeIntentions(value: string, goals: Goal[]): IntentionLineToken[] {
	return value.split('\n').map((line) => {
		const result = classifyHighlightLine(line, goals);
		if (result.kind === 'goal') {
			return SAFE_CSS_COLOR.test(result.goal.color)
				? { kind: 'goal', text: line, color: result.goal.color }
				: { kind: 'goal', text: line };
		}
		if (result.kind === 'unknown') {
			return { kind: 'unknown', text: line };
		}
		return { kind: 'plain', text: line };
	});
}

export function highlightIntentions(value: string, goals: Goal[]): string {
	return tokenizeIntentions(value, goals)
		.map((token) => {
			const escaped = escapeHtml(token.text);
			if (token.kind === 'goal') {
				const style = token.color ? ` style="--goal-color: ${token.color}"` : '';
				return `<span class="goal__editor__span goal-text"${style}>${escaped}</span>`;
			}
			if (token.kind === 'unknown') {
				return `<span class="border-b-2 border-dashed border-blue-600">${escaped}</span>`;
			}
			return escaped;
		})
		.join('\n');
}
