const SECURITY_HEADERS = [
	['x-content-type-options', 'nosniff'],
	['x-frame-options', 'DENY'],
	['referrer-policy', 'strict-origin-when-cross-origin'],
	['permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()']
] as const;

export function applySecurityHeaders(response: Response, noStore = false): Response {
	try {
		for (const [name, value] of SECURITY_HEADERS) {
			if (!response.headers.has(name)) response.headers.set(name, value);
		}
		if (noStore) {
			response.headers.set('cache-control', 'no-store');
		}
		return response;
	} catch {
		const headers = new Headers(response.headers);
		for (const [name, value] of SECURITY_HEADERS) {
			if (!headers.has(name)) headers.set(name, value);
		}
		if (noStore) {
			headers.set('cache-control', 'no-store');
		}
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers
		});
	}
}
