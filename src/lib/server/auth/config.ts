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

export function isSignupExplicitlyDisabled(): boolean {
	return process.env.SOMEPLICE_ALLOW_SIGNUP?.trim().toLowerCase() === 'false';
}

export function getPublicOrigin(fallbackOrigin: string): string {
	const configured = process.env.SOMEPLICE_PUBLIC_ORIGIN?.trim() || process.env.ORIGIN?.trim();
	if (configured) {
		return configured.replace(/\/+$/, '');
	}
	return fallbackOrigin.replace(/\/+$/, '');
}

const PLACEHOLDER_ORIGIN = 'https://someplice.invalid';

function hasControlChar(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return true;
	}
	return false;
}

/** Ensures post-auth redirect targets stay on this origin and avoid auth loops. */
export function safeRedirectPath(raw: string | null | undefined, fallback = '/today'): string {
	if (!raw || hasControlChar(raw)) {
		return fallback;
	}
	if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
		return fallback;
	}
	let parsed: URL;
	try {
		parsed = new URL(raw, PLACEHOLDER_ORIGIN);
	} catch {
		return fallback;
	}
	if (parsed.origin !== PLACEHOLDER_ORIGIN) {
		return fallback;
	}
	const pathname = parsed.pathname.replace(/\/__data\.json$/, '') || '/';
	if (pathname === '/login' || pathname.startsWith('/auth/')) {
		return fallback;
	}
	return `${pathname}${parsed.search}${parsed.hash}`;
}
