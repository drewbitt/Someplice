export type AuthMode = 'none' | 'oidc';

export interface OidcEnvConfig {
	issuer: string;
	clientId: string;
	clientSecret?: string;
	scopes: string;
	allowedGroup?: string;
	adminGroup?: string;
}

export function getOidcConfig(): OidcEnvConfig | null {
	const issuer = process.env.SOMEPLICE_OIDC_ISSUER?.trim();
	const clientId = process.env.SOMEPLICE_OIDC_CLIENT_ID?.trim();
	if (!issuer || !clientId) {
		return null;
	}
	return {
		issuer,
		clientId,
		clientSecret: process.env.SOMEPLICE_OIDC_CLIENT_SECRET?.trim() || undefined,
		scopes: process.env.SOMEPLICE_OIDC_SCOPES?.trim() || 'openid profile email',
		allowedGroup: process.env.SOMEPLICE_OIDC_ALLOWED_GROUP?.trim() || undefined,
		adminGroup: process.env.SOMEPLICE_OIDC_ADMIN_GROUP?.trim() || undefined
	};
}

export function getAuthMode(): AuthMode {
	const explicit = process.env.SOMEPLICE_AUTH_MODE?.trim().toLowerCase();
	if (explicit === 'none') return 'none';
	if (explicit === 'oidc') return 'oidc';
	return getOidcConfig() ? 'oidc' : 'none';
}

export function isSignupAllowed(): boolean {
	return process.env.SOMEPLICE_ALLOW_SIGNUP?.trim().toLowerCase() === 'true';
}

export function getPublicOrigin(fallbackOrigin: string): string {
	const configured = process.env.SOMEPLICE_PUBLIC_ORIGIN?.trim() || process.env.ORIGIN?.trim();
	if (configured) {
		return configured.replace(/\/+$/, '');
	}
	return fallbackOrigin.replace(/\/+$/, '');
}

/** Ensures post-auth redirect targets stay on this origin (blocks //evil.com and /\evil.com). */
export function safeRedirectPath(raw: string | null | undefined, fallback = '/today'): string {
	if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
		return fallback;
	}
	return raw;
}
