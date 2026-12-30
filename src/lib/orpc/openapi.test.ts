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

const call = (path: string, token: string, init?: RequestInit) => {
	const url = new URL(`http://localhost/api/v1${path}`);
	const headers = new Headers(init?.headers);
	headers.set('authorization', `Bearer ${token}`);
	if (init?.body && !headers.has('content-type')) {
		headers.set('content-type', 'application/json');
	}
	return handleApiV1Request(new Request(url, { ...init, headers }), url);
};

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
			},
			hasOutstandingReview: false,
			outstandingReviewDate: null,
			notDones: []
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
			info?: { description?: string };
			components?: { schemas?: Record<string, unknown> };
			paths: Record<
				string,
				Record<
					string,
					{
						operationId?: string;
						'x-scopes'?: string[];
						responses?: Record<string, { content?: unknown }>;
					}
				>
			>;
		};
		expect(spec.openapi).toMatch(/^3\.1\./);
		expect(spec.info?.description).toContain('/llms.txt');
		expect(spec.info?.description).toContain('/SKILL.md');
		expect(Object.keys(spec.components?.schemas ?? {})).toEqual(
			expect.arrayContaining([
				'Goal',
				'Intention',
				'Priority',
				'Draft',
				'TodaySnapshot',
				'FocusState',
				'UserExport'
			])
		);
		expect(spec.paths['/today']?.get?.operationId).toBe('getToday');
		expect(spec.paths['/drafts']?.post?.operationId).toBe('appendDrafts');
		expect(Object.keys(spec.paths['/drafts']?.post?.responses ?? {})).toEqual(
			expect.arrayContaining(['201', '400', '401', '403', '404'])
		);
		expect(spec.paths['/me']?.get?.responses?.['200']?.content).toBeDefined();
		expect(spec.paths['/me']?.get?.['x-scopes']).toBeUndefined();
		expect(spec.paths['/today']?.get?.['x-scopes']).toEqual(['today:read']);
		expect(spec.paths['/goals']?.get?.['x-scopes']).toEqual(['goals:read']);
		expect(spec.paths['/goals/{id}']?.patch?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/{id}']?.delete?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/{id}/archive']?.post?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/{id}/restore']?.post?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/reorder']?.post?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/{id}/priority']?.put?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/{id}/priority']?.delete?.['x-scopes']).toEqual(['goals:write']);
		expect(spec.paths['/goals/{id}/priority/complete']?.post?.['x-scopes']).toEqual([
			'goals:write'
		]);
		expect(spec.paths['/intentions']?.get?.['x-scopes']).toEqual(['intentions:read']);
		expect(spec.paths['/intentions/batch']?.post?.['x-scopes']).toEqual(['intentions:write']);
		expect(spec.paths['/intentions/{id}/append']?.post?.['x-scopes']).toEqual(['intentions:write']);
		expect(spec.paths['/intentions/reorder']?.post?.['x-scopes']).toEqual(['intentions:write']);
		expect(spec.paths['/focus']?.get?.['x-scopes']).toEqual(['focus:read']);
		expect(spec.paths['/outcomes']?.get?.['x-scopes']).toEqual(['outcomes:read']);
		expect(spec.paths['/outcomes/{date}']?.put?.['x-scopes']).toEqual(['outcomes:write']);
		expect(spec.paths['/journey']?.get?.['x-scopes']).toEqual(['journey:read']);
		expect(spec.paths['/journey/{date}']?.get?.['x-scopes']).toEqual(['journey:read']);
		expect(spec.paths['/settings']?.get?.['x-scopes']).toEqual(['settings:read']);
		expect(spec.paths['/settings']?.patch?.['x-scopes']).toEqual(['settings:write']);
		expect(spec.paths['/drafts']?.get?.['x-scopes']).toEqual(['intentions:read']);
		expect(spec.paths['/drafts']?.post?.['x-scopes']).toEqual(['intentions:write']);
		expect(spec.paths['/drafts']?.put?.['x-scopes']).toEqual(['intentions:write']);
		expect(spec.paths['/drafts']?.delete?.['x-scopes']).toEqual(['intentions:write']);
		expect(spec.paths['/export']?.get?.['x-scopes']).toEqual(['export:read']);

		// Removed /api/v1/llms.txt and /api/v1/skill.md aliases are no longer public
		const db = createDb(':memory:');
		setDb(db);
		await runMigrations(db);
		try {
			const user = await seedTestUser(db, createTestUser('alias-check', 'alias'));
			const token = await createApiToken(db, user.id, { name: 'check', scopes: ['today:read'] });
			for (const path of ['/api/v1/llms.txt', '/api/v1/skill.md']) {
				const aliasUrl = new URL(`http://localhost${path}`);
				expect((await handleApiV1Request(new Request(aliasUrl), aliasUrl)).status).toBe(401);
				expect(
					(
						await handleApiV1Request(
							new Request(aliasUrl, { headers: { authorization: `Bearer ${token.token}` } }),
							aliasUrl
						)
					).status
				).toBe(404);
			}
		} finally {
			await db.destroy();
		}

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
		const url = new URL('http://localhost/api/v1/today');
		const unsetPreflight = await handleApiV1Request(
			new Request(url, {
				method: 'OPTIONS',
				headers: {
					origin: 'https://companion.example',
					'access-control-request-method': 'GET'
				}
			}),
			url
		);
		expect(unsetPreflight.status).toBe(204);
		expect(unsetPreflight.headers.get('access-control-allow-origin')).toBeNull();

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

