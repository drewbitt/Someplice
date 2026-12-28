export type AuthMode = 'none' | 'oidc';

export interface OidcEnvConfig {
	issuer: string;
	clientId: string;
	clientSecret?: string;
	scopes: string;
	allowedGroup?: string;
	adminGroup?: string;
}

const envOpt = (name: string) => process.env[name]?.trim() || undefined;

export function getOidcConfig(): OidcEnvConfig | null {
	const issuer = envOpt('SOMEPLICE_OIDC_ISSUER');
	const clientId = envOpt('SOMEPLICE_OIDC_CLIENT_ID');
	if (!issuer || !clientId) return null;
	return {
		issuer,
		clientId,
		clientSecret: envOpt('SOMEPLICE_OIDC_CLIENT_SECRET'),
		scopes: envOpt('SOMEPLICE_OIDC_SCOPES') ?? 'openid profile email',
		allowedGroup: envOpt('SOMEPLICE_OIDC_ALLOWED_GROUP'),
		adminGroup: envOpt('SOMEPLICE_OIDC_ADMIN_GROUP')
	};
}

export function getAuthMode(): AuthMode {
	const explicit = envOpt('SOMEPLICE_AUTH_MODE')?.toLowerCase();
	if (explicit === 'none' || explicit === 'oidc') return explicit;
	return getOidcConfig() ? 'oidc' : 'none';
}

export function isSignupAllowed(): boolean {
	return envOpt('SOMEPLICE_ALLOW_SIGNUP')?.toLowerCase() === 'true';
}

export function isSignupExplicitlyDisabled(): boolean {
	return envOpt('SOMEPLICE_ALLOW_SIGNUP')?.toLowerCase() === 'false';
}

export function getPublicOrigin(fallbackOrigin: string): string {
	return (envOpt('SOMEPLICE_PUBLIC_ORIGIN') || envOpt('ORIGIN') || fallbackOrigin).replace(
		/\/+$/,
		''
	);
}

const PLACEHOLDER_ORIGIN = 'https://someplice.invalid';
const hasControlChar = (value: string) =>
	value.split('').some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/** Ensures post-auth redirect targets stay on this origin and avoid auth loops. */
export function safeRedirectPath(raw: string | null | undefined, fallback = '/today'): string {
	if (!raw || hasControlChar(raw)) return fallback;
	if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
		return fallback;
	}
	let parsed: URL;
	try {
		parsed = new URL(raw, PLACEHOLDER_ORIGIN);
	} catch {
		return fallback;
	}
	if (parsed.origin !== PLACEHOLDER_ORIGIN) return fallback;
	const pathname = parsed.pathname.replace(/\/__data\.json$/, '') || '/';
	if (pathname === '/login' || pathname.startsWith('/auth/')) return fallback;
	return `${pathname}${parsed.search}${parsed.hash}`;
}
