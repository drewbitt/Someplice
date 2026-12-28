import { ORPCError } from '@orpc/server';
import { JSON_SCHEMA_REGISTRY } from '@orpc/zod/zod4';
import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import { resolveDaySettings } from '#lib/db/queries.js';
import type { DB } from '#lib/types/data.js';
import type { UserId } from '#lib/types/auth.js';
import type { Goal } from '#lib/orpc/types.js';
import { dateKeyInZone } from '#lib/utils/index.js';
import { parseIntentionDraft } from '#lib/utils/intentions-parser.js';

export const PUBLIC_GOAL_COLUMNS = [
	'id',
	'active',
	'orderNumber',
	'title',
	'description',
	'color'
] as const;

export const PUBLIC_INTENTION_COLUMNS = [
	'id',
	'goalId',
	'orderNumber',
	'status',
	'text',
	'subIntentionQualifier',
	'date'
] as const;

export const PUBLIC_PRIORITY_COLUMNS = [
	'id',
	'goalId',
	'text',
	'description',
	'checkInDate',
	'createdAt',
	'completedAt',
	'reflection'
] as const;

export const PersistedId = z.number().int().positive();

export const SubIntentionQualifierSchema = z
	.string()
	.regex(/^[a-z]{0,3}$/)
	.nullable()
	.optional()
	.default(null)
	.transform((v) => v || null);

export const StructuredIntentionItemSchema = z
	.object({
		goalId: PersistedId.optional(),
		goalOrderNumber: z.number().int().min(1).max(9).optional(),
		text: z.string().trim().min(1).max(1000),
		subIntentionQualifier: SubIntentionQualifierSchema
	})
	.strict()
	.refine((v) => v.goalId !== undefined || v.goalOrderNumber !== undefined, {
		message: 'Provide either goalId or goalOrderNumber.'
	});

export type StructuredIntentionItem = z.output<typeof StructuredIntentionItemSchema>;

export const ShorthandTextInputSchema = z
	.object({
		text: z
			.string()
			.trim()
			.min(1)
			.max(8000)
			.describe('Multi-line Intend shorthand, e.g. "1) Ship PR\\n2a) Run 5k"')
	})
	.strict();

JSON_SCHEMA_REGISTRY.add(ShorthandTextInputSchema, {
	examples: [{ text: '1) Review PR\n2a) Run 5k' }]
});

export const OptionalShorthandTextInputSchema = z
	.object({
		text: z.string().max(8000).describe('Multi-line Intend shorthand (empty string clears drafts).')
	})
	.strict();

JSON_SCHEMA_REGISTRY.add(OptionalShorthandTextInputSchema, {
	examples: [{ text: '1) Prep demo\n2a) Stretch' }]
});

export const BatchCreateIntentionsInputSchema = z.union([
	ShorthandTextInputSchema,
	z
		.object({
			items: z.array(StructuredIntentionItemSchema).min(1).max(50)
		})
		.strict()
]);

export const ReplaceDraftsInputSchema = z.union([
	OptionalShorthandTextInputSchema,
	z
		.object({
			items: z.array(StructuredIntentionItemSchema).max(50)
		})
		.strict()
]);

export const AppendDraftsInputSchema = z.union([
	ShorthandTextInputSchema,
	z
		.object({
			items: z.array(StructuredIntentionItemSchema).min(1).max(50)
		})
		.strict()
]);

export function withId<T extends { id: number | null }>(row: T): Omit<T, 'id'> & { id: number } {
	return { ...row, id: row.id! };
}

export async function getDaySettingsSummary(db: Kysely<DB>, userId: UserId) {
	const { timeZone, dayStartHour } = await resolveDaySettings(db, userId);
	return {
		timeZone,
		dayStartHour,
		day: dateKeyInZone(timeZone, new Date(), dayStartHour)
	};
}

export function formatFocusState<
	T extends {
		intentions: Array<{
			id: number | null;
			goalId: number;
			text: string;
			goalTitle: string;
			goalColor: string;
		}>;
		creditIntentions: Array<{ id: number | null; text: string; goalTitle: string }>;
	}
>(state: T) {
	return {
		...state,
		intentions: state.intentions.map(withId),
		creditIntentions: state.creditIntentions.map(withId)
	};
}

export interface NormalizedIntentionItem {
	goalId: number;
	text: string;
	subIntentionQualifier: string | null;
}

/**
 * Resolves `goalId` or `goalOrderNumber` references against a single `goals` query
 * inside `trx`, enforcing tenant ownership and active-slot lookup.
 */
export async function resolveGoalIds(
	trx: Transaction<DB> | Kysely<DB>,
	userId: UserId,
	items: ReadonlyArray<StructuredIntentionItem>,
	preloadedGoals?: ReadonlyArray<{ id: number | null; active: number; orderNumber: number }>
): Promise<NormalizedIntentionItem[]> {
	const needsAllGoals = items.some((item) => item.goalId !== undefined);
	const userGoals =
		preloadedGoals && !needsAllGoals
			? preloadedGoals
			: await trx
					.selectFrom('goals')
					.select(['id', 'active', 'orderNumber'])
					.where('userId', '=', userId)
					.execute();
	const ownedGoalIds = new Set(userGoals.flatMap((g) => (g.id === null ? [] : [g.id])));
	const activeByOrder = new Map(
		userGoals.filter((g) => g.active === 1 && g.id !== null).map((g) => [g.orderNumber, g.id!])
	);

	return items.map((item) => {
		let goalId = item.goalId;
		if (goalId !== undefined) {
			if (!ownedGoalIds.has(goalId)) {
				throw new ORPCError('NOT_FOUND', { message: 'Goal not found.' });
			}
		} else {
			goalId = activeByOrder.get(item.goalOrderNumber!);
			if (goalId === undefined) {
				throw new ORPCError('NOT_FOUND', {
					message: `No active goal found at orderNumber ${item.goalOrderNumber}.`
				});
			}
		}
		return {
			goalId,
			text: item.text,
			subIntentionQualifier: item.subIntentionQualifier
		};
	});
}

/**
 * Parses Intend shorthand lines against active goals and enforces batch limits (<= 50 items, <= 1000 chars).
 */
export function parseShorthandItems(
	text: string,
	activeGoals: Goal[],
	options: { allowEmpty: boolean; label: string }
): NormalizedIntentionItem[] {
	if (!text.trim()) {
		if (options.allowEmpty) return [];
		throw new ORPCError('BAD_REQUEST', {
			message: `Invalid ${options.label} shorthand. Use lines like "1) Task" or "2a) Subtask" matching active goal numbers.`
		});
	}
	const parsed = parseIntentionDraft(text, activeGoals, 0, '');
	if (!parsed.valid || parsed.rows.length === 0) {
		throw new ORPCError('BAD_REQUEST', {
			message: `Invalid ${options.label} shorthand. Use lines like "1) Task" or "2a) Subtask" matching active goal numbers.`
		});
	}
	if (parsed.rows.length > 50) {
		throw new ORPCError('BAD_REQUEST', {
			message: `${options.label === 'draft' ? 'Draft list' : 'Batch create'} supports at most 50 intentions.`
		});
	}
	if (parsed.rows.some((r) => r.text.length > 1000)) {
		throw new ORPCError('BAD_REQUEST', {
			message: 'Each intention text must be at most 1000 characters.'
		});
	}
	return parsed.rows.map((r) => ({
		goalId: r.goalId,
		text: r.text,
		subIntentionQualifier: r.subIntentionQualifier
	}));
}
