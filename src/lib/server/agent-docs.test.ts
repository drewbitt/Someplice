import { createDb, setDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { renderLlmsTxt, renderSkillMd } from '#lib/server/agent-docs.js';
import { createApiToken } from '#lib/server/auth/api-token.js';
import { createTestUser, seedTestUser } from '#lib/server/auth/test-helpers.js';
import { buildUserExport, UserExportSchema } from '#lib/server/export.js';
import { GET as getLlmsTxt } from '../../routes/llms.txt/+server.js';
import { GET as getSkillMd } from '../../routes/SKILL.md/+server.js';
import { expect, it, vi } from 'vite-plus/test';

it('renders llms.txt and SKILL.md with normalized origin and accurate cache headers', async () => {
	const llms = renderLlmsTxt('https://someplice.example///');
	expect(llms).toContain('# Someplice');
	expect(llms).toContain('https://someplice.example/api/v1/openapi.json');
	expect(llms).toContain('https://someplice.example/SKILL.md');
	expect(llms).toContain('executor add openapi someplice');
	expect(llms).not.toContain('DELETE /api/v1/goals/{id}');

	const skill = renderSkillMd('https://someplice.example/');
	expect(skill).toContain('name: someplice');
	expect(skill).toContain('`GET /api/v1/drafts` | `intentions:read`');
	expect(skill).toContain('`POST /api/v1/drafts` | `intentions:write`');
	expect(skill).toContain('`PUT /api/v1/drafts` | `intentions:write`');
	expect(skill).toContain('`DELETE /api/v1/drafts` | `intentions:write`');
	expect(skill).toContain('`GET /api/v1/settings` | `settings:read`');
	expect(skill).toContain('`PATCH /api/v1/settings` | `settings:write`');
	expect(skill).toContain('`POST /api/v1/intentions/batch` | `intentions:write`');
	expect(skill).toContain('`GET /api/v1/export` | `export:read`');
	expect(skill).toContain('DELETE /api/v1/goals/{id}');

	vi.stubEnv('ORIGIN', '');
	vi.stubEnv('SOMEPLICE_PUBLIC_ORIGIN', '');
	vi.stubEnv('SOMEPLICE_API_CORS_ORIGIN', 'https://app.example');
	try {
		const localUrl = new URL('http://localhost:3000/llms.txt');
		const localLlms = await getLlmsTxt({
			request: new Request(localUrl),
			url: localUrl
		} as Parameters<typeof getLlmsTxt>[0]);
		expect(localLlms.status).toBe(200);
		expect(localLlms.headers.get('content-type')).toContain('text/markdown');
		expect(localLlms.headers.get('cache-control')).toBe('private, max-age=300');
		expect(localLlms.headers.get('vary')).toBe('Origin');
		expect(await localLlms.text()).toContain('http://localhost:3000/api/v1/openapi.json');

		const localSkillUrl = new URL('http://localhost:3000/SKILL.md');
		const localSkill = await getSkillMd({
			request: new Request(localSkillUrl, { headers: { origin: 'https://app.example' } }),
			url: localSkillUrl
		} as Parameters<typeof getSkillMd>[0]);
		expect(localSkill.status).toBe(200);
		expect(localSkill.headers.get('content-type')).toContain('text/markdown');
		expect(localSkill.headers.get('cache-control')).toBe('private, max-age=300');
		expect(localSkill.headers.get('access-control-allow-origin')).toBe('https://app.example');
		expect(localSkill.headers.get('vary')).toBe('Origin');
		expect(await localSkill.text()).toContain('name: someplice');

		vi.stubEnv('ORIGIN', 'https://public.someplice.test');
		const publicLlms = await getLlmsTxt({
			request: new Request(localUrl),
			url: localUrl
		} as Parameters<typeof getLlmsTxt>[0]);
		expect(publicLlms.headers.get('cache-control')).toBe('public, max-age=300');
		expect(publicLlms.headers.get('vary')).toBe('Origin');
		expect(await publicLlms.text()).toContain('https://public.someplice.test/SKILL.md');

		const publicSkill = await getSkillMd({
			request: new Request(localSkillUrl),
			url: localSkillUrl
		} as Parameters<typeof getSkillMd>[0]);
		expect(publicSkill.headers.get('cache-control')).toBe('public, max-age=300');
		expect(await publicSkill.text()).toContain('https://public.someplice.test');
	} finally {
		vi.unstubAllEnvs();
	}
});

it('builds a tenant-scoped, secret-free user export snapshot', async () => {
	const db = createDb(':memory:');
	setDb(db);
	await runMigrations(db);
	try {
		const alice = await seedTestUser(db, createTestUser('alice-export', 'alice'));
		const bob = await seedTestUser(db, createTestUser('bob-export', 'bob'));

		await db
			.insertInto('user_settings')
			.values({ userId: alice.id, key: 'timezone', value: 'America/Los_Angeles' })
			.execute();
		const token = await createApiToken(db, alice.id, {
			name: 'secret-token',
			scopes: ['export:read']
		});
		const aliceGoal = await db
			.insertInto('goals')
			.values({
				userId: alice.id,
				active: 1,
				orderNumber: 1,
				title: 'Alice Goal',
				color: 'navy'
			})
			.returning('id')
			.executeTakeFirstOrThrow();
		await db
			.insertInto('goals')
			.values({
				userId: bob.id,
				active: 1,
				orderNumber: 1,
				title: 'Bob Secret Goal',
				color: 'teal'
			})
			.execute();
		await db
			.insertInto('goal_logs')
			.values({
				goalId: aliceGoal.id!,
				orderNumber: 1,
				type: 'start',
				date: '2026-10-19T12:00:00.000Z'
			})
			.execute();
		const intention = await db
			.insertInto('intentions')
			.values({
				userId: alice.id,
				goalId: aliceGoal.id!,
				orderNumber: 1,
				status: 'done',
				text: 'Export snapshot test',
				subIntentionQualifier: 'a',
				day: '2026-10-19',
				date: '2026-10-19T12:00:00.000Z'
			})
			.returning('id')
			.executeTakeFirstOrThrow();
		const outcome = await db
			.insertInto('outcomes')
			.values({ userId: alice.id, date: '2026-10-19', reviewed: 1 })
			.returning('id')
			.executeTakeFirstOrThrow();
		await db
			.insertInto('outcome_verdicts')
			.values({
				outcomeId: outcome.id!,
				goalId: aliceGoal.id!,
				verdict: 'enough',
				note: 'Solid day'
			})
			.execute();
		await db
			.insertInto('priorities')
			.values({
				goalId: aliceGoal.id!,
				text: 'Ship backup export',
				createdAt: '2026-10-19T12:00:00.000Z'
			})
			.execute();
		await db
			.insertInto('focus_sessions')
			.values({
				id: '22222222-2222-4222-8222-222222222222',
				userId: alice.id,
				kind: 'pomodoro',
				status: 'completed',
				day: '2026-10-19',
				intentionId: intention.id!,
				intentionText: 'Export snapshot test',
				plannedSeconds: 1500,
				elapsedSeconds: 1500,
				startedAt: 1000,
				endedAt: 2500,
				revision: 2
			})
			.execute();

		const exported = await buildUserExport(db, alice);
		const parsed = UserExportSchema.parse(exported);
		expect(parsed.version).toBe(1);
		expect(parsed.user).toEqual({
			username: 'alice',
			displayName: alice.displayName,
			timeZone: 'America/Los_Angeles',
			dayStartHour: 0
		});
		expect(parsed.timerPreferences).toBeDefined();
		expect(parsed.timerPreferences.workMinutes).toBeGreaterThan(0);
		expect(parsed.goals).toHaveLength(1);
		expect(parsed.goals[0].title).toBe('Alice Goal');
		expect(parsed.goalLogs).toHaveLength(1);
		expect(parsed.intentions).toHaveLength(1);
		expect(parsed.outcomes).toEqual([{ id: outcome.id!, date: '2026-10-19', reviewed: true }]);
		expect(parsed.outcomeVerdicts).toHaveLength(1);
		expect(parsed.priorities).toHaveLength(1);
		expect(parsed.focusSessions).toHaveLength(1);
		expect(parsed.intentionDrafts).toEqual([]);

		const serialized = JSON.stringify(parsed);
		expect(serialized).not.toContain('Bob Secret Goal');
		expect(serialized).not.toContain(token.token);
		expect(serialized).not.toContain('secret-token');
		expect(serialized).not.toContain('alice-export');
	} finally {
		await db.destroy();
	}
});
