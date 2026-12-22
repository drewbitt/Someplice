import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser, SessionIdHash } from '#lib/types/auth.js';

export interface Context {
	user: AuthUser | null;
	sessionId: SessionIdHash | null;
}

export async function createContext(event: RequestEvent): Promise<Context> {
	return {
		user: event.locals?.user ?? null,
		sessionId: event.locals?.sessionId ?? null
	};
}
