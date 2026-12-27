import { createDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { createServerClient } from '#lib/orpc/router.js';
import { handleApiV1Request } from '#lib/orpc/openapi.js';
import { DEFAULT_USER_ID } from '#lib/types/auth.js';
import { createApiToken } from '#lib/server/auth/api-token.js';
import { createTestUser, seedTestUser, testContext } from '#lib/server/auth/test-helpers.js';
import { expect, it, vi } from 'vite-plus/test';

function getToday(authorization?: string) {
	const url = new URL('http://localhost/api/v1/today');
	const request = new Request(url, {
		headers: authorization ? { authorization } : undefined
	});
	return handleApiV1Request(request, url);
}

it('serves JSON for the configured day and running timer via Bearer token', async () => {
	const db = createDb(':memory:');
	setDb(db);
	await runMigrations(db);
	await seedTestUser(db);
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-10-20T00:10:00.000Z'));
	try {
		expect((await getToday()).status).toBe(401);
		const apiToken = await createApiToken(db, DEFAULT_USER_ID, {
			name: 'today-test',
			scopes: ['today:read']
		});
		const unauthorized = await getToday('Bearer wrong-token');
		expect(unauthorized.status).toBe(401);
		expect(unauthorized.headers.get('www-authenticate')).toBe('Bearer');

		await db
			.insertInto('user_settings')
			.values({ userId: DEFAULT_USER_ID, key: 'timezone', value: 'America/Los_Angeles' })
			.execute();
		await db
			.insertInto('goals')
			.values({
				id: 1,
				userId: DEFAULT_USER_ID,
				active: 1,
				orderNumber: 1,
				title: 'Read',
				color: 'navy'
			})
			.execute();
		await db
			.insertInto('intentions')
			.values({
				id: 1,
				userId: DEFAULT_USER_ID,
				goalId: 1,
				status: 'pending',
				text: 'Read a chapter',
				day: '2026-10-19',
				date: '2026-10-19T12:00:00.000Z',
				orderNumber: 1
			})
			.execute();
		const caller = createServerClient(testContext());
		await caller.focus.start({
			id: '11111111-1111-4111-8111-111111111111',
			kind: 'pomodoro',
			intentionId: 1,
			minutes: 25,
			preferences: {}
		});

		const response = await getToday(`Bearer ${apiToken.token}`);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toEqual({
			day: '2026-10-19',
			goals: [{ id: 1, orderNumber: 1, title: 'Read', color: 'navy' }],
			intentions: [
				{
					id: 1,
					goalId: 1,
					orderNumber: 1,
					text: 'Read a chapter',
					status: 'pending',
					subIntentionQualifier: null
				}
			],
			nextAction: {
				id: 1,
				goalId: 1,
				orderNumber: 1,
				text: 'Read a chapter',
				status: 'pending',
				subIntentionQualifier: null
			},
			timer: {
				kind: 'pomodoro',
				status: 'running',
				startedOn: '2026-10-19',
				intentionId: 1,
				intentionText: 'Read a chapter',
				remainingSeconds: 1500,
				endsAt: '2026-10-20T00:35:00.000Z'
			}
		});

		vi.setSystemTime(new Date('2026-10-20T00:35:00.000Z'));
		expect(await (await getToday(`Bearer ${apiToken.token}`)).json()).toMatchObject({
			timer: null
		});
		expect(
			await db.selectFrom('focus_sessions').select('status').executeTakeFirstOrThrow()
		).toEqual({ status: 'running' });
	} finally {
		vi.unstubAllEnvs();
		vi.useRealTimers();
		await db.destroy();
	}
});

it('serves OpenAPI 3.1 spec with typed schemas and interactive docs publicly', async () => {
	vi.stubEnv('ORIGIN', '');
	vi.stubEnv('SOMEPLICE_PUBLIC_ORIGIN', '');
	try {
		const specUrl = new URL('http://localhost/api/v1/openapi.json');
		const specRes = await handleApiV1Request(new Request(specUrl), specUrl);
		expect(specRes.status).toBe(200);
		expect(specRes.headers.get('cache-control')).toBe('private, max-age=300');
		const spec = (await specRes.json()) as {
			openapi: string;
			paths: Record<
				string,
				Record<string, { 'x-scopes'?: string[]; responses?: Record<string, { content?: unknown }> }>
			>;
		};
		expect(spec.openapi).toMatch(/^3\.1\./);
		expect(spec.paths['/me']?.get?.responses?.['200']?.content).toBeDefined();
		expect(spec.paths['/me']?.get?.['x-scopes']).toBeUndefined();
		expect(spec.paths['/today']?.get?.['x-scopes']).toEqual(['today:read']);
		expect(spec.paths['/goals']?.get?.['x-scopes']).toEqual(['goals:read']);
		expect(spec.paths['/goals/{id}']?.patch?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/{id}/priority']?.put?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/{id}/priority/complete']?.post?.['x-scopes']).toEqual([
			'goals:write'
		]);
		expect(spec.paths['/intentions']?.get?.['x-scopes']).toEqual(['intentions:read']);
		expect(spec.paths['/focus']?.get?.['x-scopes']).toEqual(['focus:read']);
		expect(spec.paths['/outcomes']?.get?.['x-scopes']).toEqual(['outcomes:read']);
		expect(spec.paths['/outcomes/{date}']?.put?.['x-scopes']).toEqual(['outcomes:write']);
		expect(spec.paths['/journey']?.get?.['x-scopes']).toEqual(['journey:read']);
		expect(spec.paths['/journey/{date}']?.get?.['x-scopes']).toEqual(['journey:read']);

		vi.stubEnv('ORIGIN', 'https://someplice.example');
		const publicSpecRes = await handleApiV1Request(new Request(specUrl), specUrl);
		expect(publicSpecRes.status).toBe(200);
		expect(publicSpecRes.headers.get('cache-control')).toBe('public, max-age=300');

		const docsUrl = new URL('http://localhost/api/v1/docs');
		const docsRes = await handleApiV1Request(new Request(docsUrl), docsUrl);
		expect(docsRes.status).toBe(200);
		expect(docsRes.headers.get('content-type')).toContain('text/html');
		expect(await docsRes.text()).toContain('Someplice API Reference');
	} finally {
		vi.unstubAllEnvs();
	}
});

