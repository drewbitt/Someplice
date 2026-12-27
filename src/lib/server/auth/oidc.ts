import { randomBytes } from 'node:crypto';
import * as client from 'openid-client';
import { z } from 'zod';
import type { Kysely } from 'kysely';
import type { DB } from '#lib/types/data.js';
import { asUserId, DEFAULT_USER_ID, type AuthUser, type UserRole } from '#lib/types/auth.js';
import {
	getOidcConfig,
	getPublicOrigin,
	isSignupAllowed,
	isSignupExplicitlyDisabled
} from './config.js';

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

/** Extracts safe diagnostic fields from an OIDC error without exposing tokens or HTTP bodies. */
export function describeOidcError(error: unknown): Record<string, string | number> {
	if (error instanceof OidcAuthError) {
		return { name: 'OidcAuthError', code: error.code, message: error.message };
	}
	if (error instanceof Error) {
		const info: Record<string, string | number> = {
			name: error.name,
			message: error.message
		};
		const record = error as Error & {
			code?: unknown;
			error?: unknown;
			status?: unknown;
			cause?: unknown;
		};
		if (typeof record.code === 'string') info.code = record.code;
		if (typeof record.error === 'string') info.oauthError = record.error;
		if (typeof record.status === 'number') info.status = record.status;
		if (record.cause instanceof Error && record.cause.message) info.cause = record.cause.message;
		return info;
	}
	return { name: 'UnknownError', message: 'Non-Error thrown during OIDC flow' };
}

const DISCOVERY_TTL_MS = 60 * 60 * 1000;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

interface CachedDiscovery {
	key: string;
	config: client.Configuration;
	expiresAt: number;
}

let cachedDiscovery: CachedDiscovery | null = null;
let pendingDiscovery: { key: string; promise: Promise<client.Configuration> } | null = null;

export function resetOidcCache(): void {
	cachedDiscovery = null;
	pendingDiscovery = null;
}

function allowInsecureIssuer(issuerUrl: URL): boolean {
	if (issuerUrl.protocol !== 'http:') return false;
	if (process.env.SOMEPLICE_OIDC_ALLOW_INSECURE?.trim().toLowerCase() === 'true') {
		return true;
	}
	return LOOPBACK_HOSTS.has(issuerUrl.hostname.toLowerCase());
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
	let config: client.Configuration;
	if (cachedDiscovery && cachedDiscovery.key === key && now < cachedDiscovery.expiresAt) {
		config = cachedDiscovery.config;
	} else {
		if (!pendingDiscovery || pendingDiscovery.key !== key) {
			const issuerUrl = new URL(env.issuer);
			const options: client.DiscoveryRequestOptions = {};
			if (allowInsecureIssuer(issuerUrl)) {
				options.execute = [client.allowInsecureRequests];
			}
			const promise = client
				.discovery(
					issuerUrl,
					env.clientId,
					env.clientSecret,
					env.clientSecret ? client.ClientSecretBasic(env.clientSecret) : undefined,
					options
				)
				.then((discovered) => {
					cachedDiscovery = { key, config: discovered, expiresAt: Date.now() + DISCOVERY_TTL_MS };
					return discovered;
				})
				.finally(() => {
					if (pendingDiscovery?.key === key) {
						pendingDiscovery = null;
					}
				});
			pendingDiscovery = { key, promise };
		}
		config = await pendingDiscovery.promise;
	}
	const canonicalIssuer = config.serverMetadata().issuer || env.issuer;
	return {
		config,
		issuer: canonicalIssuer,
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
	// ASCII '-' (45) < '.' (46), so this range matches every `${prefix}-*` via the username index.
	const existing = await db
		.selectFrom('users')
		.select('username')
		.where((eb) =>
			eb.or([
				eb('username', '=', base),
				eb.and([eb('username', '>=', `${prefix}-`), eb('username', '<', `${prefix}.`)])
			])
		)
		.execute();
	const taken = new Set(existing.map((r) => r.username));
	if (!taken.has(base)) return base;
	for (let suffix = 1; suffix < 100; suffix++) {
		const attempt = `${prefix}-${suffix}`;
		if (!taken.has(attempt)) return attempt;
	}
	return `user-${randomBytes(6).toString('hex')}`;
}

function extractGroups(raw: unknown): string[] {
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

	const idClaims = tokens.claims();
	if (!idClaims?.sub) {
		throw new OidcAuthError('invalid_claims', 'OIDC provider did not return a subject (sub).');
	}
	const subject = idClaims.sub;
	// Profile/email claims come from UserInfo when advertised, with per-claim ID token fallback.
	const userInfo = config.serverMetadata().userinfo_endpoint
		? await client.fetchUserInfo(config, tokens.access_token, subject)
		: undefined;
	const preferredUsername = userInfo?.preferred_username ?? idClaims.preferred_username;
	const email = userInfo?.email ?? idClaims.email;
	const name = userInfo?.name ?? idClaims.name;
	const rawGroups = userInfo && 'groups' in userInfo ? userInfo.groups : idClaims.groups;
	const groups = extractGroups(rawGroups);
	if (allowedGroup && !groups.includes(allowedGroup)) {
		throw new OidcAuthError('group_denied', 'Your account is not in an allowed group.');
	}

	const preferredName =
		(typeof preferredUsername === 'string' && preferredUsername) ||
		(typeof email === 'string' && email.split('@')[0]) ||
		subject;
	const displayName =
		(typeof name === 'string' && name.trim()) ||
		(typeof preferredUsername === 'string' && preferredUsername.trim()) ||
		null;

	return await db.transaction().execute(async (trx) => {
		const linked = await trx
			.selectFrom('oauth_accounts')
			.innerJoin('users', 'users.id', 'oauth_accounts.userId')
			.select(['users.id', 'users.username', 'users.displayName', 'users.role'])
			.where('oauth_accounts.provider', '=', issuer)
			.where('oauth_accounts.providerUserId', '=', subject)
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
		// first eligible admin OIDC sign-in claim it. When adminGroup is configured,
		// non-admins must not hijack the pre-existing 'default' user's data.
		const canClaimDefault = adminGroup === undefined || groups.includes(adminGroup);
		if (canClaimDefault) {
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
							providerUserId: subject,
							userId: DEFAULT_USER_ID,
							createdAt: new Date().toISOString()
						})
						.execute();
					return { id: DEFAULT_USER_ID, username, displayName, role: 'admin' };
				}
			}
		}

		const anyUser = await trx.selectFrom('users').select('id').limit(1).executeTakeFirst();
		const isFirstUser = !anyUser;
		const signupAllowed =
			isFirstUser || isSignupAllowed() || (Boolean(allowedGroup) && !isSignupExplicitlyDisabled());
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
				providerUserId: subject,
				userId: id,
				createdAt: now
			})
			.execute();

		return { id, username, displayName, role };
	});
}
