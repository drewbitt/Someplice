import { json } from '@sveltejs/kit';
import { sql } from 'kysely';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import { configuredZoneNow } from '#lib/db/queries.js';
import { API_HEADERS, CreateIntentionBody, withApiAuth } from '#lib/server/api/v1.js';
import type { RequestHandler } from './$types';

const isoDateParam = z.iso.date();
const PUBLIC_INTENTION_COLUMNS = [
	'id',
	'goalId',
	'orderNumber',
	'status',
	'text',
	'subIntentionQualifier',
	'date'
] as const;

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
		async ({ auth, body }) => {
			const userId = auth.user.id;
			const created = await getDb()
				.transaction()
				.execute(async (trx) => {
					let resolvedGoalId: number;
					if (body.goalId === undefined && body.goalOrderNumber !== undefined) {
						const matched = await trx
							.selectFrom('goals')
							.select('id')
							.where('userId', '=', userId)
							.where('active', '=', 1)
							.where('orderNumber', '=', body.goalOrderNumber)
							.executeTakeFirst();
						if (!matched?.id) {
							return {
								notFound: `No active goal found at orderNumber ${body.goalOrderNumber}.`
							} as const;
						}
						resolvedGoalId = matched.id;
					} else {
						const owned = await trx
							.selectFrom('goals')
							.select('id')
							.where('id', '=', body.goalId!)
							.where('userId', '=', userId)
							.executeTakeFirst();
						if (!owned?.id) {
							return { notFound: 'Goal not found.' } as const;
						}
						resolvedGoalId = owned.id;
					}

					const now = await configuredZoneNow(trx, userId);
					const nowIso = now.toISOString();
					const day = nowIso.slice(0, 10);
					const maxRow = await trx
						.selectFrom('intentions')
						.select(sql<number>`COALESCE(MAX("orderNumber"), 0)`.as('maxOrder'))
						.where('userId', '=', userId)
						.where(sql`DATE("date")`, '=', day)
						.executeTakeFirstOrThrow();

					const intention = await trx
						.insertInto('intentions')
						.values({
							userId,
							goalId: resolvedGoalId,
							orderNumber: Number(maxRow.maxOrder) + 1,
							status: 'pending',
							text: body.text,
							subIntentionQualifier: body.subIntentionQualifier,
							date: nowIso
						})
						.returning(PUBLIC_INTENTION_COLUMNS)
						.executeTakeFirstOrThrow();

					return { intention } as const;
				});

			if ('notFound' in created) {
				return json(
					{ error: 'not_found', message: created.notFound },
					{ status: 404, headers: API_HEADERS }
				);
			}
			return json({ intention: created.intention }, { status: 201, headers: API_HEADERS });
		}
	);
