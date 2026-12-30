import type { PageServerLoad } from './$types';
import { orpcLoad } from '#lib/orpc/load.js';

export const load = (async (event) => {
	event.depends('app:goals');
	const [goals, inactiveGoals, priorities] = await orpcLoad(event, (t) =>
		Promise.all([
			t.goals.list(),
			t.goals.listGoalsSortedByDate(0),
			t.priorities.list({ activeOnly: true })
		])
	);
	return { goals, inactiveGoals, priorities };
}) satisfies PageServerLoad;
