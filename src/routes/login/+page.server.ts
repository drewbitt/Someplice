import { redirect } from '@sveltejs/kit';
import { getAuthMode, getOidcConfig, safeRedirectPath } from '#lib/server/auth/config.js';
import type { PageServerLoad } from './$types';

const ERROR_MESSAGES: Record<string, string> = {
	signup_disabled: 'New account signups are disabled on this instance.',
	group_denied: 'Your account does not belong to an allowed group for this instance.',
	invalid_state: 'Your sign-in session expired. Please try again.',
	oidc_unavailable: 'The OpenID Connect provider is currently unavailable.',
	oidc_failed: 'Sign-in could not be completed. Please try again.'
};

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.user) {
		redirect(303, '/today');
	}
	const errorCode = url.searchParams.get('error');
	const next = safeRedirectPath(url.searchParams.get('next'));
	return {
		authMode: getAuthMode(),
		oidcEnabled: getOidcConfig() !== null,
		next,
		errorMessage: errorCode ? (ERROR_MESSAGES[errorCode] ?? ERROR_MESSAGES.oidc_failed) : null
	};
};
