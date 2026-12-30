import type { Transaction } from 'kysely';
import { getDb } from '#lib/db/db.js';
import type { UserId } from '#lib/types/auth.js';
import type { DB } from '#lib/types/data.js';
import { assertOwnedGoals, authed } from '../base.js';
import { z } from 'zod';

export const PUBLIC_DRAFT_COLUMNS = [
	'id',
	'goalId',
	'orderNumber',
	'text',
	'subIntentionQualifier',
	'createdAt',
	'updatedAt'
] as const;

export const SubIntentionQualifierSchema = z
	.string()
	.regex(/^[a-z]{0,3}$/)
	.nullable()
	.optional()
	.default(null)
	.transform((v) => v || null);

export const DraftItemInputSchema = z.object({
	goalId: z.int().positive(),
	orderNumber: z.int().positive(),
	text: z.string().trim().min(1).max(1000),
	subIntentionQualifier: SubIntentionQualifierSchema
});

export const DraftRowSchema = z.object({
	id: z.int().positive(),
	goalId: z.int().positive(),
	orderNumber: z.int().positive(),
	text: z.string(),
	subIntentionQualifier: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string()
});

export type DraftRow = z.output<typeof DraftRowSchema>;

export type ReplaceDraftItem = {
	goalId: number;
	text: string;
	subIntentionQualifier: string | null;
};

export async function replaceUserDrafts(
	trx: Transaction<DB>,
	userId: UserId,
	items: ReadonlyArray<ReplaceDraftItem>,
	options?: { skipOwnershipCheck?: boolean }
): Promise<DraftRow[]> {
	if (items.length === 0) {
		await trx.deleteFrom('intention_drafts').where('userId', '=', userId).execute();
		return [];
	}

	if (!options?.skipOwnershipCheck) {
		await assertOwnedGoals(
			trx,
			userId,
			items.map((item) => item.goalId)
		);
	}

	await trx.deleteFrom('intention_drafts').where('userId', '=', userId).execute();

	const nowIso = new Date().toISOString();
	const inserted = await trx
		.insertInto('intention_drafts')
		.values(
			items.map((item, idx) => ({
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
}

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
			return await getDb()
				.transaction()
				.execute((trx) => replaceUserDrafts(trx, context.user.id, input.items));
		}),

	clear: authed.handler(async ({ context }): Promise<{ cleared: number }> => {
		const result = await getDb()
			.deleteFrom('intention_drafts')
			.where('userId', '=', context.user.id)
			.executeTakeFirst();
		return { cleared: Number(result.numDeletedRows) };
	})
};
