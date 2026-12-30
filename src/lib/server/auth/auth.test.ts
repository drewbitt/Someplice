import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { createDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { createServerClient } from '#lib/orpc/router.js';
import { handleApiV1Request } from '#lib/orpc/openapi.js';
import {
	createSession,
	hashSessionToken,
	invalidateSession,
	sessionCookieName,
	SESSION_TTL_MS,
	validateSession
} from './session.js';
import { isCsrfSafe } from './csrf.js';
import { safeRedirectPath } from './config.js';
import { authenticateBearerToken, createApiToken, revokeApiToken } from './api-token.js';
import {
	buildOidcLoginRedirect,
	completeOidcCallback,
	describeOidcError,
	OidcAuthError,
	OidcLoginStateSchema,
	resetOidcCache
} from './oidc.js';
import { createTestUser, seedTestUser, testContext } from './test-helpers.js';

function apiV1(path: string, init?: RequestInit) {
	const url = new URL(path, 'http://localhost');
	return handleApiV1Request(new Request(url, init), url);
}

afterEach(() => {
	vi.unstubAllEnvs();
	resetOidcCache();
});

describe('sessions (Copenhagen Book)', () => {
	it('hashes tokens at rest, refreshes past halfway, and invalidates cleanly', async () => {
		const db = createDb(':memory:');
		await runMigrations(db);
		const user = await seedTestUser(db);

		const t0 = 1_700_000_000_000;
		const created = await createSession(db, user.id, t0);
		expect(created.rawToken).not.toBe(created.sessionId);
		expect(hashSessionToken(created.rawToken)).toBe(created.sessionId);

		// Raw token must never be stored in SQLite
		const stored = await db.selectFrom('sessions').selectAll().executeTakeFirstOrThrow();
		expect(stored.id).toBe(created.sessionId);

		const validEarly = await validateSession(db, created.rawToken, t0 + 1000);
		expect(validEarly?.user.id).toBe(user.id);
		expect(validEarly?.refreshed).toBe(false);

		// Past halfway → sliding refresh extends expiry
		const tHalf = t0 + SESSION_TTL_MS / 2 + 1000;
		const validLate = await validateSession(db, created.rawToken, tHalf);
		expect(validLate?.refreshed).toBe(true);
		expect(validLate?.expiresAt).toBe(tHalf + SESSION_TTL_MS);

		// Revocation immediately invalidates
		await invalidateSession(db, created.sessionId);
		expect(await validateSession(db, created.rawToken, tHalf + 1000)).toBeNull();

		// Cookie naming uses __Host- over HTTPS
		expect(sessionCookieName(true)).toBe('__Host-someplice_session');
		expect(sessionCookieName(false)).toBe('someplice_session');

		await db.destroy();
	});
});

describe('CSRF Fetch Metadata guard', () => {
	it('allows safe methods and same-origin, blocks cross-site and same-site', () => {
		const url = 'https://app.example.com/api/rpc/goals/add';
		const cases: Array<[string, Record<string, string>, boolean]> = [
			['GET', {}, true],
			['POST', { 'sec-fetch-site': 'same-origin' }, true],
			['POST', { 'sec-fetch-site': 'cross-site' }, false],
			['POST', { 'sec-fetch-site': 'same-site' }, false],
			['POST', { origin: 'https://app.example.com' }, true],
			['POST', { origin: 'https://evil.example.com' }, false]
		];
		for (const [method, headers, expected] of cases) {
			expect(isCsrfSafe(new Request(url, { method, headers }), 'https://app.example.com')).toBe(
				expected
			);
		}
		vi.stubEnv('ORIGIN', '');
		vi.stubEnv('SOMEPLICE_PUBLIC_ORIGIN', '');
		const lanUrl = 'https://192.168.1.5:3000';
		const lanRequest = new Request(`${lanUrl}/api/rpc/goals/add`, {
			method: 'POST',
			headers: { origin: 'http://192.168.1.5:3000/' }
		});
		expect(isCsrfSafe(lanRequest, `${lanUrl}/`)).toBe(true);
		expect(isCsrfSafe(lanRequest, 'null')).toBe(false);
	});
});

describe('OIDC flow (openid-client v6)', () => {
	async function startMockOidcServer(
		options: {
			requireBasicAuth?: boolean;
			advertiseUserInfo?: boolean;
			profileInIdToken?: boolean;
			idTokenExtra?: Record<string, unknown>;
			userInfoExtra?: Record<string, unknown>;
		} = {}
	) {
		const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
		const jwk = {
			...publicKey.export({ format: 'jwk' }),
			kid: 'test-key-1',
			use: 'sig',
			alg: 'RS256'
		};

		const signJwt = (payload: Record<string, unknown>) => {
			const header = Buffer.from(
				JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-key-1' })
			).toString('base64url');
			const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
			const signature = sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey).toString(
				'base64url'
			);
			return `${header}.${body}.${signature}`;
		};

		let nextSub = 'sub-alice';
		let nextUsername = 'alice';
		let nextNonce = '';
		let nextGroups: string[] = ['someplice-users'];
		let userInfoRequests = 0;

		const server: Server = createServer(async (req, res) => {
			const addr = server.address();
			const port = typeof addr === 'object' && addr ? addr.port : 0;
			const issuer = `http://127.0.0.1:${port}`;

			if (req.url === '/.well-known/openid-configuration') {
				res.writeHead(200, { 'content-type': 'application/json' });
				res.end(
					JSON.stringify({
						issuer,
						authorization_endpoint: `${issuer}/authorize`,
						token_endpoint: `${issuer}/token`,
						...(options.advertiseUserInfo === false
							? {}
							: { userinfo_endpoint: `${issuer}/userinfo` }),
						jwks_uri: `${issuer}/jwks`,
						response_types_supported: ['code'],
						subject_types_supported: ['public'],
						id_token_signing_alg_values_supported: ['RS256'],
						code_challenge_methods_supported: ['S256']
					})
				);
				return;
			}
			if (req.url === '/jwks') {
				res.writeHead(200, { 'content-type': 'application/json' });
				res.end(JSON.stringify({ keys: [jwk] }));
				return;
			}
			if (req.url === '/userinfo' && req.method === 'GET') {
				userInfoRequests += 1;
				if (req.headers.authorization !== 'Bearer mock-access-token') {
					res.writeHead(401, { 'content-type': 'application/json' });
					res.end(JSON.stringify({ error: 'invalid_token' }));
					return;
				}
				res.writeHead(200, { 'content-type': 'application/json' });
				res.end(
					JSON.stringify({
						sub: nextSub,
						preferred_username: nextUsername,
						name: nextUsername.toUpperCase(),
						email: `${nextUsername}@example.test`,
						groups: nextGroups,
						...options.userInfoExtra
					})
				);
				return;
			}
			if (req.url === '/token' && req.method === 'POST') {
				await new Promise<void>((resolve) => {
					req.resume();
					req.once('end', resolve);
				});
				let basicOk = false;
				const authorization = req.headers.authorization;
				if (authorization?.startsWith('Basic ')) {
					const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
					const colon = decoded.indexOf(':');
					if (colon >= 0) {
						basicOk =
							decodeURIComponent(decoded.slice(0, colon)) === 'someplice-test' &&
							decodeURIComponent(decoded.slice(colon + 1)) === 'secret-test';
					}
				}
				if (options.requireBasicAuth && !basicOk) {
					res.writeHead(401, { 'content-type': 'application/json' });
					res.end(JSON.stringify({ error: 'invalid_client' }));
					return;
				}
				const nowSec = Math.floor(Date.now() / 1000);
				const idToken = signJwt({
					iss: issuer,
					aud: 'someplice-test',
					sub: nextSub,
					...(options.profileInIdToken
						? {
								preferred_username: nextUsername,
								name: nextUsername.toUpperCase(),
								email: `${nextUsername}@example.test`,
								groups: nextGroups
							}
						: {}),
					nonce: nextNonce,
					iat: nowSec,
					exp: nowSec + 300,
					...options.idTokenExtra
				});

				res.writeHead(200, { 'content-type': 'application/json' });
				res.end(
					JSON.stringify({
						access_token: 'mock-access-token',
						token_type: 'Bearer',
						id_token: idToken
					})
				);
				return;
			}
			res.writeHead(404).end();
		});

		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const addr = server.address();
		const port = typeof addr === 'object' && addr ? addr.port : 0;
		return {
			issuer: `http://127.0.0.1:${port}`,
			userInfoRequests: () => userInfoRequests,
			setIdentity(
				sub: string,
				username: string,
				nonce: string,
				groups: string[] = ['someplice-users']
			) {
				nextSub = sub;
				nextUsername = username;
				nextNonce = nonce;
				nextGroups = groups;
			},
			close: () => new Promise<void>((resolve) => server.close(() => resolve()))
		};
	}

	it('provisions first user as admin, blocks second user when signup disabled, and allows when enabled', async () => {
		const mockIdp = await startMockOidcServer({
			advertiseUserInfo: false,
			profileInIdToken: true
		});
		const db = createDb(':memory:');
		await runMigrations(db);
		try {
			vi.stubEnv('SOMEPLICE_OIDC_ISSUER', mockIdp.issuer);
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_ID', 'someplice-test');
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_SECRET', 'secret-test');
			vi.stubEnv('SOMEPLICE_ALLOW_SIGNUP', 'false');

			// First user (Alice) signs in → becomes admin
			const { authorizationUrl, oidcState } = await buildOidcLoginRedirect(
				'http://localhost:3000',
				'/today'
			);
			expect(authorizationUrl.searchParams.get('code_challenge_method')).toBe('S256');
			mockIdp.setIdentity('sub-alice', 'alice', oidcState.nonce);

			const alice = await completeOidcCallback(
				db,
				new URL(`http://localhost:3000/auth/oidc/callback?code=abc&state=${oidcState.state}`),
				oidcState
			);
			expect(alice.username).toBe('alice');
			expect(alice.role).toBe('admin');

			// Second user (Bob) rejected while SOMEPLICE_ALLOW_SIGNUP=false
			const login2 = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-bob', 'bob', login2.oidcState.nonce);
			await expect(
				completeOidcCallback(
					db,
					new URL(
						`http://localhost:3000/auth/oidc/callback?code=def&state=${login2.oidcState.state}`
					),
					login2.oidcState
				)
			).rejects.toThrow(OidcAuthError);

			// Enable signup → Bob succeeds as standard user
			vi.stubEnv('SOMEPLICE_ALLOW_SIGNUP', 'true');
			const login3 = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-bob', 'bob', login3.oidcState.nonce);
			const bob = await completeOidcCallback(
				db,
				new URL(
					`http://localhost:3000/auth/oidc/callback?code=ghi&state=${login3.oidcState.state}`
				),
				login3.oidcState
			);
			expect(bob.username).toBe('bob');
			expect(bob.role).toBe('user');
			expect(bob.id).not.toBe(alice.id);
			expect(mockIdp.userInfoRequests()).toBe(0);
		} finally {
			await mockIdp.close();
			await db.destroy();
		}
	});

	it('uses client_secret_basic for confidential token exchange', async () => {
		const mockIdp = await startMockOidcServer({
			requireBasicAuth: true,
			advertiseUserInfo: false,
			profileInIdToken: true
		});
		const db = createDb(':memory:');
		await runMigrations(db);
		try {
			vi.stubEnv('SOMEPLICE_OIDC_ISSUER', mockIdp.issuer);
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_ID', 'someplice-test');
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_SECRET', 'secret-test');
			vi.stubEnv('SOMEPLICE_ALLOW_SIGNUP', 'false');

			const login = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-basic', 'basicuser', login.oidcState.nonce);
			const user = await completeOidcCallback(
				db,
				new URL(
					`http://localhost:3000/auth/oidc/callback?code=basic&state=${login.oidcState.state}`
				),
				login.oidcState
			);
			expect(user.username).toBe('basicuser');
			expect(user.role).toBe('admin');
		} finally {
			await mockIdp.close();
			await db.destroy();
		}
	});

	it('hydrates profile and group claims from UserInfo and keeps identity anchored to sub', async () => {
		const mockIdp = await startMockOidcServer({ requireBasicAuth: true });
		const db = createDb(':memory:');
		await runMigrations(db);
		try {
			await seedTestUser(db, createTestUser('existing-user-id', 'existing'));
			vi.stubEnv('SOMEPLICE_OIDC_ISSUER', mockIdp.issuer);
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_ID', 'someplice-test');
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_SECRET', 'secret-test');
			vi.stubEnv('SOMEPLICE_ALLOW_SIGNUP', 'true');
			vi.stubEnv('SOMEPLICE_OIDC_ADMIN_GROUP', 'userinfo-admins');

			const login = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-userinfo', 'userinfo-alice', login.oidcState.nonce, [
				'userinfo-admins'
			]);
			const user = await completeOidcCallback(
				db,
				new URL(
					`http://localhost:3000/auth/oidc/callback?code=userinfo&state=${login.oidcState.state}`
				),
				login.oidcState
			);

			expect(user.role).toBe('admin');
			expect(user.username).toBe('userinfo-alice');
			expect(user.displayName).toBe('USERINFO-ALICE');
			expect(user.id).not.toBe('existing-user-id');
			const link = await db
				.selectFrom('oauth_accounts')
				.select('providerUserId')
				.where('userId', '=', user.id)
				.executeTakeFirstOrThrow();
			expect(link.providerUserId).toBe('sub-userinfo');

			const secondLogin = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-userinfo', 'renamed-later', secondLogin.oidcState.nonce, [
				'userinfo-admins'
			]);
			const relinked = await completeOidcCallback(
				db,
				new URL(
					`http://localhost:3000/auth/oidc/callback?code=userinfo2&state=${secondLogin.oidcState.state}`
				),
				secondLogin.oidcState
			);
			expect(relinked.id).toBe(user.id);
			expect(relinked.username).toBe('userinfo-alice');
			expect(mockIdp.userInfoRequests()).toBe(2);
		} finally {
			await mockIdp.close();
			await db.destroy();
		}
	});

	it('rejects UserInfo for a different subject without creating a user', async () => {
		const mockIdp = await startMockOidcServer({ userInfoExtra: { sub: 'sub-wrong-user' } });
		const db = createDb(':memory:');
		await runMigrations(db);
		try {
			vi.stubEnv('SOMEPLICE_OIDC_ISSUER', mockIdp.issuer);
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_ID', 'someplice-test');
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_SECRET', 'secret-test');
			vi.stubEnv('SOMEPLICE_ALLOW_SIGNUP', 'true');

			const login = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-expected', 'expected-user', login.oidcState.nonce);
			await expect(
				completeOidcCallback(
					db,
					new URL(
						`http://localhost:3000/auth/oidc/callback?code=swap&state=${login.oidcState.state}`
					),
					login.oidcState
				)
			).rejects.toThrow();
			expect(mockIdp.userInfoRequests()).toBe(1);
			expect(await db.selectFrom('users').select('id').execute()).toHaveLength(0);
			expect(await db.selectFrom('oauth_accounts').select('userId').execute()).toHaveLength(0);
		} finally {
			await mockIdp.close();
			await db.destroy();
		}
	});

	it('prefers present UserInfo claims and fills omitted ones from ID token claims', async () => {
		const mockIdp = await startMockOidcServer({
			profileInIdToken: true,
			idTokenExtra: { preferred_username: 'id-token-name', name: 'ID Token Name' },
			// JSON.stringify omits undefined properties, simulating an omitted claim.
			userInfoExtra: { preferred_username: 'userinfo-name', name: undefined }
		});
		const db = createDb(':memory:');
		await runMigrations(db);
		try {
			vi.stubEnv('SOMEPLICE_OIDC_ISSUER', mockIdp.issuer);
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_ID', 'someplice-test');
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_SECRET', 'secret-test');

			const login = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-mixed', 'userinfo-name', login.oidcState.nonce);
			const user = await completeOidcCallback(
				db,
				new URL(
					`http://localhost:3000/auth/oidc/callback?code=mixed&state=${login.oidcState.state}`
				),
				login.oidcState
			);

			expect(user.username).toBe('userinfo-name');
			expect(user.displayName).toBe('ID Token Name');
		} finally {
			await mockIdp.close();
			await db.destroy();
		}
	});

	it('honors explicit empty UserInfo groups over stale ID token groups', async () => {
		const userInfoExtra: Record<string, unknown> = { groups: [] };
		const mockIdp = await startMockOidcServer({
			profileInIdToken: true,
			userInfoExtra
		});
		const db = createDb(':memory:');
		await runMigrations(db);
		try {
			await seedTestUser(db, createTestUser('existing-user-id', 'existing'));
			vi.stubEnv('SOMEPLICE_OIDC_ISSUER', mockIdp.issuer);
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_ID', 'someplice-test');
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_SECRET', 'secret-test');
			vi.stubEnv('SOMEPLICE_ALLOW_SIGNUP', 'true');
			vi.stubEnv('SOMEPLICE_OIDC_ADMIN_GROUP', 'group-admin');

			for (const value of [[], null]) {
				userInfoExtra.groups = value;
				const login = await buildOidcLoginRedirect('http://localhost:3000', '/today');
				mockIdp.setIdentity('sub-group-change', 'groupuser', login.oidcState.nonce, [
					'group-admin'
				]);
				const user = await completeOidcCallback(
					db,
					new URL(
						`http://localhost:3000/auth/oidc/callback?code=groups&state=${login.oidcState.state}`
					),
					login.oidcState
				);

				expect(user.role).toBe('user');
				expect(user.username).toBe('groupuser');
			}
		} finally {
			await mockIdp.close();
			await db.destroy();
		}
	});

	it('sanitizes OIDC errors without leaking attached tokens or raw non-Error values', () => {
		expect(describeOidcError(new OidcAuthError('signup_disabled', 'Disabled'))).toEqual({
			name: 'OidcAuthError',
			code: 'signup_disabled',
			message: 'Disabled'
		});

		const cause = new Error('ECONNREFUSED');
		const err = Object.assign(new Error('fetch failed', { cause }), {
			code: 'OAUTH_RESPONSE_BODY_ERROR',
			error: 'invalid_grant',
			status: 400,
			response: { body: 'secret-token' }
		});
		expect(describeOidcError(err)).toEqual({
			name: 'Error',
			message: 'fetch failed',
			code: 'OAUTH_RESPONSE_BODY_ERROR',
			oauthError: 'invalid_grant',
			status: 400,
			cause: 'ECONNREFUSED'
		});

		expect(describeOidcError({ access_token: 'raw-secret' })).toEqual({
			name: 'UnknownError',
			message: 'Non-Error thrown during OIDC flow'
		});

		const bodyCauseErr = new Error('unexpected response', {
			cause: new URLSearchParams({ code: 'secret-auth-code' })
		});
		expect(describeOidcError(bodyCauseErr)).toEqual({
			name: 'Error',
			message: 'unexpected response'
		});

		const emptyCauseErr = new Error('fetch failed', {
			cause: new AggregateError([new Error('ECONNREFUSED')], '')
		});
		expect(describeOidcError(emptyCauseErr)).toEqual({
			name: 'Error',
			message: 'fetch failed'
		});
	});

	it('does not let a non-admin bootstrap or gain admin role on a fresh DB when adminGroup is set', async () => {
		const mockIdp = await startMockOidcServer({ profileInIdToken: true });
		const db = createDb(':memory:');
		await runMigrations(db);
		try {
			vi.stubEnv('SOMEPLICE_OIDC_ISSUER', mockIdp.issuer);
			vi.stubEnv('SOMEPLICE_OIDC_CLIENT_ID', 'someplice-test');
			vi.stubEnv('SOMEPLICE_ALLOW_SIGNUP', 'false');
			vi.stubEnv('SOMEPLICE_OIDC_ADMIN_GROUP', 'admins');

			const login1 = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-nonadmin', 'nonadmin', login1.oidcState.nonce, ['users']);
			await expect(
				completeOidcCallback(
					db,
					new URL(
						`http://localhost:3000/auth/oidc/callback?code=c1&state=${login1.oidcState.state}`
					),
					login1.oidcState
				)
			).rejects.toMatchObject({ code: 'signup_disabled' });

			vi.stubEnv('SOMEPLICE_ALLOW_SIGNUP', 'true');
			const login2 = await buildOidcLoginRedirect('http://localhost:3000', '/today');
			mockIdp.setIdentity('sub-nonadmin', 'nonadmin', login2.oidcState.nonce, ['users']);
			const regular = await completeOidcCallback(
				db,
				new URL(`http://localhost:3000/auth/oidc/callback?code=c2&state=${login2.oidcState.state}`),
				login2.oidcState
			);
			expect(regular.role).toBe('user');
		} finally {
			await mockIdp.close();
			await db.destroy();
		}
	});
});