it('returns unified oRPC error JSON on 401 and attaches CORS headers across preflight, 401, and text/plain', async () => {
	const db = createDb(':memory:');
	setDb(db);
	await runMigrations(db);
	await seedTestUser(db);
	try {
		const unauth = await getToday();
		expect(unauth.status).toBe(401);
		expect(await unauth.json()).toMatchObject({
			defined: false,
			code: 'UNAUTHORIZED',
			status: 401
		});

		vi.stubEnv('SOMEPLICE_API_CORS_ORIGIN', 'https://companion.example');
		const corsToken = await createApiToken(db, DEFAULT_USER_ID, {
			name: 'cors-test',
			scopes: ['today:read']
		});
		const url = new URL('http://localhost/api/v1/today');
		const preflight = await handleApiV1Request(
			new Request(url, {
				method: 'OPTIONS',
				headers: {
					origin: 'https://companion.example',
					'access-control-request-method': 'GET'
				}
			}),
			url
		);
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get('access-control-allow-origin')).toBe('https://companion.example');

		const unauthCors = await handleApiV1Request(
			new Request(url, { headers: { origin: 'https://companion.example' } }),
			url
		);
		expect(unauthCors.status).toBe(401);
		expect(unauthCors.headers.get('access-control-allow-origin')).toBe('https://companion.example');
		expect(unauthCors.headers.get('vary')).toBe('Origin');

		const textRes = await handleApiV1Request(
			new Request(url, {
				headers: {
					origin: 'https://companion.example',
					authorization: `Bearer ${corsToken.token}`,
					accept: 'text/plain'
				}
			}),
			url
		);
		expect(textRes.status).toBe(200);
		expect(textRes.headers.get('content-type')).toContain('text/plain');
		expect(textRes.headers.get('access-control-allow-origin')).toBe('https://companion.example');
		expect(textRes.headers.get('vary')).toBe('Origin');
	} finally {
		vi.unstubAllEnvs();
		await db.destroy();
	}
});

