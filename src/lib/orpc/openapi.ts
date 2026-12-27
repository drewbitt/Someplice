import { ORPCError } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { CORSPlugin } from '@orpc/server/plugins';
import { OpenAPIHandler } from '@orpc/openapi/fetch';
import { OpenAPIReferencePlugin } from '@orpc/openapi/plugins';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { getDb } from '#lib/db/db.js';
import { authenticateBearerToken } from '#lib/server/auth/api-token.js';
import { getPublicOrigin } from '#lib/server/auth/config.js';
import { createV1Client, router, v1Router } from './router.js';
import { formatTodayPlainText } from './routes/v1.js';
import { customJsonSerializers } from './serializers.js';

const NO_STORE_HEADERS = { 'cache-control': 'no-store' } as const;
const PUBLIC_V1_PATHS = new Set(['/api/v1/openapi.json', '/api/v1/docs', '/api/v1/docs/']);

function allowedCorsOrigin(requestOrigin: string): string | undefined {
	const raw = process.env.SOMEPLICE_API_CORS_ORIGIN?.trim();
	if (!raw) return undefined;
	const allowed = raw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
	if (allowed.includes('*')) return '*';
	return allowed.includes(requestOrigin) ? requestOrigin : undefined;
}

function corsHeaders(request: Request): Record<string, string> {
	const origin = request.headers.get('origin');
	if (!origin) return {};
	const allowed = allowedCorsOrigin(origin);
	if (!allowed) return {};
	return allowed === '*'
		? { 'access-control-allow-origin': '*' }
		: { 'access-control-allow-origin': allowed, vary: 'Origin' };
}

function jsonError(
	code: string,
	status: number,
	message: string,
	extraHeaders?: Record<string, string>
): Response {
	return new Response(JSON.stringify({ defined: false, code, status, message }), {
		status,
		headers: {
			...NO_STORE_HEADERS,
			'content-type': 'application/json',
			...extraHeaders
		}
	});
}

export const rpcHandler = new RPCHandler(router, { customJsonSerializers });

export const openApiHandler = new OpenAPIHandler(v1Router, {
	plugins: [
		new CORSPlugin({
			origin: (origin) => allowedCorsOrigin(origin),
			allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
			allowHeaders: ['Authorization', 'Content-Type']
		}),
		new OpenAPIReferencePlugin({
			docsPath: '/docs',
			specPath: '/openapi.json',
			docsTitle: 'Someplice API Reference',
			schemaConverters: [new ZodToJsonSchemaConverter()],
			specGenerateOptions: ({ request }) => {
				const origin = getPublicOrigin(new URL(request.url).origin).replace(/\/+$/, '');
				return {
					info: {
						title: 'Someplice API',
						version: '1.0.0',
						description:
							'Self-hosted goals, daily intentions, focus timer, outcomes, and journey REST API. Authenticate with a per-user scoped Bearer token created in /settings.'
					},
					servers: [{ url: `${origin}/api/v1` }],
					security: [{ bearerAuth: [] }],
					components: {
						securitySchemes: {
							bearerAuth: {
								type: 'http',
								scheme: 'bearer',
								bearerFormat: 'spl_<token>'
							}
						}
					}
				};
			}
		})
	]
});

/** Handles any `/api/v1/*` HTTP request (OpenAPI spec/docs, CORS preflight, plain-text `/today`, or oRPC OpenAPIHandler). */
export async function handleApiV1Request(request: Request, url: URL): Promise<Response> {
	const isPublicDoc = request.method === 'GET' && PUBLIC_V1_PATHS.has(url.pathname);
	const isCorsPreflight =
		request.method === 'OPTIONS' && Boolean(process.env.SOMEPLICE_API_CORS_ORIGIN?.trim());
	const bypassAuth = isPublicDoc || isCorsPreflight;

	const apiAuth = bypassAuth
		? null
		: await authenticateBearerToken(getDb(), request.headers.get('authorization'));

	if (!bypassAuth && !apiAuth) {
		return jsonError('UNAUTHORIZED', 401, 'Missing or invalid Bearer token.', {
			'www-authenticate': 'Bearer',
			...corsHeaders(request)
		});
	}

	const context = {
		user: apiAuth?.user ?? null,
		sessionId: null,
		scopes: apiAuth?.scopes ?? null
	};

	// Support plain-text negotiation on GET /api/v1/today for CLI/status-bar tools.
	if (url.pathname === '/api/v1/today' && request.method === 'GET') {
		const format = url.searchParams.get('format');
		const accept = request.headers.get('accept') ?? '';
		const wantsText =
			format === 'text' ||
			(format !== 'json' && accept.includes('text/plain') && !accept.includes('application/json'));
		if (wantsText) {
			try {
				const snapshot = await createV1Client(context).today();
				return new Response(formatTodayPlainText(snapshot), {
					status: 200,
					headers: {
						...NO_STORE_HEADERS,
						'content-type': 'text/plain; charset=utf-8',
						...corsHeaders(request)
					}
				});
			} catch (err) {
				const status = err instanceof ORPCError ? err.status : 500;
				const code = err instanceof ORPCError ? err.code : 'INTERNAL_SERVER_ERROR';
				const message =
					err instanceof ORPCError && status < 500 ? err.message : 'Internal server error';
				return jsonError(code, status, message, corsHeaders(request));
			}
		}
	}

	const { matched, response } = await openApiHandler.handle(request, {
		prefix: '/api/v1',
		context
	});

	if (!matched) {
		return jsonError('NOT_FOUND', 404, 'Endpoint not found.', corsHeaders(request));
	}

	const headers = new Headers(response.headers);
	const hasConfiguredOrigin = Boolean(
		process.env.ORIGIN?.trim() || process.env.SOMEPLICE_PUBLIC_ORIGIN?.trim()
	);
	headers.set(
		'cache-control',
		isPublicDoc
			? hasConfiguredOrigin
				? 'public, max-age=300'
				: 'private, max-age=300'
			: 'no-store'
	);
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
}
