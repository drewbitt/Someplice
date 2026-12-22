import { randomUUID } from 'node:crypto';
import { json } from '@sveltejs/kit';
import { FOCUS_DEFAULTS } from '#lib/focus.js';
import { API_HEADERS, FocusActionBody, withApiAuth } from '#lib/server/api/v1.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	withApiAuth(event, { scope: 'focus:read' }, async ({ caller }) => {
		const state = await caller.focus.state();
		return json(state, { headers: API_HEADERS });
	});

export const POST: RequestHandler = (event) =>
	withApiAuth(event, { scope: 'focus:write', body: FocusActionBody }, async ({ caller, body }) => {
		if (body.action === 'start') {
			const current = await caller.focus.state();
			const defaultMinutes =
				body.kind === 'break'
					? current.preferences.shortBreakMinutes
					: body.kind === 'hourglass'
						? current.preferences.hourglassMinutes
						: current.preferences.workMinutes;
			const next = await caller.focus.start({
				id: randomUUID(),
				kind: body.kind,
				intentionId: body.intentionId,
				minutes: body.minutes ?? defaultMinutes ?? FOCUS_DEFAULTS.workMinutes,
				preferences: current.preferences
			});
			return json(next, { headers: API_HEADERS });
		}

		const current = await caller.focus.activity();
		if (!current.active) {
			return json(
				{ error: 'conflict', message: 'No active focus timer.' },
				{ status: 409, headers: API_HEADERS }
			);
		}
		const next = await caller.focus.control({
			id: current.active.id,
			revision: current.active.revision,
			action: body.action
		});
		return json(next, { headers: API_HEADERS });
	});
