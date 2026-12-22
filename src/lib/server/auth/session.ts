import { createHash, randomBytes } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import type { Kysely } from 'kysely';
import type { DB } from '#lib/types/data.js';
import {
	asSessionIdHash,
	DEFAULT_USER_ID,
	type AuthUser,
	type SessionIdHash,
	type UserId
} from '#lib/types/auth.js';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_REFRESH_THRESHOLD_MS = SESSION_TTL_MS / 2;

export function sessionCookieName(isSecure: boolean): string {
	return isSecure ? '__Host-someplice_session' : 'someplice_session';
}

export function hashSessionToken(rawToken: string): SessionIdHash {
	return asSessionIdHash(createHash('sha256').update(rawToken).digest('hex'));
}

export function generateSessionToken(): string {
	return randomBytes(32).toString('base64url');
}

export interface CreatedSession {
	rawToken: string;
	sessionId: SessionIdHash;
	expiresAt: number;
}

export async function createSession(
	db: Kysely<DB>,
	userId: UserId,
	now: number = Date.now()
): Promise<CreatedSession> {
	const rawToken = generateSessionToken();
	const sessionId = hashSessionToken(rawToken);
	const expiresAt = now + SESSION_TTL_MS;

	await db
		.insertInto('sessions')
		.values({
			id: sessionId,
			userId,
			expiresAt,
			createdAt: now,
			lastUsedAt: now
		})
		.execute();

	return { rawToken, sessionId, expiresAt };
}

export interface ValidatedSession {
	user: AuthUser;
	sessionId: SessionIdHash;
	expiresAt: number;
	refreshed: boolean;
}

export async function validateSession(
	db: Kysely<DB>,
	rawToken: string,
	now: number = Date.now()
): Promise<ValidatedSession | null> {
	if (!rawToken) return null;
	const sessionId = hashSessionToken(rawToken);
	const row = await db
		.selectFrom('sessions')
		.innerJoin('users', 'users.id', 'sessions.userId')
		.select([
			'sessions.id as sessionId',
			'sessions.expiresAt',
			'sessions.lastUsedAt',
			'users.id as userId',
			'users.username',
			'users.displayName',
			'users.role'
		])
		.where('sessions.id', '=', sessionId)
		.executeTakeFirst();

	if (!row) return null;

	if (now >= row.expiresAt) {
		await db.deleteFrom('sessions').where('id', '=', sessionId).execute();
		return null;
	}

	let expiresAt = row.expiresAt;
	let refreshed = false;
	if (now >= row.expiresAt - SESSION_REFRESH_THRESHOLD_MS) {
		expiresAt = now + SESSION_TTL_MS;
		refreshed = true;
		await db
			.updateTable('sessions')
			.set({ expiresAt, lastUsedAt: now })
			.where('id', '=', sessionId)
			.execute();
	} else if (now - row.lastUsedAt > 5 * 60 * 1000) {
		await db.updateTable('sessions').set({ lastUsedAt: now }).where('id', '=', sessionId).execute();
	}

	return {
		user: {
			id: row.userId,
			username: row.username,
			displayName: row.displayName,
			role: row.role
		},
		sessionId,
		expiresAt,
		refreshed
	};
}

export async function invalidateSession(db: Kysely<DB>, sessionId: SessionIdHash): Promise<void> {
	await db.deleteFrom('sessions').where('id', '=', sessionId).execute();
}

export async function invalidateOtherUserSessions(
	db: Kysely<DB>,
	userId: UserId,
	keepSessionId: SessionIdHash
): Promise<void> {
	await db
		.deleteFrom('sessions')
		.where('userId', '=', userId)
		.where('id', '!=', keepSessionId)
		.execute();
}

export async function pruneExpiredSessions(
	db: Kysely<DB>,
	now: number = Date.now()
): Promise<void> {
	await db.deleteFrom('sessions').where('expiresAt', '<=', now).execute();
}

export async function ensureDefaultUser(db: Kysely<DB>): Promise<AuthUser> {
	const existing = await db
		.selectFrom('users')
		.select(['id', 'username', 'displayName', 'role'])
		.where('id', '=', DEFAULT_USER_ID)
		.executeTakeFirst();
	if (existing) {
		return existing;
	}
	await db
		.insertInto('users')
		.values({
			id: DEFAULT_USER_ID,
			username: 'default',
			displayName: 'Default User',
			role: 'admin',
			createdAt: new Date().toISOString()
		})
		.onConflict((oc) => oc.column('id').doNothing())
		.execute();
	return {
		id: DEFAULT_USER_ID,
		username: 'default',
		displayName: 'Default User',
		role: 'admin'
	};
}

export function setSessionCookie(
	cookies: Cookies,
	rawToken: string,
	expiresAt: number,
	isSecure: boolean
): void {
	cookies.set(sessionCookieName(isSecure), rawToken, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure,
		expires: new Date(expiresAt)
	});
}

export function clearSessionCookie(cookies: Cookies, isSecure: boolean): void {
	cookies.delete(sessionCookieName(isSecure), {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure
	});
}

export function readSessionCookie(cookies: Cookies, isSecure: boolean): string | null {
	return cookies.get(sessionCookieName(isSecure)) ?? null;
}
