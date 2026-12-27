import { redirect } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { getAuthMode, getPublicOrigin, safeRedirectPath } from '#lib/server/auth/config.js';
import {
	completeOidcCallback,
	describeOidcError,
	OIDC_STATE_COOKIE,
	OidcAuthError,
	OidcLoginStateSchema,
	type OidcLoginState
} from '#lib/server/auth/oidc.js';
import { createSession, setSessionCookie } from '#lib/server/auth/session.js';
import { authLogger } from '#lib/utils/logger.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, cookies }) => {
	if (getAuthMode() !== 'oidc') {
		redirect(303, '/today');
	}
	const isSecure = getPublicOrigin(url.origin).startsWith('https://');
	const rawCookie = cookies.get(OIDC_STATE_COOKIE);
	cookies.delete(OIDC_STATE_COOKIE, {
		path: '/auth/oidc',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure
	});

	if (!rawCookie) {
		redirect(303, '/login?error=invalid_state');
	}

	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(rawCookie);
	} catch {
		redirect(303, '/login?error=invalid_state');
	}
	const stateResult = OidcLoginStateSchema.safeParse(parsedJson);
	if (!stateResult.success) {
		redirect(303, '/login?error=invalid_state');
	}
	const expected: OidcLoginState = stateResult.data;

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

	const session = await createSession(getDb(), user.id);
	setSessionCookie(cookies, session.rawToken, session.expiresAt, isSecure);

	redirect(303, safeRedirectPath(expected.next));
};
