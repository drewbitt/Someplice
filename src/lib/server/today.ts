import type { RequestEvent } from '@sveltejs/kit';
import { orpcLoad } from '#lib/orpc/load.js';
import type { createServerClient } from '#lib/orpc/router.js';

export function loadRecentIntentions(caller: ReturnType<typeof createServerClient>, day: Date) {
	const endDate = new Date(day);
	endDate.setUTCDate(endDate.getUTCDate() - 1);
	const startDate = new Date(endDate);
	startDate.setUTCDate(startDate.getUTCDate() - 2);
	return caller.intentions.list({ startDate, endDate });
}

export function recentIntentions(event: RequestEvent, day: Date) {
	return orpcLoad(event, (caller) => loadRecentIntentions(caller, day));
}
