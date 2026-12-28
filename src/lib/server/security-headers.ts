const SECURITY_HEADERS = [
	['x-content-type-options', 'nosniff'],
	['x-frame-options', 'DENY'],
	['referrer-policy', 'strict-origin-when-cross-origin'],
	['permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()']
] as const;

function writeHeaders(headers: Headers, noStore: boolean): void {
	for (const [name, value] of SECURITY_HEADERS) {
		if (!headers.has(name)) headers.set(name, value);
	}
	if (noStore) headers.set('cache-control', 'no-store');
}

export function applySecurityHeaders(response: Response, noStore = false): Response {
	try {
		writeHeaders(response.headers, noStore);
		return response;
	} catch {
		const headers = new Headers(response.headers);
		writeHeaders(headers, noStore);
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers
		});
	}
}