it('supports scoped priorities, outcomes review, and journey endpoints with tenant isolation', async () => {
	const db = createDb(':memory:');
	setDb(db);
	await runMigrations(db);
	try {
		const alice = await seedTestUser(db, createTestUser('alice-v1', 'alice'));
		const bob = await seedTestUser(db, createTestUser('bob-v1', 'bob'));

		const aliceCaller = createServerClient(testContext(alice));
		const bobCaller = createServerClient(testContext(bob));
		const aliceGoal = await aliceCaller.goals.add({
			active: 1,
			title: 'Ship v1',
			description: null,
			color: 'navy'
		});
		const bobGoal = await bobCaller.goals.add({
			active: 1,
			title: 'Bob Goal',
			description: null,
			color: 'teal'
		});
		const aliceIntention = await db
			.insertInto('intentions')
			.values({
				userId: alice.id,
				goalId: aliceGoal.id!,
				orderNumber: 1,
				status: 'pending',
				text: 'Review outcomes via API',
				subIntentionQualifier: null,
				day: '2026-10-19',
				date: '2026-10-19T12:00:00.000Z'
			})
			.returning('id')
			.executeTakeFirstOrThrow();

		const readOnly = await createApiToken(db, alice.id, {
			name: 'read-only',
			scopes: ['outcomes:read', 'journey:read']
		});
		const full = await createApiToken(db, alice.id, {
			name: 'full',
			scopes: ['goals:write', 'outcomes:read', 'outcomes:write', 'journey:read']
		});
		const bobToken = await createApiToken(db, bob.id, {
			name: 'bob',
			scopes: ['goals:write', 'outcomes:read', 'outcomes:write', 'journey:read']
		});

		const call = (path: string, token: string, init?: RequestInit) => {
			const url = new URL(`http://localhost/api/v1${path}`);
			const headers = new Headers(init?.headers);
			headers.set('authorization', `Bearer ${token}`);
			if (init?.body && !headers.has('content-type')) {
				headers.set('content-type', 'application/json');
			}
			return handleApiV1Request(new Request(url, { ...init, headers }), url);
		};

		// Scope enforcement on read & write endpoints
		const todayOnly = await createApiToken(db, alice.id, {
			name: 'today-only',
			scopes: ['today:read']
		});
		expect((await call('/outcomes', todayOnly.token)).status).toBe(403);
		expect((await call('/journey', todayOnly.token)).status).toBe(403);
		expect((await call('/journey/2026-10-19', todayOnly.token)).status).toBe(403);
		expect(
			(
				await call(`/goals/${aliceGoal.id}/priority`, readOnly.token, {
					method: 'PUT',
					body: JSON.stringify({ text: 'Finish API' })
				})
			).status
		).toBe(403);
		expect(
			(
				await call(`/goals/${aliceGoal.id}/priority/complete`, readOnly.token, {
					method: 'POST',
					body: JSON.stringify({})
				})
			).status
		).toBe(403);
		expect(
			(
				await call('/outcomes/2026-10-19', readOnly.token, {
					method: 'PUT',
					body: JSON.stringify({ reviewed: true })
				})
			).status
		).toBe(403);

		// Upsert + in-place update + complete priority
		const upsertRes = await call(`/goals/${aliceGoal.id}/priority`, full.token, {
			method: 'PUT',
			body: JSON.stringify({
				text: 'Finish API',
				description: 'Outcomes + Journey',
				checkInDate: '2026-10-25'
			})
		});
		expect(upsertRes.status).toBe(200);
		expect(await upsertRes.json()).toMatchObject({
			priority: {
				goalId: aliceGoal.id,
				text: 'Finish API',
				description: 'Outcomes + Journey',
				checkInDate: '2026-10-25',
				completedAt: null
			}
		});
		const updatePriorityRes = await call(`/goals/${aliceGoal.id}/priority`, full.token, {
			method: 'PUT',
			body: JSON.stringify({ text: 'Finish v1 API', checkInDate: '2026-10-26' })
		});
		expect(updatePriorityRes.status).toBe(200);
		expect(await updatePriorityRes.json()).toMatchObject({
			priority: { goalId: aliceGoal.id, text: 'Finish v1 API', checkInDate: '2026-10-26' }
		});

		// Bob cannot mutate or complete Alice's goal priority
		expect(
			(
				await call(`/goals/${aliceGoal.id}/priority`, bobToken.token, {
					method: 'PUT',
					body: JSON.stringify({ text: 'Hijack' })
				})
			).status
		).toBe(404);
		expect(
			(
				await call(`/goals/${aliceGoal.id}/priority/complete`, bobToken.token, {
					method: 'POST',
					body: JSON.stringify({})
				})
			).status
		).toBe(404);

		const completeRes = await call(`/goals/${aliceGoal.id}/priority/complete`, full.token, {
			method: 'POST',
			body: JSON.stringify({ reflection: 'Shipped cleanly' })
		});
		expect(completeRes.status).toBe(200);
		const completedBody = (await completeRes.json()) as {
			priority: { completedAt: string | null; reflection: string | null };
		};
		expect(completedBody.priority.completedAt).toBeTruthy();
		expect(completedBody.priority.reflection).toBe('Shipped cleanly');

		// Completing again with no active priority returns 404
		expect(
			(
				await call(`/goals/${aliceGoal.id}/priority/complete`, full.token, {
					method: 'POST',
					body: JSON.stringify({})
				})
			).status
		).toBe(404);

		// Save outcome review + verify omitting verdicts preserves existing verdicts
		const reviewRes = await call('/outcomes/2026-10-19', full.token, {
			method: 'PUT',
			body: JSON.stringify({
				reviewed: true,
				statuses: [{ intentionId: aliceIntention.id, status: 'done' }],
				verdicts: [{ goalId: aliceGoal.id, verdict: 'enough', note: 'Good progress' }]
			})
		});
		expect(reviewRes.status).toBe(200);
		expect(await reviewRes.json()).toMatchObject({
			outcome: { date: '2026-10-19', reviewed: true }
		});

		const preserveVerdictsRes = await call('/outcomes/2026-10-19', full.token, {
			method: 'PUT',
			body: JSON.stringify({ reviewed: true })
		});
		expect(preserveVerdictsRes.status).toBe(200);

		// Invalid calendar dates and duplicate verdict goalIds return 400
		expect(
			(
				await call('/outcomes/2026-02-30', full.token, {
					method: 'PUT',
					body: JSON.stringify({ reviewed: true })
				})
			).status
		).toBe(400);
		expect(
			(
				await call('/outcomes/2026-10-19', full.token, {
					method: 'PUT',
					body: JSON.stringify({
						verdicts: [
							{ goalId: aliceGoal.id, verdict: 'enough' },
							{ goalId: aliceGoal.id, verdict: 'not_enough' }
						]
					})
				})
			).status
		).toBe(400);

		// Bob cannot reference Alice's goal or intention in his outcome review
		expect(
			(
				await call('/outcomes/2026-10-19', bobToken.token, {
					method: 'PUT',
					body: JSON.stringify({
						reviewed: true,
						verdicts: [{ goalId: aliceGoal.id, verdict: 'enough' }]
					})
				})
			).status
		).toBe(404);
		expect(
			(
				await call('/outcomes/2026-10-19', bobToken.token, {
					method: 'PUT',
					body: JSON.stringify({
						reviewed: true,
						statuses: [{ intentionId: aliceIntention.id, status: 'done' }]
					})
				})
			).status
		).toBe(404);

		const outcomesRes = await call('/outcomes?startDate=2026-10-01&endDate=2026-10-31', full.token);
		expect(outcomesRes.status).toBe(200);
		expect(await outcomesRes.json()).toMatchObject({
			outcomes: [
				{
					date: '2026-10-19',
					reviewed: true,
					verdicts: [{ goalId: aliceGoal.id, verdict: 'enough', note: 'Good progress' }]
				}
			]
		});

		// Journey page + single day
		const journeyDayRes = await call('/journey/2026-10-19', readOnly.token);
		expect(journeyDayRes.status).toBe(200);
		const journeyDay = (await journeyDayRes.json()) as {
			day: string;
			window: {
				outcomes: Array<{ date: string; reviewed: boolean }>;
				verdicts: Array<{ goalId: number; verdict: string }>;
				intentionsByDate: Record<string, Array<{ status: string; text: string }>>;
			};
		};
		expect(journeyDay.day).toBe('2026-10-19');
		expect(journeyDay.window.outcomes).toMatchObject([{ date: '2026-10-19', reviewed: true }]);
		expect(journeyDay.window.verdicts).toMatchObject([{ goalId: aliceGoal.id, verdict: 'enough' }]);
		expect(journeyDay.window.intentionsByDate['2026-10-19']).toMatchObject([
			{ status: 'done', text: 'Review outcomes via API' }
		]);

		const journeyPageRes = await call('/journey', readOnly.token);
		expect(journeyPageRes.status).toBe(200);
		expect(await journeyPageRes.json()).toMatchObject({
			hasMore: false,
			window: {
				outcomes: [{ date: '2026-10-19', reviewed: true }]
			}
		});

		// Bob's outcomes and journey do not see Alice's data
		expect(await (await call('/outcomes', bobToken.token)).json()).toEqual({ outcomes: [] });
		const bobJourneyRes = await call('/journey/2026-10-19', bobToken.token);
		expect(bobJourneyRes.status).toBe(200);
		expect(await bobJourneyRes.json()).toMatchObject({
			day: '2026-10-19',
			window: { outcomes: [], verdicts: [], intentionsByDate: {} }
		});
		expect(bobGoal.id).not.toBeNull();
	} finally {
		await db.destroy();
	}
});
