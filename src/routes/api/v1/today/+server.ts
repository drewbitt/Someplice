import { createHash, timingSafeEqual } from 'node:crypto';
import { json } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { getConfiguredTimeZone } from '#lib/db/queries.js';
import { elapsedSeconds } from '#lib/focus.js';
import { dateKeyInZone } from '#lib/utils/index.js';
import type { RequestHandler } from './$types';

const headers = { 'cache-control': 'no-store' };
const digest = (value: string) => createHash('sha256').update(value).digest();

export const GET: RequestHandler = async ({ request }) => {
	const token = process.env.SOMEPLICE_API_TOKEN;
	if (!token) return json({ error: 'not_found' }, { status: 404, headers });

	const credential = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
	if (!credential || !timingSafeEqual(digest(credential), digest(token))) {
		return json(
			{ error: 'unauthorized' },
			{ status: 401, headers: { ...headers, 'www-authenticate': 'Bearer' } }
		);
	}

	const data = await getDb()
		.transaction()
		.execute(async (db) => {
			const now = Date.now();
			const day = dateKeyInZone(await getConfiguredTimeZone(db), new Date(now));
			const [goals, intentions, active] = await Promise.all([
				db
					.selectFrom('goals')
					.select(['id', 'title', 'color', 'orderNumber'])
					.where('active', '=', 1)
					.orderBy('orderNumber')
					.execute(),
				db
					.selectFrom('intentions')
					.select(['id', 'goalId', 'text', 'status', 'orderNumber', 'subIntentionQualifier'])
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

			return { day, goals, intentions, timer };
		});
	return json(data, { headers });
};
