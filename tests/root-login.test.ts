import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';

const rawSessionToken = 'test-session-token-for-root-login-checks';
const sessionUserId = 'root-login-test-user';

let origin = '';
let dbDir = '';
let dbPath = '';
let server: ChildProcess | null = null;
let serverLog = '';

function reservePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = createServer();
		srv.once('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const addr = srv.address();
			if (!addr || typeof addr === 'string') {
				srv.close();
				reject(new Error('Could not reserve a TCP port'));
				return;
			}
			const port = addr.port;
			srv.close(() => resolve(port));
		});
	});
}

test.describe('OIDC root and login experience', () => {
	test.setTimeout(90_000);

	test.beforeAll(async () => {
		if (!existsSync('build/index.js')) {
			throw new Error('Expected production build at build/index.js before running OIDC e2e tests');
		}
		const port = await reservePort();
		origin = `http://127.0.0.1:${port}`;
		dbDir = mkdtempSync(join(tmpdir(), 'someplice-root-login-e2e-'));
		dbPath = join(dbDir, 'db.sqlite');

		server = spawn(process.execPath, ['build/index.js'], {
			cwd: process.cwd(),
			env: {
				...process.env,
				DATABASE_PATH: dbPath,
				NODE_ENV: 'production',
				SOMEPLICE_AUTH_MODE: 'oidc',
				SOMEPLICE_PUBLIC_ORIGIN: '',
				SOMEPLICE_OIDC_ISSUER: 'http://127.0.0.1:9',
				SOMEPLICE_OIDC_CLIENT_ID: 'someplice-test',
				SOMEPLICE_OIDC_CLIENT_SECRET: '',
				SOMEPLICE_ALLOW_SIGNUP: 'false',
				SOMEPLICE_TIMEZONE: 'UTC',
				ORIGIN: origin,
				HOST: '127.0.0.1',
				PORT: String(port)
			},
			stdio: ['ignore', 'pipe', 'pipe']
		});
		server.stdout?.on('data', (chunk) => {
			serverLog = (serverLog + chunk.toString()).slice(-8000);
		});
		server.stderr?.on('data', (chunk) => {
			serverLog = (serverLog + chunk.toString()).slice(-8000);
		});

		const deadline = Date.now() + 45_000;
		let ready = false;
		while (Date.now() < deadline) {
			if (server.exitCode !== null) {
				throw new Error(`OIDC test server exited early (${server.exitCode}): ${serverLog}`);
			}
			try {
				const res = await fetch(`${origin}/healthz`);
				if (res.status === 200 || res.status === 204) {
					ready = true;
					break;
				}
			} catch {
				// Server is still binding.
			}
			await new Promise((resolve) => setTimeout(resolve, 250));
		}
		if (!ready) throw new Error(`OIDC test server did not become ready: ${serverLog}`);

		const now = Date.now();
		const db = new DatabaseSync(dbPath);
		try {
			db.prepare(
				`INSERT INTO users (id, username, displayName, role, createdAt)
				 VALUES (?, 'authuser', 'Auth User', 'user', ?)
				 ON CONFLICT(id) DO NOTHING`
			).run(sessionUserId, new Date(now).toISOString());
			const sessionId = createHash('sha256').update(rawSessionToken).digest('hex');
			db.prepare(
				`INSERT INTO sessions (id, userId, expiresAt, createdAt, lastUsedAt)
				 VALUES (?, ?, ?, ?, ?)`
			).run(sessionId, sessionUserId, now + 10 * 60_000, now, now);
		} finally {
			db.close();
		}
	});

	test.afterAll(async () => {
		if (server && server.exitCode === null) {
			server.kill('SIGTERM');
			await Promise.race([
				once(server, 'exit'),
				new Promise((resolve) => setTimeout(resolve, 5_000))
			]);
			if (server.exitCode === null) server.kill('SIGKILL');
		}
		if (dbDir) rmSync(dbDir, { recursive: true, force: true });
	});

	test('anonymous root requests go through login redirects instead of serving prerendered HTML', async ({
		request,
		page
	}) => {
		const rootRes = await request.get(`${origin}/`, { maxRedirects: 0 });
		expect(rootRes.status(), 'GET / must pass through hooks when logged out').toBe(303);
		expect(rootRes.headers()['location']).toBe('/login?next=%2F');

		for (const path of ['/today', '/goals', '/journey']) {
			const res = await request.get(`${origin}${path}`, { maxRedirects: 0 });
			expect(res.status()).toBe(303);
			expect(res.headers()['location']).toBe(`/login?next=${encodeURIComponent(path)}`);
		}

		await page.goto(`${origin}/`);
		expect(new URL(page.url()).pathname).toBe('/login');
		await expect(page.getByRole('heading', { name: 'Sign in to Someplice' })).toBeVisible();
	});

	test('login hides app navigation for logged-out users while keeping brand and theme toggle', async ({
		page
	}) => {
		await page.goto(`${origin}/login`);
		await expect(page.getByRole('heading', { name: 'Sign in to Someplice' })).toBeVisible();
		await expect(page.locator('header a[href="/today"]')).toHaveCount(0);
		await expect(page.locator('header a[href="/goals"]')).toHaveCount(0);
		await expect(page.locator('header a[href="/journey"]')).toHaveCount(0);
		await expect(page.locator('header a[href="/"]')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Toggle theme' })).toBeVisible();
	});

	test('login draws no box borders at desktop or mobile widths, including button hover', async ({
		page
	}) => {
		for (const width of [1280, 390]) {
			await page.setViewportSize({ width, height: 844 });
			await page.goto(`${origin}/login`);
			const sso = page.getByRole('link', { name: 'Continue with SSO' });
			await expect(sso).toBeVisible();
			await sso.hover();

			const measurement = await page.locator('main').evaluate((main) => {
				const elements = [main, ...main.querySelectorAll<HTMLElement>('*')];
				const offenders = elements
					.map((el) => {
						const s = getComputedStyle(el);
						return {
							tag: el.tagName.toLowerCase(),
							text: (el.textContent ?? '').trim().slice(0, 40),
							borders: [
								s.borderTopWidth,
								s.borderRightWidth,
								s.borderBottomWidth,
								s.borderLeftWidth
							]
						};
					})
					.filter((entry) => entry.borders.some((width) => width !== '0px'));
				return {
					offenders,
					overflow: document.documentElement.scrollWidth - window.innerWidth,
					cardBoxes: main.querySelectorAll('.card').length
				};
			});

			expect.soft(measurement.cardBoxes, `card wrappers at ${width}px`).toBe(0);
			expect.soft(measurement.offenders, `drawn borders at ${width}px`).toEqual([]);
			expect.soft(measurement.overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
		}
	});

	test('signed-in root and brand logo navigation land on Today with app navigation intact', async ({
		context,
		page
	}) => {
		await context.addCookies([
			{
				name: 'someplice_session',
				value: rawSessionToken,
				url: origin
			}
		]);
		await page.goto(`${origin}/`);
		expect(new URL(page.url()).pathname).toBe('/today');
		await expect(page.locator('header a[href="/today"]')).toBeVisible();
		await expect(page.locator('header a[href="/goals"]')).toBeVisible();

		await page.goto(`${origin}/goals`);
		await page.locator('header a[href="/"]').click();
		await expect(page).toHaveURL(`${origin}/today`);
	});

	test('public discovery docs return 200 while logged out in OIDC mode and /api/v1/today returns 401 JSON', async ({
		request
	}) => {
		for (const path of ['/api/v1/openapi.json', '/api/v1/docs', '/llms.txt', '/SKILL.md']) {
			const res = await request.get(`${origin}${path}`);
			expect(res.status(), path).toBe(200);
		}
		const apiRes = await request.get(`${origin}/api/v1/today`);
		expect(apiRes.status()).toBe(401);
		expect(apiRes.headers()['content-type']).toContain('application/json');
		expect(apiRes.headers()['www-authenticate']).toBe('Bearer');
	});
});
