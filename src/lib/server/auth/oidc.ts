import { randomBytes } from 'node:crypto';
import * as client from 'openid-client';
import { z } from 'zod';
import type { Kysely } from 'kysely';
import type { DB } from '#lib/types/data.js';
import { asUserId, DEFAULT_USER_ID, type AuthUser, type UserRole } from '#lib/types/auth.js';
import { getOidcConfig, getPublicOrigin, isSignupAllowed } from './config.js';

export const OIDC_STATE_COOKIE = 'someplice_oidc_state';

export const OidcLoginStateSchema = z.object({
	codeVerifier: z.string().min(1),
	state: z.string().min(1),
	nonce: z.string().min(1),
	next: z.string()
});

export type OidcLoginState = z.output<typeof OidcLoginStateSchema>;

export class OidcAuthError extends Error {
	readonly code: 'not_configured' | 'signup_disabled' | 'group_denied' | 'invalid_claims';
	constructor(
		code: 'not_configured' | 'signup_disabled' | 'group_denied' | 'invalid_claims',
		message: string
	) {
		super(message);
		this.code = code;
	}
}

const DISCOVERY_TTL_MS = 60 * 60 * 1000;

interface CachedDiscovery {
	key: string;
	config: client.Configuration;
	expiresAt: number;
}

let cachedDiscovery: CachedDiscovery | null = null;

export function resetOidcCache(): void {
	cachedDiscovery = null;
}

export async function getOidcClientConfig(): Promise<{
	config: client.Configuration;
	issuer: string;
	scopes: string;
	allowedGroup?: string;
	adminGroup?: string;
}> {
	const env = getOidcConfig();
	if (!env) {
		throw new OidcAuthError('not_configured', 'OIDC is not configured.');
	}
	const key = `${env.issuer}|${env.clientId}|${env.clientSecret ?? ''}`;
	const now = Date.now();
	if (!cachedDiscovery || cachedDiscovery.key !== key || now >= cachedDiscovery.expiresAt) {
		const options: client.DiscoveryRequestOptions = {};
		if (env.issuer.startsWith('http://')) {
			options.execute = [client.allowInsecureRequests];
		}
		const config = await client.discovery(
			new URL(env.issuer),
			env.clientId,
			env.clientSecret,
			undefined,
			options
		);
		cachedDiscovery = { key, config, expiresAt: now + DISCOVERY_TTL_MS };
	}
	return {
		config: cachedDiscovery.config,
		issuer: env.issuer,
		scopes: env.scopes,
		allowedGroup: env.allowedGroup,
		adminGroup: env.adminGroup
	};
}

export function oidcCallbackUrl(origin: string): string {
	return `${getPublicOrigin(origin)}/auth/oidc/callback`;
}

export async function buildOidcLoginRedirect(
	origin: string,
	next: string
): Promise<{ authorizationUrl: URL; oidcState: OidcLoginState }> {
	const { config, scopes } = await getOidcClientConfig();
	const codeVerifier = client.randomPKCECodeVerifier();
	const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
	const state = client.randomState();
	const nonce = client.randomNonce();

	const authorizationUrl = client.buildAuthorizationUrl(config, {
		redirect_uri: oidcCallbackUrl(origin),
		scope: scopes,
		code_challenge: codeChallenge,
		code_challenge_method: 'S256',
		state,
		nonce
	});

	return {
		authorizationUrl,
		oidcState: { codeVerifier, state, nonce, next }
	};
}

export async function buildOidcLogoutUrl(origin: string): Promise<URL | null> {
	try {
		const { config } = await getOidcClientConfig();
		if (!config.serverMetadata().end_session_endpoint) {
			return null;
		}
		return client.buildEndSessionUrl(config, {
			post_logout_redirect_uri: `${getPublicOrigin(origin)}/login`
		});
	} catch {
		return null;
	}
}

function normalizeUsername(raw: string): string {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 32);
	return cleaned.length >= 2 ? cleaned : `user-${randomBytes(4).toString('hex')}`;
}

async function pickUniqueUsername(db: Kysely<DB>, candidate: string): Promise<string> {
	const base = normalizeUsername(candidate);
	const prefix = base.slice(0, 26);
	const existing = await db
		.selectFrom('users')
		.select('username')
		.where((eb) => eb.or([eb('username', '=', base), eb('username', 'like', `${prefix}-%`)]))
		.execute();
	const taken = new Set(existing.map((r) => r.username));
	if (!taken.has(base)) return base;
	for (let suffix = 1; suffix < 100; suffix++) {
		const attempt = `${prefix}-${suffix}`;
		if (!taken.has(attempt)) return attempt;
	}
	return `user-${randomBytes(6).toString('hex')}`;
}