it('exposes outstanding review status, 3-day notDones, and repeating ) notation in /today JSON and text', async () => {
	const db = createDb(':memory:');
	setDb(db);
	await runMigrations(db);
	await seedTestUser(db);
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-10-20T12:00:00.000Z'));
	try {
		const token = await createApiToken(db, DEFAULT_USER_ID, {
			name: 'today-notdones',
			scopes: ['today:read']
		});
		await db
			.insertInto('goals')
			.values([
				{ id: 1, userId: DEFAULT_USER_ID, active: 1, orderNumber: 1, title: 'Ship', color: 'navy' },
				{ id: 2, userId: DEFAULT_USER_ID, active: 1, orderNumber: 2, title: 'Move', color: 'teal' },
				{
					id: 3,
					userId: DEFAULT_USER_ID,
					active: 0,
					orderNumber: 0,
					title: 'Old',
					color: 'gray'
				}
			])
			.execute();
		await db
			.insertInto('intentions')
			.values([
				// Missed twice consecutively (day -2 and day -1) -> missCount = 2, renders "1a)))"
				{
					id: 1,
					userId: DEFAULT_USER_ID,
					goalId: 1,
					orderNumber: 1,
					status: 'pending',
					text: 'Write docs',
					subIntentionQualifier: 'a',
					day: '2026-10-18',
					date: '2026-10-18T12:00:00.000Z'
				},
				{
					id: 2,
					userId: DEFAULT_USER_ID,
					goalId: 1,
					orderNumber: 1,
					status: 'pending',
					text: 'Write docs',
					subIntentionQualifier: 'a',
					day: '2026-10-19',
					date: '2026-10-19T12:00:00.000Z'
				},
				// Already planned today -> excluded from notDones
				{
					id: 3,
					userId: DEFAULT_USER_ID,
					goalId: 2,
					orderNumber: 2,
					status: 'pending',
					text: 'Walk 30m',
					day: '2026-10-19',
					date: '2026-10-19T12:00:00.000Z'
				},
				{
					id: 4,
					userId: DEFAULT_USER_ID,
					goalId: 2,
					orderNumber: 1,
					status: 'pending',
					text: 'Walk 30m',
					day: '2026-10-20',
					date: '2026-10-20T12:00:00.000Z'
				},
				// Archived goal -> excluded from notDones
				{
					id: 5,
					userId: DEFAULT_USER_ID,
					goalId: 3,
					orderNumber: 3,
					status: 'pending',
					text: 'Archived item',
					day: '2026-10-19',
					date: '2026-10-19T12:00:00.000Z'
				},
				// Deferred yesterday -> missCount = 0
				{
					id: 6,
					userId: DEFAULT_USER_ID,
					goalId: 2,
					orderNumber: 4,
					status: 'not_today',
					text: 'Stretch',
					day: '2026-10-19',
					date: '2026-10-19T12:00:00.000Z'
				}
			])
			.execute();

		const jsonRes = await getToday(`Bearer ${token.token}`);
		expect(jsonRes.status).toBe(200);
		expect(await jsonRes.json()).toMatchObject({
			day: '2026-10-20',
			hasOutstandingReview: true,
			outstandingReviewDate: '2026-10-19',
			notDones: [
				{
					id: 2,
					goalId: 1,
					text: 'Write docs',
					status: 'pending',
					day: '2026-10-19',
					subIntentionQualifier: 'a',
					missCount: 2
				},
				{
					id: 6,
					goalId: 2,
					text: 'Stretch',
					status: 'not_today',
					day: '2026-10-19',
					subIntentionQualifier: null,
					missCount: 0
				}
			]
		});

		const textUrl = new URL('http://localhost/api/v1/today?format=text');
		const textRes = await handleApiV1Request(
			new Request(textUrl, { headers: { authorization: `Bearer ${token.token}` } }),
			textUrl
		);
		expect(textRes.status).toBe(200);
		const text = await textRes.text();
		expect(text).toContain('Review due: 2026-10-19');
		expect(text).toContain('NotDones:');
		expect(text).toContain('- 1a))) Write docs');
		expect(text).toContain('- 2) Stretch');
	} finally {
		vi.useRealTimers();
		await db.destroy();
	}
});

