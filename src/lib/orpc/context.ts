import type { RequestEvent } from '@sveltejs/kit';
import type { ApiScope } from '#lib/server/auth/api-token.js';
import type { AuthUser, SessionIdHash } from '#lib/types/auth.js';

export interface Context {
	user: AuthUser | null;
	sessionId: SessionIdHash | null;
	/** When set (Bearer API token), restricts procedure access to listed scopes. Null/undefined means full session access. */
	scopes?: readonly ApiScope[] | null;
}

export function createContext(event: RequestEvent): Context {
	return {
		user: event.locals?.user ?? null,
		sessionId: event.locals?.sessionId ?? null,
		scopes: event.locals?.apiAuth ? event.locals.apiAuth.scopes : null
	};
}
