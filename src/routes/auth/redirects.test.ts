import { beforeEach, describe, expect, test, vi } from 'vite-plus/test';
import { GET as loginGet } from './oidc/login/+server.js';
import { POST as logoutPost } from './logout/+server.js';

const mocks = vi.hoisted(() => ({
	authMode: 'oidc',
	loginRedirect: vi.fn(),
	logoutUrl: vi.fn(),
	invalidateSession: vi.fn(),
	clearSessionCookie: vi.fn()
}));

vi.mock('#lib/server/auth/config.js', () => ({
	getAuthMode: () => mocks.authMode,
	getPublicOrigin: () => 'https://someplice.drewbitt.com',
	safeRedirectPath: (next?: string | null) => next || '/today'
}));

vi.mock('#lib/server/auth/oidc.js', () => ({
	buildOidcLoginRedirect: mocks.loginRedirect,
	buildOidcLogoutUrl: mocks.logoutUrl,
	OIDC_STATE_COOKIE: 'someplice_oidc_state'
}));

vi.mock('#lib/server/auth/session.js', () => ({
	invalidateSession: mocks.invalidateSession,
	clearSessionCookie: mocks.clearSessionCookie
}));

vi.mock('#lib/db/db.js', () => ({ getDb: () => ({}) }));

function eventFor(path: string, sessionId: string | null = null) {
	const set = vi.fn();
	const cookies = {
		set,
		get: vi.fn(),
		delete: vi.fn(),
		serialize: vi.fn()
	};
	const event = {
		url: new URL(`https://someplice.drewbitt.com${path}`),
		cookies,
		locals: { user: null, sessionId, authMode: 'oidc' }
	} as unknown as Parameters<typeof loginGet>[0];
	return { event, set };
}

beforeEach(() => {
	vi.resetAllMocks();
	mocks.authMode = 'oidc';
	mocks.loginRedirect.mockResolvedValue({
		authorizationUrl: new URL(
			'https://auth.drewbitt.com/api/oidc/authorization?client_id=someplice&code_challenge_method=S256'
		),
		oidcState: { codeVerifier: 'verifier', state: 'state', nonce: 'nonce', next: '/today' }
	});
	mocks.logoutUrl.mockResolvedValue(
		new URL('https://auth.drewbitt.com/api/oidc/end-session?client_id=someplice')
	);
});

describe('OIDC HTTP route redirects', () => {
	test('login route emits a real SvelteKit redirect to the external authorization endpoint', async () => {
		const { event, set } = eventFor('/auth/oidc/login?next=%2Ftoday');
		await expect(loginGet(event)).rejects.toMatchObject({
			status: 302,
			location:
				'https://auth.drewbitt.com/api/oidc/authorization?client_id=someplice&code_challenge_method=S256'
		});
		expect(set).toHaveBeenCalledWith(
			'someplice_oidc_state',
			expect.stringContaining('codeVerifier'),
			expect.objectContaining({ httpOnly: true, secure: true, path: '/auth/oidc' })
		);
	});

	test('logout route emits a real SvelteKit redirect to the external end-session endpoint', async () => {
		const { event } = eventFor('/auth/logout', 'session-1');
		await expect(
			logoutPost(event as unknown as Parameters<typeof logoutPost>[0])
		).rejects.toMatchObject({
			status: 303,
			location: 'https://auth.drewbitt.com/api/oidc/end-session?client_id=someplice'
		});
		expect(mocks.invalidateSession).toHaveBeenCalledOnce();
	});

	test('logout route still redirects locally when the provider has no end-session endpoint', async () => {
		mocks.logoutUrl.mockResolvedValue(null);
		const { event } = eventFor('/auth/logout');
		await expect(
			logoutPost(event as unknown as Parameters<typeof logoutPost>[0])
		).rejects.toMatchObject({ status: 303, location: '/login' });
	});
});