it('supports goal lifecycle, batch/append/reorder intentions, and scoped export with tenant isolation', async () => {
	const db = createDb(':memory:');
	setDb(db);
	await runMigrations(db);
	try {
		const alice = await seedTestUser(db, createTestUser('alice-m08', 'alice'));
		const bob = await seedTestUser(db, createTestUser('bob-m08', 'bob'));

		const aliceToken = await createApiToken(db, alice.id, {
			name: 'alice-full',
			scopes: ['goals:read', 'goals:write', 'intentions:read', 'intentions:write', 'export:read']
		});
		const aliceReadOnly = await createApiToken(db, alice.id, {
			name: 'alice-ro',
			scopes: ['goals:read', 'intentions:read']
		});
		const bobToken = await createApiToken(db, bob.id, {
			name: 'bob-full',
			scopes: ['goals:read', 'goals:write', 'intentions:read', 'intentions:write', 'export:read']
		});

		// Create two active goals for Alice and one for Bob
		const g1 = (
			(await (
				await call('/goals', aliceToken.token, {
					method: 'POST',
					body: JSON.stringify({ title: 'First', color: 'navy' })
				})
			).json()) as { goal: { id: number; orderNumber: number } }
		).goal;
		const g2 = (
			(await (
				await call('/goals', aliceToken.token, {
					method: 'POST',
					body: JSON.stringify({ title: 'Second', color: 'teal' })
				})
			).json()) as { goal: { id: number; orderNumber: number } }
		).goal;
		await call('/goals', bobToken.token, {
			method: 'POST',
			body: JSON.stringify({ title: 'Bob Private Goal', color: 'amber' })
		});

		// Scope enforcement
		expect(
			(await call(`/goals/${g1.id}/archive`, aliceReadOnly.token, { method: 'POST' })).status
		).toBe(403);
		expect(
			(await call(`/goals/${g1.id}/restore`, aliceReadOnly.token, { method: 'POST' })).status
		).toBe(403);
		expect(
			(
				await call('/goals/reorder', aliceReadOnly.token, {
					method: 'POST',
					body: JSON.stringify({ goalIds: [g2.id, g1.id] })
				})
			).status
		).toBe(403);
		expect(
			(await call(`/goals/${g1.id}/priority`, aliceReadOnly.token, { method: 'DELETE' })).status
		).toBe(403);
		expect((await call(`/goals/${g1.id}`, aliceReadOnly.token, { method: 'DELETE' })).status).toBe(
			403
		);
		expect(
			(
				await call('/intentions/batch', aliceReadOnly.token, {
					method: 'POST',
					body: JSON.stringify({ text: '1) Blocked' })
				})
			).status
		).toBe(403);
		expect((await call('/export', aliceReadOnly.token)).status).toBe(403);

		// Cross-tenant isolation (Bob gets 404 on Alice's goals)
		expect((await call(`/goals/${g1.id}/archive`, bobToken.token, { method: 'POST' })).status).toBe(
			404
		);
		expect(
			(await call(`/goals/${g1.id}/priority`, bobToken.token, { method: 'DELETE' })).status
		).toBe(404);
		expect((await call(`/goals/${g1.id}`, bobToken.token, { method: 'DELETE' })).status).toBe(404);

		// Goal priority set & clear
		expect(
			(
				await call(`/goals/${g1.id}/priority`, aliceToken.token, {
					method: 'PUT',
					body: JSON.stringify({ text: 'Temp priority' })
				})
			).status
		).toBe(200);
		expect(
			(await call(`/goals/${g1.id}/priority`, aliceToken.token, { method: 'DELETE' })).status
		).toBe(204);
		const afterClear = (await (await call('/goals', aliceToken.token)).json()) as {
			goals: Array<{ id: number; priority: unknown }>;
		};
		expect(afterClear.goals.find((g) => g.id === g1.id)?.priority).toBeNull();

		// Reorder goals
		const reorderRes = await call('/goals/reorder', aliceToken.token, {
			method: 'POST',
			body: JSON.stringify({ goalIds: [g2.id, g1.id] })
		});
		expect(reorderRes.status).toBe(200);
		expect(await reorderRes.json()).toMatchObject({
			goals: [
				{ id: g2.id, orderNumber: 1 },
				{ id: g1.id, orderNumber: 2 }
			]
		});

		// Batch create intentions (shorthand + invalid shorthand + structured items)
		const badShorthand = await call('/intentions/batch', aliceToken.token, {
			method: 'POST',
			body: JSON.stringify({ text: '9) No such goal' })
		});
		expect(badShorthand.status).toBe(400);

		const shorthandRes = await call('/intentions/batch', aliceToken.token, {
			method: 'POST',
			body: JSON.stringify({ text: '1) Morning run\n2a) Write specs' })
		});
		expect(shorthandRes.status).toBe(201);
		const shorthandBody = (await shorthandRes.json()) as {
			intentions: Array<{
				id: number;
				goalId: number;
				text: string;
				subIntentionQualifier: string | null;
			}>;
		};
		expect(shorthandBody.intentions).toMatchObject([
			{ goalId: g2.id, text: 'Morning run', subIntentionQualifier: null },
			{ goalId: g1.id, text: 'Write specs', subIntentionQualifier: 'a' }
		]);

		const itemsRes = await call('/intentions/batch', aliceToken.token, {
			method: 'POST',
			body: JSON.stringify({
				items: [{ goalOrderNumber: 1, text: 'Stretch afterwards' }]
			})
		});
		expect(itemsRes.status).toBe(201);
		const itemsBody = (await itemsRes.json()) as {
			intentions: Array<{ id: number; goalId: number; text: string }>;
		};
		const [i1, i2] = shorthandBody.intentions;
		const [i3] = itemsBody.intentions;

		// Append & reorder intentions (and cross-tenant 404)
		expect(
			(
				await call(`/intentions/${i1.id}/append`, bobToken.token, {
					method: 'POST',
					body: JSON.stringify({ text: 'hijack' })
				})
			).status
		).toBe(404);
		const appendRes = await call(`/intentions/${i1.id}/append`, aliceToken.token, {
			method: 'POST',
			body: JSON.stringify({ text: '5k' })
		});
		expect(appendRes.status).toBe(200);
		expect(await appendRes.json()).toMatchObject({
			intention: { id: i1.id, text: 'Morning run 5k' }
		});

		const reorderIntRes = await call('/intentions/reorder', aliceToken.token, {
			method: 'POST',
			body: JSON.stringify({ intentionIds: [i3.id, i2.id, i1.id] })
		});
		expect(reorderIntRes.status).toBe(200);
		expect(await reorderIntRes.json()).toMatchObject({
			intentions: [
				{ id: i3.id, orderNumber: 1 },
				{ id: i2.id, orderNumber: 2 },
				{ id: i1.id, orderNumber: 3 }
			]
		});

		// Export endpoint returns Alice's data only without token secrets
		const exportRes = await call('/export', aliceToken.token);
		expect(exportRes.status).toBe(200);
		const exportText = await exportRes.text();
		expect(exportText).not.toContain('Bob Private Goal');
		expect(exportText).not.toContain(aliceToken.token);
		const exportJson = JSON.parse(exportText) as {
			version: number;
			goals: unknown[];
			goalLogs: unknown[];
			intentions: unknown[];
			outcomes: unknown[];
			outcomeVerdicts: unknown[];
			priorities: unknown[];
			focusSessions: unknown[];
		};
		expect(exportJson.version).toBe(1);
		expect(exportJson.goals).toHaveLength(2);
		expect(exportJson.intentions).toHaveLength(3);
		expect(Array.isArray(exportJson.goalLogs)).toBe(true);
		expect(Array.isArray(exportJson.outcomes)).toBe(true);
		expect(Array.isArray(exportJson.outcomeVerdicts)).toBe(true);
		expect(Array.isArray(exportJson.priorities)).toBe(true);
		expect(Array.isArray(exportJson.focusSessions)).toBe(true);

		// Archive, restore, and delete goal
		const archiveRes = await call(`/goals/${g1.id}/archive`, aliceToken.token, { method: 'POST' });
		expect(archiveRes.status).toBe(200);
		expect(await archiveRes.json()).toMatchObject({ goal: { id: g1.id, active: 0 } });

		const restoreRes = await call(`/goals/${g1.id}/restore`, aliceToken.token, { method: 'POST' });
		expect(restoreRes.status).toBe(200);
		expect(await restoreRes.json()).toMatchObject({ goal: { id: g1.id, active: 1 } });

		expect((await call(`/goals/${g1.id}`, aliceToken.token, { method: 'DELETE' })).status).toBe(
			204
		);
		const afterDelete = (await (await call('/goals', aliceToken.token)).json()) as {
			goals: Array<{ id: number }>;
		};
		expect(afterDelete.goals.map((g) => g.id)).toEqual([g2.id]);
	} finally {
		await db.destroy();
	}
});

