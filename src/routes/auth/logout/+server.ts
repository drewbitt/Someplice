import { redirect } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { getAuthMode, getPublicOrigin } from '#lib/server/auth/config.js';
import { buildOidcLogoutUrl } from '#lib/server/auth/oidc.js';
import { clearSessionCookie, invalidateSession } from '#lib/server/auth/session.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, cookies, url }) => {
	const isSecure = getPublicOrigin(url.origin).startsWith('https://');
	if (locals.sessionId) {
		await invalidateSession(getDb(), locals.sessionId);
	}
	clearSessionCookie(cookies, isSecure);

	if (getAuthMode() !== 'oidc') redirect(303, '/today');

	const endSession = await buildOidcLogoutUrl(url.origin);
	if (endSession) redirect(303, endSession.href, { external: true });
	redirect(303, '/login');
};
