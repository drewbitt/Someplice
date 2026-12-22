import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { createDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { createCallerFactory, router } from '#lib/trpc/router.js';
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
	OidcAuthError,
	OidcLoginStateSchema,
	resetOidcCache
} from './oidc.js';
import { createTestUser, seedTestUser, testContext } from './test-helpers.js';
import { DEFAULT_USER_ID } from '#lib/types/auth.js';
import { GET as getToday } from '../../../routes/api/v1/today/+server.js';
import { GET as getMe } from '../../../routes/api/v1/me/+server.js';
import { GET as getOpenApi } from '../../../routes/api/v1/openapi.json/+server.js';
import { POST as postGoal, GET as getGoals } from '../../../routes/api/v1/goals/+server.js';
import {
	GET as getIntentions,
	POST as postIntention
} from '../../../routes/api/v1/intentions/+server.js';
import {
	PATCH as patchIntention,
	DELETE as deleteIntention
} from '../../../routes/api/v1/intentions/[id]/+server.js';
import { POST as postFocus } from '../../../routes/api/v1/focus/+server.js';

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
		const getReq = new Request('https://app.example.com/api/trpc/goals.list', { method: 'GET' });
		expect(isCsrfSafe(getReq, 'https://app.example.com')).toBe(true);

		const sameOrigin = new Request('https://app.example.com/api/trpc/goals.add', {
			method: 'POST',
			headers: { 'sec-fetch-site': 'same-origin' }
		});
		expect(isCsrfSafe(sameOrigin, 'https://app.example.com')).toBe(true);

		const crossSite = new Request('https://app.example.com/api/trpc/goals.add', {
			method: 'POST',
			headers: { 'sec-fetch-site': 'cross-site' }
		});
		expect(isCsrfSafe(crossSite, 'https://app.example.com')).toBe(false);

		const siblingSubdomain = new Request('https://app.example.com/api/trpc/goals.add', {
			method: 'POST',
			headers: { 'sec-fetch-site': 'same-site' }
		});
		expect(isCsrfSafe(siblingSubdomain, 'https://app.example.com')).toBe(false);

		const originFallbackOk = new Request('https://app.example.com/api/trpc/goals.add', {
			method: 'POST',
			headers: { origin: 'https://app.example.com' }
		});
		expect(isCsrfSafe(originFallbackOk, 'https://app.example.com')).toBe(true);

		const originFallbackBad = new Request('https://app.example.com/api/trpc/goals.add', {
			method: 'POST',
			headers: { origin: 'https://evil.example.com' }
		});
		expect(isCsrfSafe(originFallbackBad, 'https://app.example.com')).toBe(false);
	});
});

