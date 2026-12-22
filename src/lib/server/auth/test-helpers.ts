import type { Kysely } from 'kysely';
import type { DB } from '#lib/types/data.js';
import type { Context } from '#lib/orpc/context.js';
import { asUserId, DEFAULT_USER_ID, type AuthUser, type UserId } from '#lib/types/auth.js';

export const DEFAULT_TEST_USER: AuthUser = {
	id: DEFAULT_USER_ID,
	username: 'default',
	displayName: 'Default User',
	role: 'admin'
};

export function testContext(user: AuthUser = DEFAULT_TEST_USER): Context {
	return { user, sessionId: null };
}

export async function seedTestUser(
	db: Kysely<DB>,
	user: Partial<AuthUser> & { id?: UserId } = {}
): Promise<AuthUser> {
	const id = user.id ?? DEFAULT_USER_ID;
	const full: AuthUser = {
		id,
		username: user.username ?? (id === DEFAULT_USER_ID ? 'default' : `user-${id}`),
		displayName: user.displayName ?? null,
		role: user.role ?? 'admin'
	};
	await db
		.insertInto('users')
		.values({
			...full,
			createdAt: new Date().toISOString()
		})
		.onConflict((oc) => oc.column('id').doNothing())
		.execute();
	return full;
}

export function createTestUser(id: string, username: string): AuthUser {
	return {
		id: asUserId(id),
		username,
		displayName: username,
		role: 'user'
	};
}