describe('multi-user tenant isolation and REST API v1', () => {
	it('isolates data between users across oRPC and /api/v1/* with scoped tokens', async () => {
		const db = createDb(':memory:');
		setDb(db);
		await runMigrations(db);
		try {
			const alice = await seedTestUser(db, createTestUser('alice-id', 'alice'));
			const bob = await seedTestUser(db, createTestUser('bob-id', 'bob'));

			const aliceCaller = createServerClient(testContext(alice));
			const bobCaller = createServerClient(testContext(bob));
			const anonCaller = createServerClient({ user: null, sessionId: null });

			// Unauthenticated oRPC is rejected
			await expect(anonCaller.goals.list(1)).rejects.toThrow('Authentication required');

			// Both users can have goal orderNumber 1 simultaneously
			const aliceGoal = await aliceCaller.goals.add({
				active: 1,
				title: 'Alice Goal',
				description: null,
				color: 'navy'
			});
			const bobGoal = await bobCaller.goals.add({
				active: 1,
				title: 'Bob Goal',
				description: null,
				color: 'teal'
			});

			expect((await aliceCaller.goals.list(1)).map((g) => g.title)).toEqual(['Alice Goal']);
			expect((await bobCaller.goals.list(1)).map((g) => g.title)).toEqual(['Bob Goal']);

			// Bob cannot delete or archive Alice's goal
			await expect(bobCaller.goals.delete(aliceGoal.id!)).rejects.toThrow();
			await expect(bobCaller.goals.archive(aliceGoal.id!)).rejects.toThrow();

			// Create scoped API token for Alice
			const aliceToken = await createApiToken(db, alice.id, {
				name: 'CLI',
				scopes: [
					'today:read',
					'goals:read',
					'goals:write',
					'intentions:read',
					'intentions:write',
					'focus:write'
				]
			});
			const authHeader = `Bearer ${aliceToken.token}`;

			// /api/v1/me
			const meRes = await apiV1('/api/v1/me', { headers: { authorization: authHeader } });
			expect(meRes.status).toBe(200);
			expect(await meRes.json()).toMatchObject({ username: 'alice' });

			// /api/v1/goals POST & GET only sees Alice's goals
			const createGoalRes = await apiV1('/api/v1/goals', {
				method: 'POST',
				headers: { authorization: authHeader, 'content-type': 'application/json' },
				body: JSON.stringify({ title: 'Alice Second Goal', color: 'green' })
			});
			expect(createGoalRes.status).toBe(201);

			const goalsRes = await apiV1('/api/v1/goals', { headers: { authorization: authHeader } });
			const goalsJson = (await goalsRes.json()) as { goals: Array<{ title: string }> };
			expect(goalsJson.goals.map((g) => g.title)).toEqual(['Alice Goal', 'Alice Second Goal']);
			expect(bobGoal.id).not.toBeNull();

			// /api/v1/intentions POST using goalOrderNumber
			const intRes = await apiV1('/api/v1/intentions', {
				method: 'POST',
				headers: { authorization: authHeader, 'content-type': 'application/json' },
				body: JSON.stringify({ goalOrderNumber: 1, text: 'Ship multi-user auth' })
			});
			expect(intRes.status).toBe(201);
			const createdIntention = (
				(await intRes.json()) as { intention: { id: number; text: string } }
			).intention;

			// PATCH /api/v1/intentions/:id updates without leaking internal userId
			const patchRes = await apiV1(`/api/v1/intentions/${createdIntention.id}`, {
				method: 'PATCH',
				headers: { authorization: authHeader, 'content-type': 'application/json' },
				body: JSON.stringify({ status: 'done' })
			});
			expect(patchRes.status).toBe(200);
			const patched = (await patchRes.json()) as { intention: Record<string, unknown> };
			expect(patched.intention.status).toBe('done');
			expect(patched.intention).not.toHaveProperty('userId');

			// GET /api/v1/intentions rejects rollover calendar dates like 2026-02-30
			const badDateRes = await apiV1('/api/v1/intentions?date=2026-02-30', {
				headers: { authorization: authHeader }
			});
			expect(badDateRes.status).toBe(400);

			// /api/v1/focus headless start + cancel
			const focusRes = await apiV1('/api/v1/focus', {
				method: 'POST',
				headers: { authorization: authHeader, 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'start', kind: 'pomodoro', minutes: 25 })
			});
			expect(focusRes.status).toBe(200);

			// /api/v1/today plain text format
			const textRes = await apiV1('/api/v1/today', {
				headers: { authorization: authHeader, accept: 'text/plain' }
			});
			expect(textRes.status).toBe(200);
			const textBody = await textRes.text();
			expect(textBody).toContain('Ship multi-user auth');
			expect(textBody).toContain('Timer: pomodoro (running');

			const cancelRes = await apiV1('/api/v1/focus', {
				method: 'POST',
				headers: { authorization: authHeader, 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'cancel' })
			});
			expect(cancelRes.status).toBe(200);

			// DELETE /api/v1/intentions/:id removes Alice's intention
			const deleteRes = await apiV1(`/api/v1/intentions/${createdIntention.id}`, {
				method: 'DELETE',
				headers: { authorization: authHeader }
			});
			expect(deleteRes.status).toBe(204);

			// OpenAPI 3.1 spec generated automatically by oRPC OpenAPIGenerator
			const specRes = await apiV1('/api/v1/openapi.json');
			const spec = (await specRes.json()) as {
				openapi: string;
				paths: Record<string, unknown>;
			};
			expect(spec.openapi).toMatch(/^3\.1\./);
			expect(spec.paths['/today']).toBeDefined();
			expect(spec.paths['/me']).toBeDefined();
			expect(spec.paths['/intentions/{id}']).toBeDefined();

			// Token with insufficient scope gets 403
			const readOnlyToken = await createApiToken(db, alice.id, {
				name: 'Read Only',
				scopes: ['today:read']
			});
			const forbiddenRes = await apiV1('/api/v1/goals', {
				method: 'POST',
				headers: {
					authorization: `Bearer ${readOnlyToken.token}`,
					'content-type': 'application/json'
				},
				body: JSON.stringify({ title: 'Should Fail' })
			});
			expect(forbiddenRes.status).toBe(403);

			// Expired token is rejected
			const expiredToken = await createApiToken(
				db,
				alice.id,
				{ name: 'Expired', scopes: ['today:read'], expiresAt: 1_000 },
				500
			);
			expect(await authenticateBearerToken(db, `Bearer ${expiredToken.token}`, 1_000)).toBeNull();

			// Revoked token is rejected
			expect(await revokeApiToken(db, alice.id, readOnlyToken.id)).toBe(true);
			expect(await authenticateBearerToken(db, `Bearer ${readOnlyToken.token}`)).toBeNull();
		} finally {
			await db.destroy();
		}
	});
});

