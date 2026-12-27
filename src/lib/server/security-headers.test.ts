import { describe, expect, it } from 'vite-plus/test';
import { applySecurityHeaders } from './security-headers.js';

describe('applySecurityHeaders', () => {
	it('adds default security headers without overwriting existing ones', () => {
		const res = new Response('ok', {
			headers: { 'x-frame-options': 'SAMEORIGIN', 'cache-control': 'public, max-age=300' }
		});
		const out = applySecurityHeaders(res);

		expect(out).toBe(res);
		expect(out.headers.get('x-content-type-options')).toBe('nosniff');
		expect(out.headers.get('x-frame-options')).toBe('SAMEORIGIN');
		expect(out.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
		expect(out.headers.get('permissions-policy')).toBe(
			'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
		);
		expect(out.headers.get('cache-control')).toBe('public, max-age=300');
	});

	it('forces cache-control: no-store when requested', () => {
		const res = new Response('{}', {
			headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' }
		});
		const out = applySecurityHeaders(res, true);

		expect(out.headers.get('cache-control')).toBe('no-store');
		expect(out.headers.get('x-content-type-options')).toBe('nosniff');
	});

	it('handles immutable responses (such as Response.redirect) without throwing', () => {
		const redirect = Response.redirect('https://example.com/login', 303);
		const out = applySecurityHeaders(redirect, true);

		expect(out.status).toBe(303);
		expect(out.headers.get('location')).toBe('https://example.com/login');
		expect(out.headers.get('x-frame-options')).toBe('DENY');
		expect(out.headers.get('cache-control')).toBe('no-store');
	});
});
