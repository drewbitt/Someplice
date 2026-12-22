import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import { configuredZoneNow } from '#lib/db/queries.js';
import { API_HEADERS, CreateIntentionBody, withApiAuth } from '#lib/server/api/v1.js';
import type { RequestHandler } from './$types';

const isoDateParam = z.iso.date();

export const GET: RequestHandler = (event) =>
	withApiAuth(event, { scope: 'intentions:read' }, async ({ auth, caller }) => {
		const dateParam = event.url.searchParams.get('date');
		let targetDate: Date;
		if (dateParam) {
			if (!isoDateParam.safeParse(dateParam).success) {
				return json(
					{ error: 'bad_request', message: 'date must be a valid YYYY-MM-DD calendar date.' },
					{ status: 400, headers: API_HEADERS }
				);
			}
			targetDate = new Date(`${dateParam}T12:00:00.000Z`);
		} else {
			targetDate = await configuredZoneNow(getDb(), auth.user.id);
		}

		const intentions = await caller.intentions.list({
			startDate: targetDate,
			endDate: targetDate
		});
		return json(
			{ day: targetDate.toISOString().slice(0, 10), intentions },
			{ headers: API_HEADERS }
		);
	});

export const POST: RequestHandler = (event) =>
	withApiAuth(
		event,
		{ scope: 'intentions:write', body: CreateIntentionBody },
		async ({ auth, caller, body }) => {
			const now = await configuredZoneNow(getDb(), auth.user.id);

			let goalId = body.goalId;
			if (goalId === undefined && body.goalOrderNumber !== undefined) {
				const activeGoals = await caller.goals.list(1);
				const matched = activeGoals.find((g) => g.orderNumber === body.goalOrderNumber);
				if (!matched?.id) {
					return json(
						{
							error: 'not_found',
							message: `No active goal found at orderNumber ${body.goalOrderNumber}.`
						},
						{ status: 404, headers: API_HEADERS }
					);
				}
				goalId = matched.id;
			}

			const existing = await caller.intentions.list({ startDate: now, endDate: now });
			const nextOrder = existing.reduce((max, item) => Math.max(max, item.orderNumber), 0) + 1;

			const [created] = await caller.intentions.updateIntentions({
				intentions: [
					{
						id: null,
						goalId: goalId!,
						orderNumber: nextOrder,
						status: 'pending',
						text: body.text,
						subIntentionQualifier: body.subIntentionQualifier,
						date: now.toISOString()
					}
				]
			});
			return json({ intention: created }, { status: 201, headers: API_HEADERS });
		}
	);