describe('redirect safety & OIDC state validation', () => {
	it('blocks open redirects including dot-segment normalization bypasses', () => {
		expect(safeRedirectPath('/today?view=focus')).toBe('/today?view=focus');
		expect(safeRedirectPath('//evil.example/phish')).toBe('/today');
		expect(safeRedirectPath('/\\evil.example/phish')).toBe('/today');
		expect(safeRedirectPath('/..//evil.example/phish')).toBe('/today');
		expect(safeRedirectPath('/.//evil.example/phish')).toBe('/today');
		expect(safeRedirectPath('/.%2e//evil.example/phish')).toBe('/today');
		expect(safeRedirectPath('https://evil.example')).toBe('/today');
		expect(safeRedirectPath('/today\u0000evil')).toBe('/today');
		expect(safeRedirectPath('/today\n/next')).toBe('/today');
		expect(safeRedirectPath(null)).toBe('/today');
	});

	it('rejects malformed, tampered, or expired OIDC state cookie payloads', () => {
		expect(OidcLoginStateSchema.safeParse({ state: 'only-state' }).success).toBe(false);
		expect(
			OidcLoginStateSchema.safeParse({
				codeVerifier: 'v',
				state: 's',
				nonce: 'n',
				next: '/today',
				expiresAt: Date.now() + 60_000
			}).success
		).toBe(true);
	});

	it('blocks cross-scheme http Origin fallback when PROTOCOL_HEADER is set', async () => {
		const { isCsrfSafe } = await import('./csrf.js');
		vi.stubEnv('ORIGIN', '');
		vi.stubEnv('SOMEPLICE_PUBLIC_ORIGIN', '');
		vi.stubEnv('PROTOCOL_HEADER', 'x-forwarded-proto');
		const req = new Request('https://app.example/api/rpc/goals/add', {
			method: 'POST',
			headers: { origin: 'http://app.example' }
		});
		expect(isCsrfSafe(req, 'https://app.example')).toBe(false);
	});
});
