import { createDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { createServerClient } from '#lib/orpc/router.js';
import { handleApiV1Request } from '#lib/orpc/openapi.js';
import { DEFAULT_USER_ID } from '#lib/types/auth.js';
import { seedTestUser, testContext } from '#lib/server/auth/test-helpers.js';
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
	vi.stubEnv('SOMEPLICE_API_TOKEN', undefined);
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-10-20T00:10:00.000Z'));
	try {
		expect((await getToday()).status).toBe(401);
		vi.stubEnv('SOMEPLICE_API_TOKEN', 'someplice-test-token');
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

		const response = await getToday('Bearer someplice-test-token');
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
		expect(await (await getToday('Bearer someplice-test-token')).json()).toMatchObject({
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
			paths: Record<string, Record<string, { responses?: Record<string, { content?: unknown }> }>>;
		};
		expect(spec.openapi).toMatch(/^3\.1\./);
		expect(spec.paths['/me']?.get?.responses?.['200']?.content).toBeDefined();
		expect(spec.paths['/today']?.get?.responses?.['200']?.content).toBeDefined();
		expect(spec.paths['/goals']?.get?.responses?.['200']?.content).toBeDefined();
		expect(spec.paths['/goals/{id}']?.patch?.responses?.['200']?.content).toBeDefined();
		expect(spec.paths['/intentions']?.get?.responses?.['200']?.content).toBeDefined();
		expect(spec.paths['/focus']?.get?.responses?.['200']?.content).toBeDefined();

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
		vi.stubEnv('SOMEPLICE_API_TOKEN', 'cors-test-token');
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
					authorization: 'Bearer cors-test-token',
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
