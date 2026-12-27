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