describe('OIDC flow (openid-client v6)', () => {
	async function startMockOidcServer() {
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
			if (req.url === '/token' && req.method === 'POST') {
				await new Promise<void>((resolve) => {
					req.resume();
					req.once('end', resolve);
				});
				const nowSec = Math.floor(Date.now() / 1000);
				const idToken = signJwt({
					iss: issuer,
					aud: 'someplice-test',
					sub: nextSub,
					preferred_username: nextUsername,
					name: nextUsername.toUpperCase(),
					nonce: nextNonce,
					iat: nowSec,
					exp: nowSec + 300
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
			setIdentity(sub: string, username: string, nonce: string) {
				nextSub = sub;
				nextUsername = username;
				nextNonce = nonce;
			},
			close: () => new Promise<void>((resolve) => server.close(() => resolve()))
		};
	}

	it('provisions first user as admin, blocks second user when signup disabled, and allows when enabled', async () => {
		const mockIdp = await startMockOidcServer();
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
		} finally {
			await mockIdp.close();
			await db.destroy();
		}
	});
});

describe('multi-user tenant isolation and REST API v1', () => {
	it('isolates data between users across tRPC and /api/v1/* with scoped tokens', async () => {
		const db = createDb(':memory:');
		setDb(db);
		await runMigrations(db);
		try {
			const alice = await seedTestUser(db, createTestUser('alice-id', 'alice'));
			const bob = await seedTestUser(db, createTestUser('bob-id', 'bob'));

			const createCaller = createCallerFactory(router);
			const aliceCaller = createCaller(testContext(alice));
			const bobCaller = createCaller(testContext(bob));
			const anonCaller = createCaller({ user: null, sessionId: null });

			// Unauthenticated tRPC is rejected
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
			const meRes = await getMe({
				request: new Request('http://localhost/api/v1/me', {
					headers: { authorization: authHeader }
				})
			} as Parameters<typeof getMe>[0]);
			expect(meRes.status).toBe(200);
			expect(await meRes.json()).toMatchObject({ username: 'alice' });

			// /api/v1/goals POST & GET only sees Alice's goals
			const createGoalRes = await postGoal({
				request: new Request('http://localhost/api/v1/goals', {
					method: 'POST',
					headers: { authorization: authHeader, 'content-type': 'application/json' },
					body: JSON.stringify({ title: 'Alice Second Goal', color: 'green' })
				})
			} as Parameters<typeof postGoal>[0]);
			expect(createGoalRes.status).toBe(201);

			const goalsRes = await getGoals({
				request: new Request('http://localhost/api/v1/goals', {
					headers: { authorization: authHeader }
				}),
				url: new URL('http://localhost/api/v1/goals')
			} as Parameters<typeof getGoals>[0]);
			const goalsJson = (await goalsRes.json()) as { goals: Array<{ title: string }> };
			expect(goalsJson.goals.map((g) => g.title)).toEqual(['Alice Goal', 'Alice Second Goal']);
			expect(bobGoal.id).not.toBeNull();

			// /api/v1/intentions POST using goalOrderNumber
			const intRes = await postIntention({
				request: new Request('http://localhost/api/v1/intentions', {
					method: 'POST',
					headers: { authorization: authHeader, 'content-type': 'application/json' },
					body: JSON.stringify({ goalOrderNumber: 1, text: 'Ship multi-user auth' })
				})
			} as Parameters<typeof postIntention>[0]);
			expect(intRes.status).toBe(201);
			const createdIntention = (
				(await intRes.json()) as { intention: { id: number; text: string } }
			).intention;

			// PATCH /api/v1/intentions/:id updates without leaking internal userId
			const patchRes = await patchIntention({
				params: { id: String(createdIntention.id) },
				request: new Request(`http://localhost/api/v1/intentions/${createdIntention.id}`, {
					method: 'PATCH',
					headers: { authorization: authHeader, 'content-type': 'application/json' },
					body: JSON.stringify({ status: 'done' })
				})
			} as Parameters<typeof patchIntention>[0]);
			expect(patchRes.status).toBe(200);
			const patched = (await patchRes.json()) as { intention: Record<string, unknown> };
			expect(patched.intention.status).toBe('done');
			expect(patched.intention).not.toHaveProperty('userId');

			// GET /api/v1/intentions rejects rollover calendar dates like 2026-02-30
			const badDateRes = await getIntentions({
				request: new Request('http://localhost/api/v1/intentions?date=2026-02-30', {
					headers: { authorization: authHeader }
				}),
				url: new URL('http://localhost/api/v1/intentions?date=2026-02-30')
			} as Parameters<typeof getIntentions>[0]);
			expect(badDateRes.status).toBe(400);

			// /api/v1/focus headless start + cancel
			const focusRes = await postFocus({
				request: new Request('http://localhost/api/v1/focus', {
					method: 'POST',
					headers: { authorization: authHeader, 'content-type': 'application/json' },
					body: JSON.stringify({ action: 'start', kind: 'pomodoro', minutes: 25 })
				})
			} as Parameters<typeof postFocus>[0]);
			expect(focusRes.status).toBe(200);

			// /api/v1/today plain text format
			const textRes = await getToday({
				request: new Request('http://localhost/api/v1/today', {
					headers: { authorization: authHeader, accept: 'text/plain' }
				}),
				url: new URL('http://localhost/api/v1/today')
			} as Parameters<typeof getToday>[0]);
			expect(textRes.status).toBe(200);
			const textBody = await textRes.text();
			expect(textBody).toContain('Ship multi-user auth');
			expect(textBody).toContain('Timer: pomodoro (running');

			const cancelRes = await postFocus({
				request: new Request('http://localhost/api/v1/focus', {
					method: 'POST',
					headers: { authorization: authHeader, 'content-type': 'application/json' },
					body: JSON.stringify({ action: 'cancel' })
				})
			} as Parameters<typeof postFocus>[0]);
			expect(cancelRes.status).toBe(200);

			// DELETE /api/v1/intentions/:id removes Alice's intention
			const deleteRes = await deleteIntention({
				params: { id: String(createdIntention.id) },
				request: new Request(`http://localhost/api/v1/intentions/${createdIntention.id}`, {
					method: 'DELETE',
					headers: { authorization: authHeader }
				})
			} as Parameters<typeof deleteIntention>[0]);
			expect(deleteRes.status).toBe(204);

			// OpenAPI 3.1 spec includes typed request and response schemas
			const specRes = await getOpenApi({
				url: new URL('http://localhost/api/v1/openapi.json')
			} as Parameters<typeof getOpenApi>[0]);
			const spec = (await specRes.json()) as {
				openapi: string;
				components: { schemas: Record<string, unknown> };
				paths: Record<string, unknown>;
			};
			expect(spec.openapi).toBe('3.1.0');
			expect(spec.paths['/api/v1/today']).toBeDefined();
			expect(spec.components.schemas.TodayResponse).toBeDefined();
			expect(spec.components.schemas.MeResponse).toBeDefined();

			// Token with insufficient scope gets 403
			const readOnlyToken = await createApiToken(db, alice.id, {
				name: 'Read Only',
				scopes: ['today:read']
			});
			const forbiddenRes = await postGoal({
				request: new Request('http://localhost/api/v1/goals', {
					method: 'POST',
					headers: {
						authorization: `Bearer ${readOnlyToken.token}`,
						'content-type': 'application/json'
					},
					body: JSON.stringify({ title: 'Should Fail' })
				})
			} as Parameters<typeof postGoal>[0]);
			expect(forbiddenRes.status).toBe(403);

			// Expired token is rejected
			const expiredToken = await createApiToken(
				db,
				alice.id,
				{ name: 'Expired', scopes: ['today:read'], expiresAt: 1_000 },
				500
			);
			expect(await authenticateBearerToken(db, `Bearer ${expiredToken.token}`, 1_000)).toBeNull();

			// Legacy SOMEPLICE_API_TOKEN is ignored when AUTH_MODE=oidc
			vi.stubEnv('SOMEPLICE_API_TOKEN', 'legacy-secret-token');
			vi.stubEnv('SOMEPLICE_AUTH_MODE', 'oidc');
			expect(await authenticateBearerToken(db, 'Bearer legacy-secret-token')).toBeNull();
			vi.stubEnv('SOMEPLICE_AUTH_MODE', 'none');
			const legacyAuth = await authenticateBearerToken(db, 'Bearer legacy-secret-token');
			expect(legacyAuth?.user.id).toBe(DEFAULT_USER_ID);
			expect(legacyAuth?.scopes).toEqual(['today:read']);

			// Revoked token is rejected
			expect(await revokeApiToken(db, alice.id, readOnlyToken.id)).toBe(true);
			expect(await authenticateBearerToken(db, `Bearer ${readOnlyToken.token}`)).toBeNull();
		} finally {
			await db.destroy();
		}
	});
});

describe('redirect safety & OIDC state validation', () => {
	it('blocks open redirects while preserving same-origin relative paths', () => {
		expect(safeRedirectPath('/today?view=focus')).toBe('/today?view=focus');
		expect(safeRedirectPath('//evil.example/phish')).toBe('/today');
		expect(safeRedirectPath('/\\evil.example/phish')).toBe('/today');
		expect(safeRedirectPath('https://evil.example')).toBe('/today');
		expect(safeRedirectPath(null)).toBe('/today');
	});

	it('rejects malformed OIDC state cookie payloads', () => {
		expect(OidcLoginStateSchema.safeParse({ state: 'only-state' }).success).toBe(false);
		expect(
			OidcLoginStateSchema.safeParse({
				codeVerifier: 'v',
				state: 's',
				nonce: 'n',
				next: '/today'
			}).success
		).toBe(true);
	});
});
