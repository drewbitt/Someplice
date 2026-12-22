import type { AuthMode } from '#lib/server/auth/config.js';
import type { AuthenticatedToken } from '#lib/server/auth/api-token.js';
import type { AuthUser, SessionIdHash } from '#lib/types/auth.js';

declare global {
	namespace App {
		interface Locals {
			user: AuthUser | null;
			sessionId: SessionIdHash | null;
			authMode: AuthMode;
			apiAuth: AuthenticatedToken | null;
		}
	}
}

export {};
