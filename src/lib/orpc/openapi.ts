import { call, ORPCError } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { OpenAPIHandler } from '@orpc/openapi/fetch';
import { OpenAPIReferencePlugin } from '@orpc/openapi/plugins';
import { experimental_ZodSmartCoercionPlugin, ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { getDb } from '#lib/db/db.js';
import { authenticateBearerToken } from '#lib/server/auth/api-token.js';
import { getPublicOrigin } from '#lib/server/auth/config.js';
import { router } from './router.js';
import {
	DraftRowSchema,
	FocusStateOutputSchema,
	formatTodayPlainText,
	PublicGoalSchema,
	PublicIntentionSchema,
	PublicPrioritySchema,
	TodayOutputSchema,
	UserExportSchema,
	v1
} from './routes/v1.js';
import { customJsonSerializers } from './serializers.js';

const NO_STORE_HEADERS = { 'cache-control': 'no-store' } as const;
const PUBLIC_V1_PATHS = new Set(['/api/v1/openapi.json', '/api/v1/docs', '/api/v1/docs/']);

function configuredCorsOrigins(): string[] {
	const raw = process.env.SOMEPLICE_API_CORS_ORIGIN?.trim();
	if (!raw) return [];
	return raw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

function corsHeaders(request: Request): Record<string, string> {
	const origin = request.headers.get('origin');
	const allowed = configuredCorsOrigins();
	if (!origin || allowed.length === 0) return {};
	if (allowed.includes('*')) return { 'access-control-allow-origin': '*' };
	return allowed.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
}

/**
 * CORS headers for publicly cacheable docs (`/llms.txt`, `/SKILL.md`, OpenAPI).
 * Always emits `Vary: Origin` when specific origins are configured so a non-CORS cache hit
 * cannot poison subsequent cross-origin requests.
 */
export function publicDocCorsHeaders(request: Request): Record<string, string> {
	const configured = configuredCorsOrigins();
	if (configured.length === 0) return {};
	if (configured.includes('*')) return { 'access-control-allow-origin': '*' };
	return { ...corsHeaders(request), vary: 'Origin' };
}

export function publicDocCacheControl(): string {
	const hasConfiguredOrigin = Boolean(
		process.env.ORIGIN?.trim() || process.env.SOMEPLICE_PUBLIC_ORIGIN?.trim()
	);
	return hasConfiguredOrigin ? 'public, max-age=300' : 'private, max-age=300';
}

function applyResponseHeaders(
	request: Request,
	response: Response,
	isPublicDoc: boolean
): Response {
	const headers = new Headers(response.headers);
	headers.set('cache-control', isPublicDoc ? publicDocCacheControl() : 'no-store');
	const cors = isPublicDoc ? publicDocCorsHeaders(request) : corsHeaders(request);
	for (const [key, value] of Object.entries(cors)) {
		if (key === 'vary') {
			const existing = headers.get('vary');
			if (!existing) headers.set('vary', value);
			else if (!existing.toLowerCase().includes(value.toLowerCase())) {
				headers.set('vary', `${existing}, ${value}`);
			}
		} else {
			headers.set(key, value);
		}
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
}

function jsonError(
	request: Request,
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
			...corsHeaders(request),
			...extraHeaders
		}
	});
}

export const rpcHandler = new RPCHandler(router, { customJsonSerializers });

