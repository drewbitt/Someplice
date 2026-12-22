import { json } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { API_HEADERS, PatchIntentionBody, withApiAuth } from '#lib/server/api/v1.js';
import type { RequestHandler } from './$types';

const PUBLIC_INTENTION_COLUMNS = [
	'id',
	'goalId',
	'orderNumber',
	'status',
	'text',
	'subIntentionQualifier',
	'date'
] as const;

function parseId(raw: string): number | null {
	if (!/^\d+$/.test(raw)) return null;
	const id = Number(raw);
	return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export const PATCH: RequestHandler = (event) =>
	withApiAuth(
		event,
		{ scope: 'intentions:write', body: PatchIntentionBody },
		async ({ auth, body }) => {
			const id = parseId(event.params.id);
			if (id === null) {
				return json(
					{ error: 'bad_request', message: 'Invalid intention id.' },
					{ status: 400, headers: API_HEADERS }
				);
			}

			const updates: { status?: typeof body.status; text?: string } = {};
			if (body.status !== undefined) updates.status = body.status;
			if (body.text !== undefined) updates.text = body.text;

			const updated = await getDb()
				.updateTable('intentions')
				.set(updates)
				.where('id', '=', id)
				.where('userId', '=', auth.user.id)
				.returning(PUBLIC_INTENTION_COLUMNS)
				.executeTakeFirst();

			if (!updated) {
				return json(
					{ error: 'not_found', message: 'Intention not found.' },
					{ status: 404, headers: API_HEADERS }
				);
			}

			return json({ intention: updated }, { headers: API_HEADERS });
		}
	);

export const DELETE: RequestHandler = (event) =>
	withApiAuth(event, { scope: 'intentions:write' }, async ({ caller }) => {
		const id = parseId(event.params.id);
		if (id === null) {
			return json(
				{ error: 'bad_request', message: 'Invalid intention id.' },
				{ status: 400, headers: API_HEADERS }
			);
		}
		await caller.intentions.delete(id);
		return new Response(null, { status: 204, headers: API_HEADERS });
	});
