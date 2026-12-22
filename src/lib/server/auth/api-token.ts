import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { DB } from '#lib/types/data.js';
import type { AuthUser, UserId } from '#lib/types/auth.js';
import { getAuthMode } from './config.js';
import { ensureDefaultUser } from './session.js';

export const API_SCOPES = [
	'today:read',
	'goals:read',
	'goals:write',
	'intentions:read',
	'intentions:write',
	'focus:read',
	'focus:write'
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

const TOKEN_PREFIX = 'spl_';

const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');
const sha256Buf = (value: string): Buffer => createHash('sha256').update(value).digest();

export interface CreatedApiToken {
	id: string;
	name: string;
	token: string;
	tokenPrefix: string;
	scopes: ApiScope[];
	expiresAt: number | null;
	createdAt: number;
}

export async function createApiToken(
	db: Kysely<DB>,
	userId: UserId,
	input: {
		name: string;
		scopes: ApiScope[];
		expiresAt?: number | null;
	},
	now: number = Date.now()
): Promise<CreatedApiToken> {
	const id = randomBytes(16).toString('base64url');
	const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
	const tokenPrefix = token.slice(0, 12);
	const tokenHash = sha256Hex(token);
	const uniqueScopes = [...new Set(input.scopes)];
	const expiresAt = input.expiresAt ?? null;

	await db
		.insertInto('api_tokens')
		.values({
			id,
			userId,
			name: input.name.trim(),
			tokenPrefix,
			tokenHash,
			scopes: uniqueScopes.join(' '),
			lastUsedAt: null,
			expiresAt,
			createdAt: now
		})
		.execute();

	return {
		id,
		name: input.name.trim(),
		token,
		tokenPrefix,
		scopes: uniqueScopes,
		expiresAt,
		createdAt: now
	};
}

export async function listApiTokens(db: Kysely<DB>, userId: UserId) {
	const rows = await db
		.selectFrom('api_tokens')
		.select(['id', 'name', 'tokenPrefix', 'scopes', 'lastUsedAt', 'expiresAt', 'createdAt'])
		.where('userId', '=', userId)
		.orderBy('createdAt', 'desc')
		.execute();
	return rows.map((row) => ({
		...row,
		scopes: row.scopes.split(' ').filter(Boolean) as ApiScope[]
	}));
}

export async function revokeApiToken(
	db: Kysely<DB>,
	userId: UserId,
	tokenId: string
): Promise<boolean> {
	const result = await db
		.deleteFrom('api_tokens')
		.where('id', '=', tokenId)
		.where('userId', '=', userId)
		.executeTakeFirst();
	return (result.numDeletedRows ?? 0n) > 0n;
}

export interface AuthenticatedToken {
	user: AuthUser;
	scopes: ApiScope[];
	tokenId: string | null;
}

export async function authenticateBearerToken(
	db: Kysely<DB>,
	authorizationHeader: string | null,
	now: number = Date.now()
): Promise<AuthenticatedToken | null> {
	const credential = /^Bearer (\S+)$/i.exec(authorizationHeader ?? '')?.[1];
	if (!credential) return null;

	// Check per-user hashed API tokens first.
	const tokenHash = sha256Hex(credential);
	const row = await db
		.selectFrom('api_tokens')
		.innerJoin('users', 'users.id', 'api_tokens.userId')
		.select([
			'api_tokens.id as tokenId',
			'api_tokens.scopes',
			'api_tokens.expiresAt',
			'api_tokens.lastUsedAt',
			'users.id as userId',
			'users.username',
			'users.displayName',
			'users.role'
		])
		.where('api_tokens.tokenHash', '=', tokenHash)
		.executeTakeFirst();

	if (row) {
		if (row.expiresAt !== null && now >= row.expiresAt) {
			return null;
		}
		if (row.lastUsedAt === null || now - row.lastUsedAt > 60_000) {
			await db
				.updateTable('api_tokens')
				.set({ lastUsedAt: now })
				.where('id', '=', row.tokenId)
				.execute();
		}
		return {
			user: {
				id: row.userId,
				username: row.username,
				displayName: row.displayName,
				role: row.role
			},
			scopes: row.scopes.split(' ').filter(Boolean) as ApiScope[],
			tokenId: row.tokenId
		};
	}

	// Legacy single-user SOMEPLICE_API_TOKEN fallback (only when AUTH_MODE=none).
	const legacyToken = process.env.SOMEPLICE_API_TOKEN;
	if (
		legacyToken &&
		getAuthMode() === 'none' &&
		timingSafeEqual(sha256Buf(credential), sha256Buf(legacyToken))
	) {
		const user = await ensureDefaultUser(db);
		return {
			user,
			scopes: ['today:read'],
			tokenId: null
		};
	}

	return null;
}

export function hasScope(scopes: readonly ApiScope[], required: ApiScope): boolean {
	return scopes.includes(required);
}
