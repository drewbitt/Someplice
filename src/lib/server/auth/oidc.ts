import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import * as client from 'openid-client';
import { z } from 'zod';
import type { Kysely } from 'kysely';
import type { DB } from '#lib/types/data.js';
import {
	asUserId,
	DEFAULT_USER_ID,
	type AuthUser,
	type UserId,
	type UserRole
} from '#lib/types/auth.js';
import {
	getOidcConfig,
	getPublicOrigin,
	isSignupAllowed,
	isSignupExplicitlyDisabled
} from './config.js';

export const OIDC_STATE_TTL_MS = 10 * 60 * 1000;
const EPHEMERAL_STATE_KEY = randomBytes(32);

export function oidcStateCookieName(isSecure: boolean): string {
	return isSecure ? '__Host-someplice_oidc_state' : 'someplice_oidc_state';
}

export const OidcLoginStateSchema = z.object({
	codeVerifier: z.string().min(1),
	state: z.string().min(1),
	nonce: z.string().min(1),
	next: z.string(),
	expiresAt: z.number().int()
});

export type OidcLoginState = z.output<typeof OidcLoginStateSchema>;

function oidcStateMacKey(): Buffer {
	const secret = process.env.SOMEPLICE_OIDC_CLIENT_SECRET?.trim();
	return secret
		? createHmac('sha256', secret).update('someplice-oidc-state-v1').digest()
		: EPHEMERAL_STATE_KEY;
}

function signStatePayload(payload: string): string {
	return createHmac('sha256', oidcStateMacKey()).update(payload).digest('base64url');
}

export function encodeOidcStateCookie(state: OidcLoginState): string {
	const payload = Buffer.from(JSON.stringify(state), 'utf8').toString('base64url');
	return `${payload}.${signStatePayload(payload)}`;
}

export function decodeOidcStateCookie(
	raw: string | undefined,
	now = Date.now()
): OidcLoginState | null {
	if (!raw) return null;
	const dot = raw.indexOf('.');
	if (dot <= 0 || dot !== raw.lastIndexOf('.')) return null;
	const payload = raw.slice(0, dot);
	const sig = raw.slice(dot + 1);
	const expectedSig = signStatePayload(payload);
	const sigBuf = Buffer.from(sig, 'utf8');
	const expectedBuf = Buffer.from(expectedSig, 'utf8');
	if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
		return null;
	}
	try {
		const parsed = OidcLoginStateSchema.parse(
			JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
		);
		return now <= parsed.expiresAt ? parsed : null;
	} catch {
		return null;
	}
}

type OidcAuthErrorCode = 'not_configured' | 'signup_disabled' | 'group_denied' | 'invalid_claims';

export class OidcAuthError extends Error {
	readonly code: OidcAuthErrorCode;
	constructor(code: OidcAuthErrorCode, message: string) {
		super(message);
		this.code = code;
	}
}

/** Extracts safe diagnostic fields from an OIDC error without exposing tokens or HTTP bodies. */
export function describeOidcError(error: unknown): Record<string, string | number> {
	if (!(error instanceof Error)) {
		return { name: 'UnknownError', message: 'Non-Error thrown during OIDC flow' };
	}
	const info: Record<string, string | number> = {
		name: error instanceof OidcAuthError ? 'OidcAuthError' : error.name,
		message: error.message
	};
	const record = error as { code?: unknown; error?: unknown; status?: unknown; cause?: unknown };
	if (typeof record.code === 'string') info.code = record.code;
	if (typeof record.error === 'string') info.oauthError = record.error;
	if (typeof record.status === 'number') info.status = record.status;
	if (record.cause instanceof Error && record.cause.message) info.cause = record.cause.message;
	return info;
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
	return (
		issuerUrl.protocol === 'http:' &&
		(process.env.SOMEPLICE_OIDC_ALLOW_INSECURE?.trim().toLowerCase() === 'true' ||
			LOOPBACK_HOSTS.has(issuerUrl.hostname.toLowerCase()))
	);
}

export async function getOidcClientConfig() {
	const env = getOidcConfig();
	if (!env) {
		throw new OidcAuthError('not_configured', 'OIDC is not configured.');
	}
	const result = (config: client.Configuration) => ({
		config,
		issuer: config.serverMetadata().issuer || env.issuer,
		scopes: env.scopes,
		allowedGroup: env.allowedGroup,
		adminGroup: env.adminGroup
	});
	const key = `${env.issuer}|${env.clientId}|${env.clientSecret ?? ''}`;
	if (cachedDiscovery && cachedDiscovery.key === key && Date.now() < cachedDiscovery.expiresAt) {
		return result(cachedDiscovery.config);
	}
	if (!pendingDiscovery || pendingDiscovery.key !== key) {
		const issuerUrl = new URL(env.issuer);
		const options: client.DiscoveryRequestOptions = allowInsecureIssuer(issuerUrl)
			? { execute: [client.allowInsecureRequests] }
			: {};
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
				if (pendingDiscovery?.key === key) pendingDiscovery = null;
			});
		pendingDiscovery = { key, promise };
	}
	return result(await pendingDiscovery.promise);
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
		oidcState: { codeVerifier, state, nonce, next, expiresAt: Date.now() + OIDC_STATE_TTL_MS }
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

const extractGroups = (raw: unknown): string[] =>
	Array.isArray(raw) ? raw.filter((g): g is string => typeof g === 'string') : [];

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
		const now = new Date().toISOString();
		const linkAccount = (userId: UserId) =>
			trx
				.insertInto('oauth_accounts')
				.values({ provider: issuer, providerUserId: subject, userId, createdAt: now })
				.execute();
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
					await linkAccount(DEFAULT_USER_ID);
					return { id: DEFAULT_USER_ID, username, displayName, role: 'admin' };
				}
			}
		}

		const anyUser = await trx.selectFrom('users').select('id').limit(1).executeTakeFirst();
		const isFirstUser = !anyUser;
		const isAdminByGroup = adminGroup !== undefined && groups.includes(adminGroup);
		const canBootstrapFirstUser = isFirstUser && (adminGroup === undefined || isAdminByGroup);
		const signupAllowed =
			canBootstrapFirstUser ||
			isSignupAllowed() ||
			(Boolean(allowedGroup) && !isSignupExplicitlyDisabled());
		if (!signupAllowed) {
			throw new OidcAuthError(
				'signup_disabled',
				'New account signups are disabled on this instance.'
			);
		}

		const id = asUserId(randomBytes(16).toString('base64url'));
		const username = await pickUniqueUsername(trx, preferredName);
		const role: UserRole =
			adminGroup !== undefined
				? isAdminByGroup
					? 'admin'
					: 'user'
				: isFirstUser
					? 'admin'
					: 'user';
		await trx
			.insertInto('users')
			.values({ id, username, displayName, role, createdAt: now })
			.execute();
		await linkAccount(id);

		return { id, username, displayName, role };
	});
}
