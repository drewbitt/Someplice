import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { RouterClient } from '@orpc/server';
import type { Router } from '../src/lib/orpc/router.js';
import { customJsonSerializers } from '../src/lib/orpc/serializers.js';
import { openTestDb, resetTestDb } from './fixtures';

const endpoint = '/api/rpc';
test.beforeEach(resetTestDb);

function client(baseURL: string) {
	const responses: Response[] = [];
	const link = new RPCLink({
		url: `${baseURL}${endpoint}`,
		customJsonSerializers,
		headers: () => ({ Origin: baseURL }),
		fetch: async (input, init) => {
			const response = await fetch(input, init);
			responses.push(response.clone());
			return response;
		}
	});
	const api: RouterClient<Router> = createORPCClient(link);
	return { api, responses };
}

function storedTimeZone(): string | undefined {
	using db = openTestDb();
	return (
		db
			.prepare("SELECT value FROM user_settings WHERE key='timezone' AND userId='default'")
			.get() as { value: string } | undefined
	)?.value;
}

function seedIntention() {
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Read','navy')"
		).run();
		db.prepare(
			"INSERT INTO intentions(id,userId,goalId,orderNumber,status,text,day,date) VALUES(1,'default',1,1,'pending','Read','2026-01-02','2026-01-02T12:00:00.000Z')"
		).run();
	} finally {
		db.close();
	}
}

test('HTTP oRPC round-trips Date inputs and queries', async ({ baseURL }) => {
	seedIntention();
	const { api, responses } = client(baseURL!);
	const [goals, intentions] = await Promise.all([
		api.goals.list(),
		api.intentions.list({
			startDate: new Date('2026-01-02T00:00:00Z'),
			endDate: new Date('2026-01-02T00:00:00Z')
		})
	]);
	expect(goals).toMatchObject([{ id: 1, title: 'Read' }]);
	expect(intentions).toMatchObject([{ id: 1, text: 'Read' }]);
	expect(responses.every((r) => r.status === 200)).toBe(true);
});

test('HTTP uses 404 for missing rows and 400 for invalid inputs', async ({ baseURL }) => {
	const { api, responses } = client(baseURL!);
	await expect(api.intentions.delete(999)).rejects.toMatchObject({
		code: 'NOT_FOUND',
		status: 404
	});
	expect(responses.at(-1)?.status).toBe(404);
	await expect(api.outcomes.list({ limit: -1 })).rejects.toMatchObject({
		status: 400
	});
	expect(responses.at(-1)?.status).toBe(400);
});

test('HTTP rejects GET on mutations, malformed JSON, and unsupported Content-Type without writing', async ({
	request,
	baseURL
}) => {
	const getMutation = await request.get(`${endpoint}/settings/ensureTimeZone`);
	expect(getMutation.status()).toBe(405);

	const badJson = await request.post(`${endpoint}/settings/ensureTimeZone`, {
		data: '{not-json',
		headers: {
			'Content-Type': 'application/json',
			Origin: baseURL!
		}
	});
	expect(badJson.status()).toBe(400);

	const unsupportedType = await request.post(`${endpoint}/settings/ensureTimeZone`, {
		data: '<timeZone>Asia/Tokyo</timeZone>',
		headers: {
			'Content-Type': 'application/xml',
			Origin: baseURL!
		}
	});
	expect(unsupportedType.status()).toBe(400);

	expect(storedTimeZone()).toBeUndefined();
});

test('HTTP does not route adjacent path prefixes to oRPC procedures', async ({ request }) => {
	for (const path of ['/api/rpcsettings/ensureTimeZone', '/api/rpcgoals/list']) {
		const response = await request.get(path);
		expect(response.status()).toBe(404);
	}
});

test('HTTP rejects cross-origin form submissions without writing', async ({ request }) => {
	const response = await request.post(`${endpoint}/settings/ensureTimeZone`, {
		data: 'timeZone=Asia%2FTokyo',
		headers: {
			'Content-Type': 'application/x-www-form-urlencoded',
			Origin: 'https://other.invalid'
		}
	});
	expect(response.status()).toBe(403);
	expect(storedTimeZone()).toBeUndefined();
});

test('HTTP does not expose internal SQLite errors or production stacks', async ({ baseURL }) => {
	seedIntention();
	const db = openTestDb();
	try {
		db.exec(
			'CREATE TRIGGER fail_status BEFORE UPDATE ON intentions BEGIN SELECT private_error_marker(); END;'
		);
	} finally {
		db.close();
	}
	try {
		const { api, responses } = client(baseURL!);
		await expect(api.intentions.setStatus({ ids: [1], status: 'done' })).rejects.toMatchObject({
			message: 'Internal server error',
			code: 'INTERNAL_SERVER_ERROR',
			status: 500
		});
		const response = responses.at(-1)!;
		expect(response.status).toBe(500);
		const body = await response.text();
		expect(body).not.toContain('private_error_marker');
	} finally {
		const db = openTestDb();
		try {
			db.exec('DROP TRIGGER fail_status');
		} finally {
			db.close();
		}
	}
});