it('supports scoped /settings and /drafts endpoints with validation and tenant isolation', async () => {
	const db = createDb(':memory:');
	setDb(db);
	await runMigrations(db);
	try {
		const alice = await seedTestUser(db, createTestUser('alice-m09', 'alice'));
		const bob = await seedTestUser(db, createTestUser('bob-m09', 'bob'));

		const aliceFull = await createApiToken(db, alice.id, {
			name: 'alice-m09-full',
			scopes: [
				'goals:read',
				'goals:write',
				'intentions:read',
				'intentions:write',
				'settings:read',
				'settings:write'
			]
		});
		const aliceReadOnly = await createApiToken(db, alice.id, {
			name: 'alice-m09-ro',
			scopes: ['intentions:read', 'settings:read']
		});
		const aliceNoSettings = await createApiToken(db, alice.id, {
			name: 'alice-no-settings',
			scopes: ['today:read']
		});
		const bobFull = await createApiToken(db, bob.id, {
			name: 'bob-m09-full',
			scopes: [
				'goals:read',
				'goals:write',
				'intentions:read',
				'intentions:write',
				'settings:read',
				'settings:write'
			]
		});

		// Scope enforcement on /settings and /drafts
		expect((await call('/settings', aliceNoSettings.token)).status).toBe(403);
		expect(
			(
				await call('/settings', aliceReadOnly.token, {
					method: 'PATCH',
					body: JSON.stringify({ dayStartHour: 5 })
				})
			).status
		).toBe(403);
		expect((await call('/drafts', aliceNoSettings.token)).status).toBe(403);
		expect(
			(
				await call('/drafts', aliceReadOnly.token, {
					method: 'PUT',
					body: JSON.stringify({ text: '1) Blocked' })
				})
			).status
		).toBe(403);
		expect((await call('/drafts', aliceReadOnly.token, { method: 'DELETE' })).status).toBe(403);

		// GET & PATCH /settings validation and reflection in /me
		const initialSettings = await call('/settings', aliceReadOnly.token);
		expect(initialSettings.status).toBe(200);
		expect(await initialSettings.json()).toMatchObject({ dayStartHour: 0 });

		expect(
			(
				await call('/settings', aliceFull.token, {
					method: 'PATCH',
					body: JSON.stringify({ timeZone: 'Not/A_Zone' })
				})
			).status
		).toBe(400);
		expect(
			(
				await call('/settings', aliceFull.token, {
					method: 'PATCH',
					body: JSON.stringify({ dayStartHour: 12 })
				})
			).status
		).toBe(400);

		const patchedSettings = await call('/settings', aliceFull.token, {
			method: 'PATCH',
			body: JSON.stringify({ timeZone: 'Asia/Kolkata', dayStartHour: 5 })
		});
		expect(patchedSettings.status).toBe(200);
		const patchedBody = (await patchedSettings.json()) as {
			timeZone: string;
			dayStartHour: number;
			day: string;
		};
		expect(patchedBody).toMatchObject({ timeZone: 'Asia/Kolkata', dayStartHour: 5 });
		expect(await (await call('/me', aliceFull.token)).json()).toMatchObject({
			timeZone: 'Asia/Kolkata',
			dayStartHour: 5,
			day: patchedBody.day
		});

		// Verify Bob's settings stay isolated
		expect(await (await call('/settings', bobFull.token)).json()).toMatchObject({
			dayStartHour: 0
		});

		// Create goals for Alice & Bob
		const g1 = (
			(await (
				await call('/goals', aliceFull.token, {
					method: 'POST',
					body: JSON.stringify({ title: 'Build', color: 'navy' })
				})
			).json()) as { goal: { id: number } }
		).goal;
		const g2 = (
			(await (
				await call('/goals', aliceFull.token, {
					method: 'POST',
					body: JSON.stringify({ title: 'Move', color: 'teal' })
				})
			).json()) as { goal: { id: number } }
		).goal;
		const bobGoal = (
			(await (
				await call('/goals', bobFull.token, {
					method: 'POST',
					body: JSON.stringify({ title: 'Bob', color: 'amber' })
				})
			).json()) as { goal: { id: number } }
		).goal;

		// OpenAPI spec does NOT expose a date parameter on POST /intentions
		const specRes = await handleApiV1Request(
			new Request(new URL('http://localhost/api/v1/openapi.json')),
			new URL('http://localhost/api/v1/openapi.json')
		);
		const spec = (await specRes.json()) as {
			paths: Record<
				string,
				Record<
					string,
					{
						requestBody?: {
							content?: {
								'application/json'?: { schema?: { properties?: Record<string, unknown> } };
							};
						};
					}
				>
			>;
		};
		expect(
			spec.paths['/intentions']?.post?.requestBody?.content?.['application/json']?.schema
				?.properties?.date
		).toBeUndefined();

		// /drafts shorthand replacement + invalid shorthand 400
		expect((await call('/drafts', aliceFull.token)).status).toBe(200);
		expect(
			(
				await call('/drafts', aliceFull.token, {
					method: 'PUT',
					body: JSON.stringify({ text: '9) Invalid goal' })
				})
			).status
		).toBe(400);

		const putTextRes = await call('/drafts', aliceFull.token, {
			method: 'PUT',
			body: JSON.stringify({ text: '1) Write docs\n2a) Run 5k' })
		});
		expect(putTextRes.status).toBe(200);
		expect(await putTextRes.json()).toMatchObject({
			text: '1) Write docs\n2a) Run 5k',
			drafts: [
				{ goalId: g1.id, orderNumber: 1, text: 'Write docs', subIntentionQualifier: null },
				{ goalId: g2.id, orderNumber: 2, text: 'Run 5k', subIntentionQualifier: 'a' }
			]
		});

		// Cross-tenant goalId rejected with 404 without wiping Alice's drafts
		expect(
			(
				await call('/drafts', aliceFull.token, {
					method: 'PUT',
					body: JSON.stringify({ items: [{ goalId: bobGoal.id, text: 'Hijack' }] })
				})
			).status
		).toBe(404);
		expect(await (await call('/drafts', aliceReadOnly.token)).json()).toMatchObject({
			text: '1) Write docs\n2a) Run 5k'
		});
		expect(await (await call('/drafts', bobFull.token)).json()).toEqual({ drafts: [], text: '' });

		// Structured items replacement + empty string / empty array / DELETE clear
		const putItemsRes = await call('/drafts', aliceFull.token, {
			method: 'PUT',
			body: JSON.stringify({
				items: [{ goalOrderNumber: 2, text: 'Stretch', subIntentionQualifier: 'b' }]
			})
		});
		expect(putItemsRes.status).toBe(200);
		expect(await putItemsRes.json()).toMatchObject({
			text: '2b) Stretch',
			drafts: [{ goalId: g2.id, orderNumber: 1, text: 'Stretch', subIntentionQualifier: 'b' }]
		});

		const clearTextRes = await call('/drafts', aliceFull.token, {
			method: 'PUT',
			body: JSON.stringify({ text: '   ' })
		});
		expect(clearTextRes.status).toBe(200);
		expect(await clearTextRes.json()).toEqual({ drafts: [], text: '' });

		await call('/drafts', aliceFull.token, {
			method: 'PUT',
			body: JSON.stringify({ text: '1) Keep briefly' })
		});
		const clearItemsRes = await call('/drafts', aliceFull.token, {
			method: 'PUT',
			body: JSON.stringify({ items: [] })
		});
		expect(clearItemsRes.status).toBe(200);
		expect(await clearItemsRes.json()).toEqual({ drafts: [], text: '' });

		await call('/drafts', aliceFull.token, {
			method: 'PUT',
			body: JSON.stringify({ text: '1) Delete me' })
		});
		expect((await call('/drafts', aliceFull.token, { method: 'DELETE' })).status).toBe(204);
		expect(await (await call('/drafts', aliceFull.token)).json()).toEqual({ drafts: [], text: '' });

		// POST /drafts scope enforcement, validation, append, and archived-goal draft preservation
		expect(
			(
				await call('/drafts', aliceReadOnly.token, {
					method: 'POST',
					body: JSON.stringify({ text: '1) Blocked' })
				})
			).status
		).toBe(403);
		expect(
			(
				await call('/drafts', aliceFull.token, {
					method: 'POST',
					body: JSON.stringify({ text: '   ' })
				})
			).status
		).toBe(400);
		expect(
			(
				await call('/drafts', aliceFull.token, {
					method: 'POST',
					body: JSON.stringify({ text: '9) Missing goal' })
				})
			).status
		).toBe(400);
		expect(
			(
				await call('/drafts', aliceFull.token, {
					method: 'POST',
					body: JSON.stringify({ items: [{ goalId: bobGoal.id, text: 'Hijack' }] })
				})
			).status
		).toBe(404);

		// Seed a draft referencing g2, then archive g2 and verify POST /drafts preserves it
		expect(
			(
				await call('/drafts', aliceFull.token, {
					method: 'PUT',
					body: JSON.stringify({ text: '2) On goal two' })
				})
			).status
		).toBe(200);
		expect(
			(await call(`/goals/${g2.id}/archive`, aliceFull.token, { method: 'POST' })).status
		).toBe(200);

		const appendTextRes = await call('/drafts', aliceFull.token, {
			method: 'POST',
			body: JSON.stringify({ text: '1a) Appended task' })
		});
		expect(appendTextRes.status).toBe(201);
		expect(await appendTextRes.json()).toMatchObject({
			drafts: [
				{ goalId: g2.id, orderNumber: 1, text: 'On goal two', subIntentionQualifier: null },
				{ goalId: g1.id, orderNumber: 2, text: 'Appended task', subIntentionQualifier: 'a' }
			],
			text: '1a) Appended task'
		});

		const appendItemsRes = await call('/drafts', aliceFull.token, {
			method: 'POST',
			body: JSON.stringify({
				items: [{ goalOrderNumber: 1, text: 'Second append' }]
			})
		});
		expect(appendItemsRes.status).toBe(201);
		expect(await appendItemsRes.json()).toMatchObject({
			drafts: [
				{ goalId: g2.id, orderNumber: 1, text: 'On goal two' },
				{ goalId: g1.id, orderNumber: 2, text: 'Appended task', subIntentionQualifier: 'a' },
				{ goalId: g1.id, orderNumber: 3, text: 'Second append', subIntentionQualifier: null }
			]
		});

		// Exceeding 50 total drafts returns 400 without corrupting existing rows
		const tooManyItems = Array.from({ length: 48 }, (_, i) => ({
			goalOrderNumber: 1,
			text: `Extra ${i + 1}`
		}));
		expect(
			(
				await call('/drafts', aliceFull.token, {
					method: 'POST',
					body: JSON.stringify({ items: tooManyItems })
				})
			).status
		).toBe(400);
		expect(
			((await (await call('/drafts', aliceReadOnly.token)).json()) as { drafts: unknown[] }).drafts
		).toHaveLength(3);

		// Goal-cascade deletion leaves a high orderNumber gap: cap must count rows, not MAX(orderNumber)
		const doomedGoalRes = await call('/goals', aliceFull.token, {
			method: 'POST',
			body: JSON.stringify({ title: 'Doomed goal', color: '#dc2626' })
		});
		expect(doomedGoalRes.status).toBe(201);
		const doomedGoal = ((await doomedGoalRes.json()) as { goal: { id: number } }).goal;
		const fullWithGap = [
			...Array.from({ length: 49 }, (_, i) => ({ goalId: doomedGoal.id, text: `Gap ${i + 1}` })),
			{ goalId: g1.id, text: 'Survivor at 50' }
		];
		expect(
			(
				await call('/drafts', aliceFull.token, {
					method: 'PUT',
					body: JSON.stringify({ items: fullWithGap })
				})
			).status
		).toBe(200);
		expect(
			(await call(`/goals/${doomedGoal.id}`, aliceFull.token, { method: 'DELETE' })).status
		).toBe(204);
		const afterGapAppend = await call('/drafts', aliceFull.token, {
			method: 'POST',
			body: JSON.stringify({ items: [{ goalId: g1.id, text: 'Added after cascade' }] })
		});
		expect(afterGapAppend.status).toBe(201);
		expect(await afterGapAppend.json()).toMatchObject({
			drafts: [
				{ goalId: g1.id, orderNumber: 50, text: 'Survivor at 50' },
				{ goalId: g1.id, orderNumber: 51, text: 'Added after cascade' }
			]
		});
	} finally {
		await db.destroy();
	}
});

