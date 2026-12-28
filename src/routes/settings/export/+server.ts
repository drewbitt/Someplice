import { error } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { buildUserExport } from '#lib/server/export.js';
import { dateKeyInZone } from '#lib/utils/index.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user) {
		error(401, 'Authentication required');
	}
	const payload = await buildUserExport(getDb(), locals.user);
	const day = dateKeyInZone(payload.user.timeZone, new Date(), payload.user.dayStartHour);
	return new Response(JSON.stringify(payload, null, 2), {
		status: 200,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'content-disposition': `attachment; filename="someplice-export-${day}.json"`,
			'cache-control': 'no-store'
		}
	});
};
