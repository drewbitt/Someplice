import type { RequestEvent } from '@sveltejs/kit';
import { trpcLoad } from '#lib/trpc/middleware/trpc-load.js';

export function recentIntentions(event: RequestEvent, day: Date) {
	const endDate = new Date(day);
	endDate.setUTCDate(endDate.getUTCDate() - 1);
	const startDate = new Date(endDate);
	startDate.setUTCDate(startDate.getUTCDate() - 2);
	return trpcLoad(event, (caller) => caller.intentions.list({ startDate, endDate }));
}