function extractGroups(claims: Record<string, unknown>): string[] {
	const raw = claims.groups;
	if (Array.isArray(raw)) {
		return raw.filter((g): g is string => typeof g === 'string');
	}
	return [];
}

export async function completeOidcCallback(
	db: Kysely<DB>,
	currentUrl: URL,
	expected: Pick<OidcLoginState, 'codeVerifier' | 'state' | 'nonce'>
): Promise<AuthUser> {
	const { config, issuer, allowedGroup, adminGroup } = await getOidcClientConfig();
	const tokens = await client.authorizationCodeGrant(config, currentUrl, {
		pkceCodeVerifier: expected.codeVerifier,
		expectedState: expected.state,
		expectedNonce: expected.nonce,
		idTokenExpected: true
	});

	const claims = tokens.claims();
	if (!claims?.sub) {
		throw new OidcAuthError('invalid_claims', 'OIDC provider did not return a subject (sub).');
	}

	const groups = extractGroups(claims as Record<string, unknown>);
	if (allowedGroup && !groups.includes(allowedGroup)) {
		throw new OidcAuthError('group_denied', 'Your account is not in an allowed group.');
	}

	const providerSub = claims.sub;
	const preferredName =
		(typeof claims.preferred_username === 'string' && claims.preferred_username) ||
		(typeof claims.email === 'string' && claims.email.split('@')[0]) ||
		providerSub;
	const displayName =
		(typeof claims.name === 'string' && claims.name.trim()) ||
		(typeof claims.preferred_username === 'string' && claims.preferred_username.trim()) ||
		null;

	return await db.transaction().execute(async (trx) => {
		const linked = await trx
			.selectFrom('oauth_accounts')
			.innerJoin('users', 'users.id', 'oauth_accounts.userId')
			.select(['users.id', 'users.username', 'users.displayName', 'users.role'])
			.where('oauth_accounts.provider', '=', issuer)
			.where('oauth_accounts.providerUserId', '=', providerSub)
			.executeTakeFirst();

		if (linked) {
			if (adminGroup !== undefined) {
				const desiredRole: UserRole = groups.includes(adminGroup) ? 'admin' : 'user';
				if (linked.role !== desiredRole) {
					await trx
						.updateTable('users')
						.set({ role: desiredRole })
						.where('id', '=', linked.id)
						.execute();
					return { ...linked, role: desiredRole };
				}
			}
			return linked;
		}

		// If an upgraded single-user DB has an unclaimed 'default' user, let the
		// first OIDC sign-in claim it and become the instance admin.
		const defaultUser = await trx
			.selectFrom('users')
			.select(['id', 'username', 'displayName', 'role'])
			.where('id', '=', DEFAULT_USER_ID)
			.executeTakeFirst();

		if (defaultUser) {
			const defaultLinks = await trx
				.selectFrom('oauth_accounts')
				.select('userId')
				.where('userId', '=', DEFAULT_USER_ID)
				.executeTakeFirst();

			if (!defaultLinks) {
				const username = await pickUniqueUsername(trx, preferredName);
				await trx
					.updateTable('users')
					.set({ username, displayName, role: 'admin' })
					.where('id', '=', DEFAULT_USER_ID)
					.execute();
				await trx
					.insertInto('oauth_accounts')
					.values({
						provider: issuer,
						providerUserId: providerSub,
						userId: DEFAULT_USER_ID,
						createdAt: new Date().toISOString()
					})
					.execute();
				return { id: DEFAULT_USER_ID, username, displayName, role: 'admin' };
			}
		}

		const anyUser = await trx.selectFrom('users').select('id').limit(1).executeTakeFirst();
		const isFirstUser = !anyUser;
		const signupExplicitlyDisabled =
			process.env.SOMEPLICE_ALLOW_SIGNUP?.trim().toLowerCase() === 'false';
		const signupAllowed =
			isFirstUser || isSignupAllowed() || (Boolean(allowedGroup) && !signupExplicitlyDisabled);
		if (!signupAllowed) {
			throw new OidcAuthError(
				'signup_disabled',
				'New account signups are disabled on this instance.'
			);
		}

		const id = asUserId(randomBytes(16).toString('base64url'));
		const username = await pickUniqueUsername(trx, preferredName);
		const role: UserRole =
			isFirstUser || (adminGroup !== undefined && groups.includes(adminGroup)) ? 'admin' : 'user';
		const now = new Date().toISOString();

		await trx
			.insertInto('users')
			.values({ id, username, displayName, role, createdAt: now })
			.execute();
		await trx
			.insertInto('oauth_accounts')
			.values({
				provider: issuer,
				providerUserId: providerSub,
				userId: id,
				createdAt: now
			})
			.execute();

		return { id, username, displayName, role };
	});
}
