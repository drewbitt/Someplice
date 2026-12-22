import { json } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { getConfiguredTimeZone } from '#lib/db/queries.js';
import { API_HEADERS, withApiAuth } from '#lib/server/api/v1.js';
import { dateKeyInZone } from '#lib/utils/index.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	withApiAuth(event, {}, async ({ auth }) => {
		const { user, scopes } = auth;
		const timeZone = await getConfiguredTimeZone(getDb(), user.id);
		const day = dateKeyInZone(timeZone, new Date());

		return json(
			{
				id: user.id,
				username: user.username,
				displayName: user.displayName,
				role: user.role,
				timeZone,
				day,
				scopes
			},
			{ headers: API_HEADERS }
		);
	});
