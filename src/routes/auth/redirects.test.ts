import { beforeEach, describe, expect, test, vi } from 'vite-plus/test';
import { GET as loginGet } from './oidc/login/+server.js';
import { GET as callbackGet } from './oidc/callback/+server.js';
import { POST as logoutPost } from './logout/+server.js';
import { load as loginPageLoad } from '../login/+page.server.js';
import { encodeOidcStateCookie, OidcAuthError, OIDC_STATE_TTL_MS } from '#lib/server/auth/oidc.js';

const mocks = vi.hoisted(() => ({
	authMode: 'oidc',
	loginRedirect: vi.fn(),
	completeCallback: vi.fn(),
	logoutUrl: vi.fn(),
	createSession: vi.fn(),
	setSessionCookie: vi.fn(),
	invalidateSession: vi.fn(),
	clearSessionCookie: vi.fn(),
	authLoggerWarn: vi.fn(),
	authLoggerError: vi.fn()
}));

vi.mock('#lib/server/auth/config.js', async () => {
	const actual = await vi.importActual<typeof import('#lib/server/auth/config.js')>(
		'#lib/server/auth/config.js'
	);
	return {
		...actual,
		getAuthMode: () => mocks.authMode,
		getPublicOrigin: () => 'https://app.example.com'
	};
});

vi.mock('#lib/server/auth/oidc.js', async () => {
	const actual = await vi.importActual<typeof import('#lib/server/auth/oidc.js')>(
		'#lib/server/auth/oidc.js'
	);
	return {
		...actual,
		buildOidcLoginRedirect: mocks.loginRedirect,
		completeOidcCallback: mocks.completeCallback,
		buildOidcLogoutUrl: mocks.logoutUrl
	};
});

vi.mock('#lib/server/auth/session.js', () => ({
	createSession: mocks.createSession,
	setSessionCookie: mocks.setSessionCookie,
	invalidateSession: mocks.invalidateSession,
	clearSessionCookie: mocks.clearSessionCookie
}));

vi.mock('#lib/utils/logger.js', () => ({
	authLogger: {
		warn: mocks.authLoggerWarn,
		error: mocks.authLoggerError
	}
}));

vi.mock('#lib/db/db.js', () => ({ getDb: () => ({}) }));

const validState = (next = '/today') => ({
	codeVerifier: 'v',
	state: 's',
	nonce: 'n',
	next,
	expiresAt: Date.now() + OIDC_STATE_TTL_MS
});

function eventFor(path: string, sessionId: string | null = null, stateCookie?: string) {
	const set = vi.fn();
	const del = vi.fn();
	const cookies = {
		set,
		get: vi.fn((name: string) =>
			name === '__Host-someplice_oidc_state' ? stateCookie : undefined
		),
		delete: del,
		serialize: vi.fn()
	};
	const event = {
		url: new URL(`https://app.example.com${path}`),
		cookies,
		locals: { user: null, sessionId, authMode: mocks.authMode }
	} as unknown as Parameters<typeof loginGet>[0];
	return { event, set, del };
}

beforeEach(() => {
	vi.resetAllMocks();
	mocks.authMode = 'oidc';
	mocks.loginRedirect.mockResolvedValue({
		authorizationUrl: new URL(
			'https://id.example.com/api/oidc/authorization?client_id=someplice&code_challenge_method=S256'
		),
		oidcState: validState('/today')
	});
	mocks.logoutUrl.mockResolvedValue(
		new URL('https://id.example.com/api/oidc/end-session?client_id=someplice')
	);
	mocks.createSession.mockResolvedValue({
		rawToken: 'new-session-token',
		expiresAt: new Date(Date.now() + 3_600_000)
	});
});

