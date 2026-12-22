import { ORPCError } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { OpenAPIGenerator } from '@orpc/openapi';
import { OpenAPIHandler } from '@orpc/openapi/fetch';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { getDb } from '#lib/db/db.js';
import { authenticateBearerToken } from '#lib/server/auth/api-token.js';
import { getPublicOrigin } from '#lib/server/auth/config.js';
import { createV1Client, router, v1Router } from './router.js';
import { formatTodayPlainText } from './routes/v1.js';

export const API_HEADERS = { 'cache-control': 'no-store' } as const;

export const rpcHandler = new RPCHandler(router);

export const openApiHandler = new OpenAPIHandler(v1Router);

const openApiGenerator = new OpenAPIGenerator({
	schemaConverters: [new ZodToJsonSchemaConverter()]
});

export async function generateOpenApiSpec(serverUrl: string) {
	return await openApiGenerator.generate(v1Router, {
		info: {
			title: 'Someplice API',
			version: '1.0.0',
			description:
				'Self-hosted goals, daily intentions, and focus timer REST API. Authenticate with a per-user scoped Bearer token created in /settings.'
		},
		servers: [{ url: `${serverUrl.replace(/\/+$/, '')}/api/v1` }],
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
	});
}

/** Handles any `/api/v1/*` HTTP request (OpenAPI JSON spec, plain-text `/today`, or oRPC OpenAPIHandler). */
export async function handleApiV1Request(request: Request, url: URL): Promise<Response> {
	if (url.pathname === '/api/v1/openapi.json' && request.method === 'GET') {
		const spec = await generateOpenApiSpec(getPublicOrigin(url.origin));
		return new Response(JSON.stringify(spec), {
			status: 200,
			headers: {
				'content-type': 'application/json',
				'cache-control': 'public, max-age=300'
			}
		});
	}

	const apiAuth = await authenticateBearerToken(getDb(), request.headers.get('authorization'));
	if (!apiAuth) {
		return new Response(
			JSON.stringify({ error: 'unauthorized', message: 'Missing or invalid Bearer token.' }),
			{
				status: 401,
				headers: {
					...API_HEADERS,
					'content-type': 'application/json',
					'www-authenticate': 'Bearer'
				}
			}
		);
	}

	const context = { user: apiAuth.user, sessionId: null, scopes: apiAuth.scopes };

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
					headers: { ...API_HEADERS, 'content-type': 'text/plain; charset=utf-8' }
				});
			} catch (err) {
				const status = err instanceof ORPCError ? err.status : 500;
				const message =
					err instanceof ORPCError && status < 500 ? err.message : 'Internal server error';
				return new Response(JSON.stringify({ error: 'error', message }), {
					status,
					headers: { ...API_HEADERS, 'content-type': 'application/json' }
				});
			}
		}
	}

	const { matched, response } = await openApiHandler.handle(request, {
		prefix: '/api/v1',
		context
	});

	if (!matched) {
		return new Response(JSON.stringify({ error: 'not_found', message: 'Endpoint not found.' }), {
			status: 404,
			headers: { ...API_HEADERS, 'content-type': 'application/json' }
		});
	}

	const headers = new Headers(response.headers);
	headers.set('cache-control', 'no-store');
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
}
