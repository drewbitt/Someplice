import { orpcLoad } from '#lib/orpc/load.js';
import type { PageServerLoad } from './$types';

export const load = ((event) => {
	event.depends('app:journey');
	return orpcLoad(event, async (caller) => {
		const [{ window, oldestLoadedDate, hasMore }, priorities, goals] = await Promise.all([
			caller.journey.page(),
			caller.priorities.list({ activeOnly: true }),
			caller.goals.list(1)
		]);
		return { ...window, oldestLoadedDate, hasMore, priorities, goals };
	});
}) satisfies PageServerLoad;
