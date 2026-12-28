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
			// Run pending migrations first so the rest of startup sees a current schema.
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

function isPublicPage(pathname: string): boolean {
	return (
		pathname === '/login' ||
		pathname === '/healthz' ||
		pathname === '/llms.txt' ||
		pathname === '/SKILL.md' ||
		pathname.startsWith('/auth/')
	);
}

async function handleRequest(
	event: Parameters<Handle>[0]['event'],
	resolve: Parameters<Handle>[0]['resolve']
): Promise<{ response: Response; noStore?: boolean }> {
	const authMode = getAuthMode();
	event.locals.authMode = authMode;
	event.locals.user = null;
	event.locals.sessionId = null;

	if (building) {
		return { response: await resolve(event) };
	}

	await ensureInitialized();

	const { pathname } = event.url;

	if (pathname === '/healthz') {
		return { response: await resolve(event) };
	}

	if (pathname === '/api/docs') {
		return { response: new Response(null, { status: 302, headers: { location: '/api/v1/docs' } }) };
	}

	// REST API v1 uses Bearer token authentication (no cookies, no CSRF) via oRPC OpenAPIHandler.
	if (pathname.startsWith(apiV1Prefix)) {
		return { response: await handleApiV1Request(event.request, event.url) };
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

	if (pathname === rpcPrefix || pathname.startsWith(`${rpcPrefix}/`)) {
		if (!isCsrfSafe(event.request, event.url.origin)) {
			return {
				noStore: true,
				response: new Response(
					JSON.stringify({ error: 'forbidden', message: 'Cross-site request blocked' }),
					{
						status: 403,
						headers: { 'content-type': 'application/json' }
					}
				)
			};
		}
		const { matched, response } = await rpcHandler.handle(event.request, {
			prefix: rpcPrefix,
			context: createContext(event)
		});
		if (matched) {
			return { response, noStore: true };
		}
		return {
			noStore: true,
			response: new Response(
				JSON.stringify({ error: 'not_found', message: 'Procedure not found' }),
				{
					status: 404,
					headers: { 'content-type': 'application/json' }
				}
			)
		};
	}

	if (!event.locals.user && !isPublicPage(pathname)) {
		const targetPath = pathname.replace(/\/__data\.json$/, '') || '/';
		const next = `${targetPath}${event.url.search}`;
		return {
			response: new Response(null, {
				status: 303,
				headers: { location: `/login?next=${encodeURIComponent(next)}` }
			})
		};
	}

	return { response: await resolve(event) };
}

export const handle: Handle = async ({ event, resolve }) => {
	const { response, noStore } = await handleRequest(event, resolve);
	return applySecurityHeaders(response, noStore);
};
