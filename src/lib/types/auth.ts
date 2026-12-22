declare const userIdBrand: unique symbol;
declare const sessionIdHashBrand: unique symbol;

export type UserId = string & { readonly [userIdBrand]: true };
export type SessionIdHash = string & { readonly [sessionIdHashBrand]: true };

export const USER_ROLES = ['admin', 'user'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const DEFAULT_USER_ID = 'default' as UserId;

export const asUserId = (value: string): UserId => value as UserId;
export const asSessionIdHash = (value: string): SessionIdHash => value as SessionIdHash;

export interface AuthUser {
	id: UserId;
	username: string;
	displayName: string | null;
	role: UserRole;
}
