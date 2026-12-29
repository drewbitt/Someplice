import { redirect } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { getAuthMode, getPublicOrigin, safeRedirectPath } from '#lib/server/auth/config.js';
import {
	completeOidcCallback,
	decodeOidcStateCookie,
	describeOidcError,
	OidcAuthError,
	oidcStateCookieName
} from '#lib/server/auth/oidc.js';
import { createSession, invalidateSession, setSessionCookie } from '#lib/server/auth/session.js';
import { authLogger } from '#lib/utils/logger.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, cookies, locals }) => {
	if (getAuthMode() !== 'oidc') {
		redirect(303, '/today');
	}
	const isSecure = getPublicOrigin(url.origin).startsWith('https://');
	const cookieName = oidcStateCookieName(isSecure);
	const rawCookie = cookies.get(cookieName);
	cookies.delete(cookieName, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure
	});

	const expected = decodeOidcStateCookie(rawCookie);
	if (!expected) {
		redirect(303, '/login?error=invalid_state');
	}

	const callbackUrl = new URL(`${url.pathname}${url.search}`, getPublicOrigin(url.origin));

	let user;
	try {
		user = await completeOidcCallback(getDb(), callbackUrl, expected);
	} catch (error) {
		if (error instanceof OidcAuthError) {
			authLogger.warn('OIDC callback rejected', describeOidcError(error));
			redirect(303, `/login?error=${encodeURIComponent(error.code)}`);
		}
		authLogger.error('OIDC callback failed', describeOidcError(error));
		redirect(303, '/login?error=oidc_failed');
	}

	if (locals.sessionId) {
		await invalidateSession(getDb(), locals.sessionId);
	}
	const session = await createSession(getDb(), user.id);
	setSessionCookie(cookies, session.rawToken, session.expiresAt, isSecure);

	redirect(303, safeRedirectPath(expected.next));
};