test('HTTP /api/v1/today enforces Bearer auth and returns today data with active timer', async ({
	request,
	baseURL
}) => {
	const today = new Date().toISOString().slice(0, 10);
	const apiToken = 'spl_e2e-api-token';
	const tokenHash = createHash('sha256').update(apiToken).digest('hex');
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Read','navy')"
		).run();
		db.prepare(
			"INSERT INTO intentions(id,userId,goalId,orderNumber,status,text,day,date) VALUES(1,'default',1,1,'pending','Read a chapter',?,?)"
		).run(today, `${today}T12:00:00.000Z`);
		db.prepare(
			"INSERT INTO api_tokens(id,userId,name,tokenPrefix,tokenHash,scopes,lastUsedAt,expiresAt,createdAt) VALUES('e2e-token','default','e2e',?,?,'today:read',NULL,NULL,?)"
		).run(apiToken.slice(0, 12), tokenHash, Date.now());
	} finally {
		db.close();
	}

	const missingAuth = await request.get('/api/v1/today');
	expect(missingAuth.status()).toBe(401);
	expect(missingAuth.headers()['www-authenticate']).toBe('Bearer');

	const wrongAuth = await request.get('/api/v1/today', {
		headers: { Authorization: 'Bearer wrong-token' }
	});
	expect(wrongAuth.status()).toBe(401);

	await client(baseURL!).api.focus.start({
		id: '22222222-2222-4222-8222-222222222222',
		kind: 'pomodoro',
		intentionId: 1,
		minutes: 25,
		preferences: {}
	});

	const ok = await request.get('/api/v1/today', {
		headers: { Authorization: `Bearer ${apiToken}` }
	});
	expect(ok.status()).toBe(200);
	expect(ok.headers()['cache-control']).toBe('no-store');
	const body = await ok.json();
	expect(body).toMatchObject({
		day: today,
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
		timer: {
			kind: 'pomodoro',
			status: 'running',
			startedOn: today,
			intentionId: 1,
			intentionText: 'Read a chapter'
		}
	});
	expect(body.timer.remainingSeconds).toBeGreaterThan(0);
	expect(body.timer.endsAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
});

test('HTTP /api/v1 drafts, settings, OpenAPI, docs redirect, llms.txt, and SKILL.md work end to end', async ({
	request
}) => {
	const apiToken = 'spl_e2e-full-token';
	const tokenHash = createHash('sha256').update(apiToken).digest('hex');
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Ship','navy')"
		).run();
		db.prepare(
			"INSERT INTO api_tokens(id,userId,name,tokenPrefix,tokenHash,scopes,lastUsedAt,expiresAt,createdAt) VALUES('e2e-full','default','full',?,?,'intentions:read intentions:write settings:read settings:write',NULL,NULL,?)"
		).run(apiToken.slice(0, 12), tokenHash, Date.now());
	} finally {
		db.close();
	}
	const auth = { Authorization: `Bearer ${apiToken}` };

	const docsRedirect = await request.get('/api/docs', { maxRedirects: 0 });
	expect(docsRedirect.status()).toBe(302);
	expect(docsRedirect.headers()['location']).toBe('/api/v1/docs');

	for (const path of ['/api/v1/openapi.json', '/llms.txt', '/SKILL.md']) {
		const res = await request.get(path);
		expect(res.status(), path).toBe(200);
	}

	const getSettings = await request.get('/api/v1/settings', { headers: auth });
	expect(getSettings.status()).toBe(200);

	const patchSettings = await request.patch('/api/v1/settings', {
		headers: auth,
		data: { timeZone: 'UTC', dayStartHour: 4 }
	});
	expect(patchSettings.status()).toBe(200);
	expect(await patchSettings.json()).toMatchObject({ timeZone: 'UTC', dayStartHour: 4 });

	const putDrafts = await request.put('/api/v1/drafts', {
		headers: auth,
		data: { text: '1) Write changelog' }
	});
	expect(putDrafts.status()).toBe(200);
	expect(await putDrafts.json()).toMatchObject({ text: '1) Write changelog' });

	const postDrafts = await request.post('/api/v1/drafts', {
		headers: auth,
		data: { text: '1a) Tag release' }
	});
	expect(postDrafts.status()).toBe(201);
	expect(await postDrafts.json()).toMatchObject({ text: '1) Write changelog\n1a) Tag release' });

	const getDrafts = await request.get('/api/v1/drafts', { headers: auth });
	expect(getDrafts.status()).toBe(200);
	expect((await getDrafts.json()).drafts).toHaveLength(2);

	const delDrafts = await request.delete('/api/v1/drafts', { headers: auth });
	expect(delDrafts.status()).toBe(204);
	expect(await (await request.get('/api/v1/drafts', { headers: auth })).json()).toEqual({
		drafts: [],
		text: ''
	});
});
