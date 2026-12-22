import { getPublicOrigin } from './config.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * 2026 OWASP Fetch Metadata CSRF guard:
 * - Safe methods pass.
 * - `Sec-Fetch-Site` is primary: only `same-origin` and `none` are accepted.
 * - Falls back to strict `Origin` comparison when `Sec-Fetch-Site` is absent.
 */
export function isCsrfSafe(request: Request, urlOrigin: string): boolean {
	if (SAFE_METHODS.has(request.method.toUpperCase())) {
		return true;
	}

	const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
	if (fetchSite) {
		return fetchSite === 'same-origin' || fetchSite === 'none';
	}

	const origin = request.headers.get('origin')?.trim();
	if (!origin) {
		return false;
	}
	const normalizedOrigin = origin.replace(/\/+$/, '');
	const allowed = new Set([urlOrigin.replace(/\/+$/, ''), getPublicOrigin(urlOrigin)]);
	// @sveltejs/adapter-node v6 defaults event.url.origin to https://<host> when ORIGIN
	// and PROTOCOL_HEADER are unset, even on plain-HTTP local/LAN deployments.
	if (!process.env.ORIGIN?.trim() && !process.env.SOMEPLICE_PUBLIC_ORIGIN?.trim()) {
		try {
			const parsed = new URL(urlOrigin);
			allowed.add(`http://${parsed.host}`);
		} catch {
			// ignore invalid urlOrigin
		}
	}
	return allowed.has(normalizedOrigin);
}
