import type { Handle } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { createContext } from '#lib/trpc/context.js';
import { router } from '#lib/trpc/router.js';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { checkMissingOutcomes, createCronJobs } from '#lib/db/cron.js';
import { getDb } from '#lib/db/db.js';
import { runMigrations } from '#lib/db/migrate-to-latest.js';
import { trpcLogger } from '#lib/utils/logger.js';
import { getAuthMode, getPublicOrigin } from '#lib/server/auth/config.js';
import {
	clearSessionCookie,
	ensureDefaultUser,
	readSessionCookie,
	setSessionCookie,
	validateSession
} from '#lib/server/auth/session.js';
import { authenticateBearerToken } from '#lib/server/auth/api-token.js';
import { isCsrfSafe } from '#lib/server/auth/csrf.js';

const trpcEndpoint = '/api/trpc';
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
			await checkMissingOutcomes();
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
		pathname === '/api/docs' ||
		pathname === '/healthz' ||
		pathname.startsWith('/auth/')
	);
}

export const handle: Handle = async ({ event, resolve }) => {
	const authMode = getAuthMode();
	event.locals.authMode = authMode;
	event.locals.user = null;
	event.locals.sessionId = null;
	event.locals.apiAuth = null;

	if (building) {
		return resolve(event);
	}

	await ensureInitialized();

	const { pathname } = event.url;

	if (pathname === '/healthz') {
		return resolve(event);
	}

	// REST API v1 uses Bearer token authentication (no cookies, no CSRF).
	if (pathname.startsWith(apiV1Prefix)) {
		if (pathname !== '/api/v1/openapi.json') {
			const apiAuth = await authenticateBearerToken(
				getDb(),
				event.request.headers.get('authorization')
			);
			event.locals.apiAuth = apiAuth;
			event.locals.user = apiAuth?.user ?? null;
		}
		return resolve(event);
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

	if (pathname === trpcEndpoint || pathname.startsWith(`${trpcEndpoint}/`)) {
		if (!isCsrfSafe(event.request, event.url.origin)) {
			return new Response(
				JSON.stringify({ error: 'forbidden', message: 'Cross-site request blocked' }),
				{
					status: 403,
					headers: { 'content-type': 'application/json' }
				}
			);
		}
		return fetchRequestHandler({
			endpoint: trpcEndpoint,
			req: event.request,
			router,
			createContext: () => createContext(event),
			onError({ type, path, error }) {
				const payload = {
					'Encountered error while trying to process request in trpcHandle': { type, path, error }
				};
				if (error.code !== 'INTERNAL_SERVER_ERROR') {
					trpcLogger.warn(payload);
				} else {
					trpcLogger.error(payload);
				}
			}
		});
	}

	if (!event.locals.user && !isPublicPage(pathname)) {
		const next = `${pathname}${event.url.search}`;
		return new Response(null, {
			status: 303,
			headers: { location: `/login?next=${encodeURIComponent(next)}` }
		});
	}

	return resolve(event);
};