export const openApiHandler = new OpenAPIHandler(v1, {
	plugins: [
		new experimental_ZodSmartCoercionPlugin(),
		new OpenAPIReferencePlugin({
			docsPath: '/docs',
			specPath: '/openapi.json',
			docsTitle: 'Someplice API Reference',
			schemaConverters: [new ZodToJsonSchemaConverter()],
			docsConfig: {
				defaultHttpClient: { targetKey: 'shell', clientKey: 'curl' },
				authentication: { preferredSecurityScheme: 'bearerAuth' }
			},
			specGenerateOptions: ({ request }) => {
				const origin = getPublicOrigin(new URL(request.url).origin).replace(/\/+$/, '');
				return {
					info: {
						title: 'Someplice API',
						version: '1.0.0',
						description: [
							'Self-hosted goals, daily intentions, tomorrow drafts, focus timer, outcomes, journey, settings, and JSON export REST API.',
							'',
							'Authenticate with a per-user scoped Bearer token (`spl_...`) created in `/settings`.',
							'',
							'- **Shorthand**: `1) Task` or `2a) Subtask` targets active goal slots `1`–`9`.',
							'- **NotDones**: Repeating `)` (e.g. `2))`, `2)))`) indicates consecutive unfinished days.',
							'- **Drafts**: `/drafts` holds a dateless one-day-ahead buffer that prefills the Today box and never auto-commits.',
							'- **Day rollover**: Days roll over at the user timezone and `dayStartHour` (0–11, via `/settings`).',
							`- **Agent skill**: ${origin}/SKILL.md · **Summary**: ${origin}/llms.txt`
						].join('\n')
					},
					servers: [{ url: `${origin}/api/v1` }],
					security: [{ bearerAuth: [] }],
					commonSchemas: {
						Goal: { schema: PublicGoalSchema, strategy: 'output' },
						Intention: { schema: PublicIntentionSchema, strategy: 'output' },
						Priority: { schema: PublicPrioritySchema, strategy: 'output' },
						Draft: { schema: DraftRowSchema, strategy: 'output' },
						TodaySnapshot: { schema: TodayOutputSchema, strategy: 'output' },
						FocusState: { schema: FocusStateOutputSchema, strategy: 'output' },
						UserExport: { schema: UserExportSchema, strategy: 'output' },
						UndefinedError: { error: 'UndefinedError' }
					},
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

/** Handles any `/api/v1/*` HTTP request (CORS preflight, OpenAPI spec/docs, plain-text `/today`, or oRPC OpenAPIHandler). */
export async function handleApiV1Request(request: Request, url: URL): Promise<Response> {
	if (request.method === 'OPTIONS') {
		const cors = corsHeaders(request);
		return new Response(null, {
			status: 204,
			headers: {
				...NO_STORE_HEADERS,
				...cors,
				...(Object.keys(cors).length > 0
					? {
							'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
							'access-control-allow-headers': 'Authorization, Content-Type'
						}
					: {})
			}
		});
	}

	const isPublicDoc =
		(request.method === 'GET' || request.method === 'HEAD') && PUBLIC_V1_PATHS.has(url.pathname);
	const apiAuth = isPublicDoc
		? null
		: await authenticateBearerToken(getDb(), request.headers.get('authorization'));

	if (!isPublicDoc && !apiAuth) {
		return jsonError(request, 'UNAUTHORIZED', 401, 'Missing or invalid Bearer token.', {
			'www-authenticate': 'Bearer'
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
				const snapshot = await call(v1.today, undefined, { context });
				return applyResponseHeaders(
					request,
					new Response(formatTodayPlainText(snapshot), {
						status: 200,
						headers: { 'content-type': 'text/plain; charset=utf-8' }
					}),
					false
				);
			} catch (err) {
				const status = err instanceof ORPCError ? err.status : 500;
				const code = err instanceof ORPCError ? err.code : 'INTERNAL_SERVER_ERROR';
				const message =
					err instanceof ORPCError && status < 500 ? err.message : 'Internal server error';
				return jsonError(request, code, status, message);
			}
		}
	}

	const handlerRequest =
		isPublicDoc && request.method === 'HEAD'
			? new Request(request.url, { method: 'GET', headers: request.headers })
			: request;
	const { matched, response } = await openApiHandler.handle(handlerRequest, {
		prefix: '/api/v1',
		context
	});

	if (!matched) {
		return jsonError(request, 'NOT_FOUND', 404, 'Endpoint not found.');
	}

	const finalResponse =
		isPublicDoc && request.method === 'HEAD'
			? new Response(null, {
					status: response.status,
					statusText: response.statusText,
					headers: response.headers
				})
			: response;
	return applyResponseHeaders(request, finalResponse, isPublicDoc);
}
