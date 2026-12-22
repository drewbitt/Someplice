import { json } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { getConfiguredTimeZone } from '#lib/db/queries.js';
import { elapsedSeconds } from '#lib/focus.js';
import { API_HEADERS, requireApiAuth } from '#lib/server/api/v1.js';
import { dateKeyInZone } from '#lib/utils/index.js';
import type { RequestHandler } from './$types';

function formatPlainText(data: {
	day: string;
	goals: Array<{ id: number | null; orderNumber: number; title: string }>;
	intentions: Array<{
		id: number | null;
		goalId: number;
		text: string;
		status: string;
	}>;
	timer: {
		kind: string;
		status: string;
		remainingSeconds: number;
		intentionText: string | null;
	} | null;
}): string {
	const goalOrder = new Map(data.goals.map((g) => [g.id, g.orderNumber]));
	const lines: string[] = [`Today (${data.day})`];

	if (data.timer) {
		const mins = Math.floor(data.timer.remainingSeconds / 60);
		const secs = data.timer.remainingSeconds % 60;
		const label = data.timer.intentionText ? ` — ${data.timer.intentionText}` : '';
		lines.push(
			`Timer: ${data.timer.kind} (${data.timer.status}, ${mins}m${String(secs).padStart(2, '0')}s left)${label}`
		);
	} else {
		lines.push('Timer: idle');
	}

	lines.push('', 'Intentions:');
	if (data.intentions.length === 0) {
		lines.push('  (none)');
	} else {
		for (const item of data.intentions) {
			const mark = item.status === 'done' ? '[x]' : item.status === 'not_today' ? '[-]' : '[ ]';
			const slot = goalOrder.get(item.goalId);
			const prefix = slot ? `${slot}) ` : '';
			lines.push(`- ${mark} ${prefix}${item.text}`);
		}
	}

	lines.push('', 'Goals:');
	if (data.goals.length === 0) {
		lines.push('  (none)');
	} else {
		for (const goal of data.goals) {
			lines.push(`- ${goal.orderNumber}) ${goal.title}`);
		}
	}

	return `${lines.join('\n')}\n`;
}

export const GET: RequestHandler = async ({ request, locals, url }) => {
	const authResult = await requireApiAuth(request, locals, 'today:read');
	if (!authResult.ok) return authResult.response;

	const userId = authResult.auth.user.id;
	const data = await getDb()
		.transaction()
		.execute(async (db) => {
			const now = Date.now();
			const day = dateKeyInZone(await getConfiguredTimeZone(db, userId), new Date(now));
			const [goals, intentions, active] = await Promise.all([
				db
					.selectFrom('goals')
					.select(['id', 'title', 'color', 'orderNumber'])
					.where('userId', '=', userId)
					.where('active', '=', 1)
					.orderBy('orderNumber')
					.execute(),
				db
					.selectFrom('intentions')
					.select(['id', 'goalId', 'text', 'status', 'orderNumber', 'subIntentionQualifier'])
					.where('userId', '=', userId)
					.where('date', '>=', `${day}T00:00:00.000Z`)
					.where('date', '<=', `${day}T23:59:59.999Z`)
					.orderBy('orderNumber')
					.execute(),
				db
					.selectFrom('focus_sessions')
					.select([
						'kind',
						'status',
						'day',
						'intentionId',
						'intentionText',
						'plannedSeconds',
						'elapsedSeconds',
						'lastStartedAt'
					])
					.where('userId', '=', userId)
					.where('status', 'in', ['running', 'paused'])
					.executeTakeFirst()
			]);
			const remaining = active ? active.plannedSeconds - elapsedSeconds(active, now) : 0;
			const timer =
				active && remaining > 0
					? {
							kind: active.kind,
							status: active.status,
							startedOn: active.day,
							intentionId: active.intentionId,
							intentionText: active.intentionText,
							remainingSeconds: Math.ceil(remaining),
							endsAt:
								active.lastStartedAt === null
									? null
									: new Date(
											active.lastStartedAt + (active.plannedSeconds - active.elapsedSeconds) * 1000
										).toISOString()
						}
					: null;

			const nextAction = intentions.find((i) => i.status === 'pending') ?? null;
			return { day, goals, intentions, nextAction, timer };
		});

	const wantsText =
		url.searchParams.get('format') === 'text' ||
		(request.headers.get('accept')?.includes('text/plain') &&
			!request.headers.get('accept')?.includes('application/json'));

	if (wantsText) {
		return new Response(formatPlainText(data), {
			headers: { ...API_HEADERS, 'content-type': 'text/plain; charset=utf-8' }
		});
	}

	return json(data, { headers: API_HEADERS });
};
