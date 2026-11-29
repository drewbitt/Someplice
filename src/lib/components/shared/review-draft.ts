import { beforeNavigate } from '$app/navigation';
import type { Intention, IntentionStatus, VerdictValue } from '#lib/trpc/types.js';

type NewOutcome = Omit<Intention, 'id'>;
export type VerdictEdit = { verdict: VerdictValue | null; note: string | null };

export function guardReviewDraft(isDirty: () => boolean) {
	beforeNavigate((navigation) => {
		if (navigation.shallow || !isDirty()) return;
		if (navigation.willUnload || !confirm('Discard unsaved review changes?')) navigation.cancel();
	});
}

export function updateOutcomeDraft(
	rows: NewOutcome[],
	{ goalId, texts }: { goalId: number | null; texts: string[] },
	date: string,
	maxOrderNumber: number
): NewOutcome[] {
	if (goalId === null) return rows;

	// Draft outcomes share the day's order numbers across all goals.
	const updated = rows.filter((row) => row.goalId !== goalId);
	for (const text of texts) {
		if (text) {
			updated.push({
				goalId,
				text,
				date,
				status: 'done',
				subIntentionQualifier: null,
				orderNumber: 0
			});
		}
	}
	return updated.map((row, index) => ({ ...row, orderNumber: maxOrderNumber + 1 + index }));
}

export function stageReviewStatus(
	statuses: Map<number, IntentionStatus>,
	saved: Intention | undefined,
	next: IntentionStatus
) {
	if (saved?.id == null) return;
	if (saved.status === next) statuses.delete(saved.id);
	else statuses.set(saved.id, next);
}

export function reviewPayload(
	date: string,
	newIntentions: NewOutcome[],
	statuses: ReadonlyMap<number, IntentionStatus>,
	verdictEdits: ReadonlyMap<number, VerdictEdit>
) {
	return {
		outcome: { date, reviewed: 1 },
		newIntentions,
		statuses: Array.from(statuses, ([intentionId, status]) => ({ intentionId, status })),
		verdictEdits: Array.from(verdictEdits, ([goalId, edit]) => ({ goalId, ...edit }))
	};
}
