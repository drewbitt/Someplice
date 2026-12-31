import type { AuthMode } from '#lib/server/auth/config.js';
import type { AuthUser, SessionIdHash } from '#lib/types/auth.js';

declare global {
	namespace App {
		interface Error {
			message: string;
			errorId?: string;
		}
		interface Locals {
			user: AuthUser | null;
			sessionId: SessionIdHash | null;
			authMode: AuthMode;
			daySettings?: Promise<{
				timeZone: string;
				dayStartHour: number;
				needsBrowserTimeZone: boolean;
			}>;
		}
	}
}

export {};