it('emits boolean OpenAPI schema for GET /goals, coerces active query, filters nextAction to active goals, and allows HEAD on public docs', async () => {
	const db = createDb(':memory:');
	setDb(db);
	await runMigrations(db);
	try {
		const alice = await seedTestUser(db, createTestUser('alice-schema', 'alice'));
		const token = await createApiToken(db, alice.id, {
			name: 'full',
			scopes: ['goals:read', 'goals:write', 'intentions:write', 'today:read']
		});

		const headSpecUrl = new URL('http://localhost/api/v1/openapi.json');
		const headRes = await handleApiV1Request(
			new Request(headSpecUrl, { method: 'HEAD' }),
			headSpecUrl
		);
		expect(headRes.status).toBe(200);

		const specRes = await handleApiV1Request(new Request(headSpecUrl), headSpecUrl);
		const spec = (await specRes.json()) as {
			paths: {
				'/goals': {
					get: {
						parameters: Array<{
							name: string;
							schema: { type?: string; default?: unknown };
						}>;
					};
				};
			};
		};
		const activeParam = spec.paths['/goals'].get.parameters.find((p) => p.name === 'active');
		expect(activeParam?.schema).toMatchObject({ type: 'boolean', default: true });

		const g1 = (
			(await (
				await call('/goals', token.token, {
					method: 'POST',
					body: JSON.stringify({ title: 'First', color: 'navy' })
				})
			).json()) as { goal: { id: number } }
		).goal;
		const g2 = (
			(await (
				await call('/goals', token.token, {
					method: 'POST',
					body: JSON.stringify({ title: 'Second', color: 'teal' })
				})
			).json()) as { goal: { id: number } }
		).goal;

		await call('/intentions/batch', token.token, {
			method: 'POST',
			body: JSON.stringify({ text: '1) Archived task\n2) Active task' })
		});
		expect((await call(`/goals/${g1.id}/archive`, token.token, { method: 'POST' })).status).toBe(
			200
		);

		const activeGoals = (await (await call('/goals?active=true', token.token)).json()) as {
			goals: Array<{ id: number }>;
		};
		expect(activeGoals.goals.map((g) => g.id)).toEqual([g2.id]);
		const archivedGoals = (await (await call('/goals?active=false', token.token)).json()) as {
			goals: Array<{ id: number }>;
		};
		expect(archivedGoals.goals.map((g) => g.id)).toEqual([g1.id]);
		expect((await call('/goals?active=bogus', token.token)).status).toBe(400);

		const todayBody = (await (await call('/today', token.token)).json()) as {
			nextAction: { text: string; goalId: number } | null;
		};
		expect(todayBody.nextAction).toMatchObject({ goalId: g2.id, text: 'Active task' });
	} finally {
		await db.destroy();
	}
});
