import type { PageServerLoad } from './$types';
import { orpcLoad } from '#lib/orpc/load.js';

export const load = (async (event) => {
	const [goals, inactiveGoals, priorities] = await Promise.all([
		orpcLoad(event, (t) => t.goals.list()),
		orpcLoad(event, (t) => t.goals.listGoalsSortedByDate(0)),
		orpcLoad(event, (t) => t.priorities.list({ activeOnly: true }))
	]);
	return { goals, inactiveGoals, priorities };
}) satisfies PageServerLoad;
