import type { Handle } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { createContext } from '#lib/orpc/context.js';
import { handleApiV1Request, rpcHandler } from '#lib/orpc/openapi.js';
import { createCronJobs, runMaintenance } from '#lib/db/cron.js';
import { getDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { getAuthMode, getPublicOrigin } from '#lib/server/auth/config.js';
import {
	clearSessionCookie,
	ensureDefaultUser,
	readSessionCookie,
	setSessionCookie,
	validateSession
} from '#lib/server/auth/session.js';
import { isCsrfSafe } from '#lib/server/auth/csrf.js';
import { applySecurityHeaders } from '#lib/server/security-headers.js';

const rpcPrefix = '/api/rpc';
const apiV1Prefix = '/api/v1/';

// Database and cron work must not run at module import: this file is imported during
// `vite build`, where the database does not exist yet. Initialize on the first request.
// The promise is memoized so concurrent first requests share a single initialization.
let initPromise: Promise<void> | null = null;
function ensureInitialized(): Promise<void> {
	if (building) {
		return Promise.resolve();
	}
	if (!initPromise) {
		initPromise = (async () => {
			await runMigrations(getDb());
			await runMaintenance();
			createCronJobs();
		})().catch((error) => {
			// allow the next request to retry rather than pinning a failed init
			initPromise = null;
			throw error;
		});
	}
	return initPromise;
}

const PUBLIC_PAGES = new Set(['/login', '/llms.txt', '/SKILL.md']);
const isPublicPage = (pathname: string) =>
	PUBLIC_PAGES.has(pathname) || pathname.startsWith('/auth/');
const isRpcPath = (pathname: string) =>
	pathname === rpcPrefix || pathname.startsWith(`${rpcPrefix}/`);

const handleRequest: Handle = async ({ event, resolve }) => {
	const authMode = getAuthMode();
	event.locals.authMode = authMode;
	event.locals.user = null;
	event.locals.sessionId = null;

	if (building) return resolve(event);

	await ensureInitialized();

	const { pathname } = event.url;

	if (pathname === '/healthz') return resolve(event);

	if (pathname === '/api/docs') {
		return new Response(null, { status: 302, headers: { location: '/api/v1/docs' } });
	}

	// REST API v1 uses Bearer token authentication (no cookies, no CSRF) via oRPC OpenAPIHandler.
	if (pathname.startsWith(apiV1Prefix)) {
		return handleApiV1Request(event.request, event.url);
	}

	if (!isCsrfSafe(event.request, event.url.origin)) {
		return Response.json(
			{ error: 'forbidden', message: 'Cross-site request blocked' },
			{ status: 403 }
		);
	}

	const isSecure = getPublicOrigin(event.url.origin).startsWith('https://');
	if (authMode === 'none') {
		event.locals.user = await ensureDefaultUser(getDb());
	} else {
		const rawToken = readSessionCookie(event.cookies, isSecure);
		if (rawToken) {
			const validated = await validateSession(getDb(), rawToken);
			if (validated) {
				event.locals.user = validated.user;
				event.locals.sessionId = validated.sessionId;
				if (validated.refreshed) {
					setSessionCookie(event.cookies, rawToken, validated.expiresAt, isSecure);
				}
			} else {
				clearSessionCookie(event.cookies, isSecure);
			}
		}
	}

	if (isRpcPath(pathname)) {
		const { matched, response } = await rpcHandler.handle(event.request, {
			prefix: rpcPrefix,
			context: createContext(event)
		});
		return matched
			? response
			: Response.json({ error: 'not_found', message: 'Procedure not found' }, { status: 404 });
	}

	if (!event.locals.user && !isPublicPage(pathname)) {
		const targetPath = pathname.replace(/\/__data\.json$/, '') || '/';
		const next = `${targetPath}${event.url.search}`;
		return new Response(null, {
			status: 303,
			headers: { location: `/login?next=${encodeURIComponent(next)}` }
		});
	}

	return resolve(event);
};

const PUBLIC_DOC_PATHS = new Set([
	'/llms.txt',
	'/SKILL.md',
	'/api/v1/docs',
	'/api/v1/docs/',
	'/api/v1/openapi.json'
]);

export const handle: Handle = async (input) => {
	const response = await handleRequest(input);
	const { pathname } = input.event.url;
	const isPublicDoc = PUBLIC_DOC_PATHS.has(pathname);
	const noStore =
		!isPublicDoc &&
		(response.status === 403 ||
			isRpcPath(pathname) ||
			pathname === '/login' ||
			pathname.startsWith('/auth/') ||
			input.event.locals.user !== null);
	return applySecurityHeaders(response, noStore);
};
