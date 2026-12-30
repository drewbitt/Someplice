import type { Goal, Intention } from '../orpc/types';

export const intentionMatchKey = (goalId: number, text: string) =>
	`${goalId}|${text
		.replace(/ ⟶ .*$/, '')
		.trim()
		.toLowerCase()}`;

// A completed copy resolves earlier attempts, but a new attempt on a later
// day starts a fresh sequence. Compare day labels, not wall-clock save times.
const unresolvedIntentions = (recent: Intention[]) => {
	const completedDays = new Map<string, string>();
	for (const intention of recent) {
		if (intention.status !== 'done') continue;
		const key = intentionMatchKey(intention.goalId, intention.text);
		const day = intention.date.slice(0, 10);
		if (day > (completedDays.get(key) ?? '')) completedDays.set(key, day);
	}
	return recent.filter(
		(intention) =>
			intention.status !== 'done' &&
			intention.date.slice(0, 10) >
				(completedDays.get(intentionMatchKey(intention.goalId, intention.text)) ?? '')
	);
};

export const pendingMissDays = (recent: Intention[]) => {
	const daysByKey = new Map<string, Set<string>>();
	for (const intention of unresolvedIntentions(recent)) {
		if (intention.status !== 'pending') continue;
		const key = intentionMatchKey(intention.goalId, intention.text);
		const days = daysByKey.get(key) ?? new Set<string>();
		days.add(intention.date.slice(0, 10));
		daysByKey.set(key, days);
	}
	return daysByKey;
};

export interface NotDoneGroup {
	representative: Intention;
	missCount: number;
}

export const groupNotDones = (recent: Intention[]): NotDoneGroup[] => {
	const groups = new Map<string, { representative: Intention; days: Set<string> }>();
	for (const intention of unresolvedIntentions(recent)) {
		const key = intentionMatchKey(intention.goalId, intention.text);
		const group = groups.get(key) ?? { representative: intention, days: new Set<string>() };
		// A deliberate "not today" is recoverable, but isn't a missed commitment.
		if (intention.status === 'pending') group.days.add(intention.date.slice(0, 10));
		if (intention.date > group.representative.date) group.representative = intention;
		groups.set(key, group);
	}
	return [...groups.values()].map(({ representative, days }) => ({
		representative,
		missCount: days.size
	}));
};

export const filterNotDoneGroups = (
	grouped: NotDoneGroup[],
	goals: Goal[],
	plannedIntentions: Intention[],
	isSkipped: (intention: Intention) => boolean
): NotDoneGroup[] => {
	const activeGoalIds = new Set(
		goals
			.filter((goal) => goal.active === 1 && goal.orderNumber > 0 && goal.id !== null)
			.map((goal) => goal.id!)
	);
	const planned = new Set(plannedIntentions.map((i) => intentionMatchKey(i.goalId, i.text)));
	return grouped.filter(
		(group) =>
			activeGoalIds.has(group.representative.goalId) &&
			!isSkipped(group.representative) &&
			!planned.has(intentionMatchKey(group.representative.goalId, group.representative.text))
	);
};
