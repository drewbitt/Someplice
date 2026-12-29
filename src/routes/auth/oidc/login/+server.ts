import { redirect } from '@sveltejs/kit';
import { getAuthMode, getPublicOrigin, safeRedirectPath } from '#lib/server/auth/config.js';
import {
	buildOidcLoginRedirect,
	describeOidcError,
	encodeOidcStateCookie,
	oidcStateCookieName
} from '#lib/server/auth/oidc.js';
import { authLogger } from '#lib/utils/logger.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, cookies }) => {
	if (getAuthMode() !== 'oidc') {
		redirect(303, '/today');
	}
	const next = safeRedirectPath(url.searchParams.get('next'));
	const isSecure = getPublicOrigin(url.origin).startsWith('https://');

	let authorizationUrl: URL;
	let oidcState;
	try {
		({ authorizationUrl, oidcState } = await buildOidcLoginRedirect(url.origin, next));
	} catch (error) {
		authLogger.error('OIDC login redirect failed', describeOidcError(error));
		redirect(303, '/login?error=oidc_unavailable');
	}

	cookies.set(oidcStateCookieName(isSecure), encodeOidcStateCookie(oidcState), {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure,
		maxAge: 600
	});

	redirect(302, authorizationUrl.href, { external: true });
};