describe('OIDC HTTP route redirects and error logging', () => {
	test('login route emits a real SvelteKit redirect and sets signed __Host- state cookie', async () => {
		const { event, set } = eventFor('/auth/oidc/login?next=%2Ftoday');
		await expect(loginGet(event)).rejects.toMatchObject({
			status: 302,
			location:
				'https://id.example.com/api/oidc/authorization?client_id=someplice&code_challenge_method=S256'
		});
		expect(set).toHaveBeenCalledWith(
			'__Host-someplice_oidc_state',
			expect.stringMatching(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
			expect.objectContaining({ httpOnly: true, secure: true, path: '/' })
		);
	});

	test('login route logs sanitized details and redirects when OIDC discovery fails', async () => {
		const err = Object.assign(new Error('discovery failed'), {
			code: 'OAUTH_RESPONSE_BODY_ERROR',
			status: 502,
			access_token: 'secret-token-must-not-appear'
		});
		mocks.loginRedirect.mockRejectedValue(err);
		const { event } = eventFor('/auth/oidc/login?next=%2Ftoday');
		await expect(loginGet(event)).rejects.toMatchObject({
			status: 303,
			location: '/login?error=oidc_unavailable'
		});
		expect(mocks.authLoggerError).toHaveBeenCalledWith('OIDC login redirect failed', {
			name: 'Error',
			message: 'discovery failed',
			code: 'OAUTH_RESPONSE_BODY_ERROR',
			status: 502
		});
		expect(JSON.stringify(mocks.authLoggerError.mock.calls)).not.toContain(
			'secret-token-must-not-appear'
		);
	});

	test.each([
		undefined,
		'{bad',
		'{"state":"only"}',
		encodeOidcStateCookie(validState('/today')).slice(0, -1) + 'X',
		encodeOidcStateCookie({ ...validState('/today'), expiresAt: Date.now() - 1000 })
	])(
		'callback rejects invalid/tampered/expired state cookie %j before token exchange',
		async (stateCookie) => {
			const { event, del } = eventFor('/auth/oidc/callback?code=abc&state=s', null, stateCookie);
			await expect(
				callbackGet(event as unknown as Parameters<typeof callbackGet>[0])
			).rejects.toMatchObject({ status: 303, location: '/login?error=invalid_state' });
			expect(del).toHaveBeenCalledWith(
				'__Host-someplice_oidc_state',
				expect.objectContaining({ httpOnly: true, secure: true, path: '/' })
			);
			expect(mocks.completeCallback).not.toHaveBeenCalled();
		}
	);

	test('callback invalidates a pre-existing session when re-authenticating', async () => {
		const stateCookie = encodeOidcStateCookie(validState('/journey'));
		mocks.completeCallback.mockResolvedValue({
			id: 'u1',
			username: 'alice',
			displayName: 'Alice',
			role: 'admin'
		});
		const { event } = eventFor('/auth/oidc/callback?code=abc&state=s', 'old-session', stateCookie);
		await expect(
			callbackGet(event as unknown as Parameters<typeof callbackGet>[0])
		).rejects.toMatchObject({ status: 303, location: '/journey' });
		expect(mocks.invalidateSession).toHaveBeenCalledWith({}, 'old-session');
		expect(mocks.createSession).toHaveBeenCalledOnce();
		expect(mocks.setSessionCookie).toHaveBeenCalledOnce();
	});

	test('callback route warns on OidcAuthError and redirects with error code', async () => {
		const stateCookie = encodeOidcStateCookie(validState('/journey'));
		mocks.completeCallback.mockRejectedValue(
			new OidcAuthError('group_denied', 'Your account is not in an allowed group.')
		);
		const { event, del } = eventFor('/auth/oidc/callback?code=abc&state=s', null, stateCookie);
		await expect(
			callbackGet(event as unknown as Parameters<typeof callbackGet>[0])
		).rejects.toMatchObject({
			status: 303,
			location: '/login?error=group_denied'
		});
		expect(del).toHaveBeenCalledOnce();
		expect(mocks.authLoggerWarn).toHaveBeenCalledWith('OIDC callback rejected', {
			name: 'OidcAuthError',
			code: 'group_denied',
			message: 'Your account is not in an allowed group.'
		});
	});

	test('callback route logs sanitized error on unexpected failure and redirects to oidc_failed', async () => {
		const stateCookie = encodeOidcStateCookie(validState('/today'));
		const err = Object.assign(new Error('token exchange failed'), {
			error: 'invalid_client',
			status: 401,
			client_secret: 'super-secret'
		});
		mocks.completeCallback.mockRejectedValue(err);
		const { event } = eventFor('/auth/oidc/callback?code=abc&state=s', null, stateCookie);
		await expect(
			callbackGet(event as unknown as Parameters<typeof callbackGet>[0])
		).rejects.toMatchObject({
			status: 303,
			location: '/login?error=oidc_failed'
		});
		expect(mocks.authLoggerError).toHaveBeenCalledWith('OIDC callback failed', {
			name: 'Error',
			message: 'token exchange failed',
			oauthError: 'invalid_client',
			status: 401
		});
		expect(JSON.stringify(mocks.authLoggerError.mock.calls)).not.toContain('super-secret');
	});

	test('logout route emits a real SvelteKit redirect to the external end-session endpoint', async () => {
		const { event } = eventFor('/auth/logout', 'session-1');
		await expect(
			logoutPost(event as unknown as Parameters<typeof logoutPost>[0])
		).rejects.toMatchObject({
			status: 303,
			location: 'https://id.example.com/api/oidc/end-session?client_id=someplice'
		});
		expect(mocks.invalidateSession).toHaveBeenCalledOnce();
	});

	test('logout route stays local in single-user mode even if OIDC env vars remain set', async () => {
		mocks.authMode = 'none';
		const { event } = eventFor('/auth/logout', 'session-1');
		await expect(
			logoutPost(event as unknown as Parameters<typeof logoutPost>[0])
		).rejects.toMatchObject({ status: 303, location: '/today' });
		expect(mocks.logoutUrl).not.toHaveBeenCalled();
		expect(mocks.invalidateSession).toHaveBeenCalledOnce();
	});

	test('logout route still redirects locally when the provider has no end-session endpoint', async () => {
		mocks.logoutUrl.mockResolvedValue(null);
		const { event } = eventFor('/auth/logout');
		await expect(
			logoutPost(event as unknown as Parameters<typeof logoutPost>[0])
		).rejects.toMatchObject({ status: 303, location: '/login' });
	});

	test('authenticated /login load honors safe next parameter and rejects unsafe ones', () => {
		const signedInUser = { id: 'u1', username: 'drew', displayName: 'Drew', role: 'admin' };
		const loadFor = (path: string) =>
			loginPageLoad({
				locals: { user: signedInUser, sessionId: 's1', authMode: 'oidc' },
				url: new URL(`https://app.example.com${path}`)
			} as unknown as Parameters<typeof loginPageLoad>[0]);

		expect(() => loadFor('/login?next=%2Fjourney%3Ftab%3Dweek')).toThrow(
			expect.objectContaining({ status: 303, location: '/journey?tab=week' })
		);
		expect(() => loadFor('/login?next=https%3A%2F%2Fevil.example')).toThrow(
			expect.objectContaining({ status: 303, location: '/today' })
		);
		expect(() => loadFor('/login')).toThrow(
			expect.objectContaining({ status: 303, location: '/today' })
		);
	});
});
