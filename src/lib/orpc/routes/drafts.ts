import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import { authed } from '../base.js';

export const PUBLIC_DRAFT_COLUMNS = [
	'id',
	'goalId',
	'orderNumber',
	'text',
	'subIntentionQualifier',
	'createdAt',
	'updatedAt'
] as const;

export const DraftItemInputSchema = z.object({
	goalId: z.number().int().positive(),
	orderNumber: z.number().int().positive(),
	text: z.string().trim().min(1).max(1000),
	subIntentionQualifier: z
		.string()
		.regex(/^[a-z]{0,3}$/)
		.nullable()
		.optional()
		.default(null)
		.transform((v) => v || null)
});

export const DraftRowSchema = z.object({
	id: z.number().int().positive(),
	goalId: z.number().int().positive(),
	orderNumber: z.number().int().positive(),
	text: z.string(),
	subIntentionQualifier: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string()
});

export type DraftRow = z.output<typeof DraftRowSchema>;

export const drafts = {
	list: authed.route({ method: 'GET' }).handler(async ({ context }): Promise<DraftRow[]> => {
		const rows = await getDb()
			.selectFrom('intention_drafts')
			.select(PUBLIC_DRAFT_COLUMNS)
			.where('userId', '=', context.user.id)
			.orderBy('orderNumber', 'asc')
			.execute();
		return rows.map((row) => ({ ...row, id: row.id! }));
	}),

	replaceAll: authed
		.input(
			z.object({
				items: z.array(DraftItemInputSchema).max(50)
			})
		)
		.handler(async ({ context, input }): Promise<DraftRow[]> => {
			const userId = context.user.id;
			return await getDb()
				.transaction()
				.execute(async (trx) => {
					if (input.items.length === 0) {
						await trx.deleteFrom('intention_drafts').where('userId', '=', userId).execute();
						return [];
					}

					const uniqueGoalIds = [...new Set(input.items.map((item) => item.goalId))];
					const ownedGoals = await trx
						.selectFrom('goals')
						.select('id')
						.where('userId', '=', userId)
						.where('id', 'in', uniqueGoalIds)
						.execute();
					if (ownedGoals.length !== uniqueGoalIds.length) {
						throw new ORPCError('NOT_FOUND', { message: 'Goal not found.' });
					}

					await trx.deleteFrom('intention_drafts').where('userId', '=', userId).execute();

					const nowIso = new Date().toISOString();
					const inserted = await trx
						.insertInto('intention_drafts')
						.values(
							input.items.map((item, idx) => ({
								userId,
								goalId: item.goalId,
								orderNumber: idx + 1,
								text: item.text,
								subIntentionQualifier: item.subIntentionQualifier,
								createdAt: nowIso,
								updatedAt: nowIso
							}))
						)
						.returning(PUBLIC_DRAFT_COLUMNS)
						.execute();

					return inserted
						.map((row) => ({ ...row, id: row.id! }))
						.toSorted((a, b) => a.orderNumber - b.orderNumber);
				});
		}),

	clear: authed.handler(async ({ context }): Promise<{ cleared: number }> => {
		const result = await getDb()
			.deleteFrom('intention_drafts')
			.where('userId', '=', context.user.id)
			.executeTakeFirst();
		return { cleared: Number(result.numDeletedRows) };
	})
};
