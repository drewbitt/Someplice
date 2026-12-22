import { json } from '@sveltejs/kit';
import { TRPCError } from '@trpc/server';
import { getHTTPStatusCodeFromError } from '@trpc/server/http';
import { z } from 'zod';
import { getDb } from '#lib/db/db.js';
import {
	authenticateBearerToken,
	hasScope,
	type ApiScope,
	type AuthenticatedToken
} from '#lib/server/auth/api-token.js';
import { createCallerFactory, router } from '#lib/trpc/router.js';
import { INTENTION_STATUSES } from '#lib/trpc/enums.js';
import { FOCUS_KINDS, MAX_FOCUS_MINUTES } from '#lib/focus.js';
import type { AuthUser } from '#lib/types/auth.js';

export const API_HEADERS = { 'cache-control': 'no-store' } as const;

const createCaller = createCallerFactory(router);

export function createApiCaller(user: AuthUser) {
	return createCaller({ user, sessionId: null });
}

export async function requireApiAuth(
	request: Request,
	locals: Partial<App.Locals> | undefined,
	requiredScope?: ApiScope
): Promise<{ ok: true; auth: AuthenticatedToken } | { ok: false; response: Response }> {
	const auth =
		locals?.apiAuth ??
		(await authenticateBearerToken(getDb(), request.headers.get('authorization')));

	if (!auth) {
		return {
			ok: false,
			response: json(
				{ error: 'unauthorized', message: 'Missing or invalid Bearer token.' },
				{ status: 401, headers: { ...API_HEADERS, 'www-authenticate': 'Bearer' } }
			)
		};
	}

	if (requiredScope && !hasScope(auth.scopes, requiredScope)) {
		return {
			ok: false,
			response: json(
				{
					error: 'insufficient_scope',
					message: `Token requires the "${requiredScope}" scope.`
				},
				{ status: 403, headers: API_HEADERS }
			)
		};
	}

	return { ok: true, auth };
}

export function apiErrorResponse(error: unknown): Response {
	if (error instanceof TRPCError) {
		const status = getHTTPStatusCodeFromError(error);
		return json(
			{
				error: error.code.toLowerCase(),
				message: status >= 500 ? 'Internal server error' : error.message
			},
			{ status, headers: API_HEADERS }
		);
	}
	return json(
		{ error: 'internal_server_error', message: 'Internal server error' },
		{ status: 500, headers: API_HEADERS }
	);
}

export async function parseJsonBody<T extends z.ZodType>(
	request: Request,
	schema: T
): Promise<{ ok: true; data: z.output<T> } | { ok: false; response: Response }> {
	let raw: unknown;
	try {
		raw = await request.json();
	} catch {
		return {
			ok: false,
			response: json(
				{ error: 'bad_request', message: 'Invalid JSON request body.' },
				{ status: 400, headers: API_HEADERS }
			)
		};
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		return {
			ok: false,
			response: json(
				{
					error: 'validation_error',
					message: parsed.error.issues[0]?.message ?? 'Invalid request payload.',
					issues: parsed.error.issues
				},
				{ status: 400, headers: API_HEADERS }
			)
		};
	}
	return { ok: true, data: parsed.data };
}

export async function withApiAuth<TBody extends z.ZodType | undefined = undefined>(
	event: { request: Request; locals?: Partial<App.Locals> },
	options: { scope?: ApiScope; body?: TBody },
	handler: (ctx: {
		auth: AuthenticatedToken;
		caller: ReturnType<typeof createApiCaller>;
		body: TBody extends z.ZodType ? z.output<TBody> : undefined;
	}) => Promise<Response>
): Promise<Response> {
	const authResult = await requireApiAuth(event.request, event.locals, options.scope);
	if (!authResult.ok) return authResult.response;

	let body: unknown = undefined;
	if (options.body) {
		const parsed = await parseJsonBody(event.request, options.body);
		if (!parsed.ok) return parsed.response;
		body = parsed.data;
	}

	try {
		return await handler({
			auth: authResult.auth,
			caller: createApiCaller(authResult.auth.user),
			body: body as TBody extends z.ZodType ? z.output<TBody> : undefined
		});
	} catch (error) {
		return apiErrorResponse(error);
	}
}

// Shared Zod v4 schemas for REST API v1 + OpenAPI 3.1 generation.
export const ErrorResponseSchema = z.object({
	error: z.string(),
	message: z.string(),
	issues: z.array(z.unknown()).optional()
});

export const MeResponseSchema = z.object({
	id: z.string(),
	username: z.string(),
	displayName: z.string().nullable(),
	role: z.enum(['admin', 'user']),
	timeZone: z.string(),
	day: z.string(),
	scopes: z.array(z.string())
});

export const GoalResponseSchema = z.object({
	id: z.number().int().nullable(),
	active: z.number().int(),
	title: z.string(),
	description: z.string().nullable(),
	color: z.string(),
	orderNumber: z.number().int()
});

export const IntentionResponseSchema = z.object({
	id: z.number().int().nullable(),
	goalId: z.number().int(),
	orderNumber: z.number().int(),
	status: z.enum(INTENTION_STATUSES),
	text: z.string(),
	subIntentionQualifier: z.string().nullable(),
	date: z.string()
});

export const TodayResponseSchema = z.object({
	day: z.string(),
	goals: z.array(
		z.object({
			id: z.number().int(),
			orderNumber: z.number().int(),
			title: z.string(),
			color: z.string()
		})
	),
	intentions: z.array(
		z.object({
			id: z.number().int(),
			goalId: z.number().int(),
			orderNumber: z.number().int(),
			status: z.enum(INTENTION_STATUSES),
			text: z.string(),
			subIntentionQualifier: z.string().nullable()
		})
	),
	nextAction: z
		.object({
			id: z.number().int(),
			goalId: z.number().int(),
			orderNumber: z.number().int(),
			status: z.enum(INTENTION_STATUSES),
			text: z.string(),
			subIntentionQualifier: z.string().nullable()
		})
		.nullable(),
	timer: z
		.object({
			kind: z.enum(FOCUS_KINDS),
			status: z.enum(['running', 'paused']),
			startedOn: z.string(),
			intentionId: z.number().int().nullable(),
			intentionText: z.string().nullable(),
			remainingSeconds: z.number().int(),
			endsAt: z.string().nullable()
		})
		.nullable()
});

export const CreateGoalBody = z.object({
	title: z.string().trim().min(1).max(120),
	description: z.string().trim().max(500).nullable().optional().default(null),
	color: z.string().trim().min(1).max(32).optional().default('#3b82f6')
});

export const CreateIntentionBody = z
	.object({
		goalId: z.number().int().positive().optional(),
		goalOrderNumber: z.number().int().min(1).max(9).optional(),
		text: z.string().trim().min(1).max(1000),
		subIntentionQualifier: z
			.string()
			.regex(/^[a-z]{0,3}$/)
			.nullable()
			.optional()
			.default(null)
	})
	.refine((v) => v.goalId !== undefined || v.goalOrderNumber !== undefined, {
		message: 'Provide either goalId or goalOrderNumber.'
	});

export const PatchIntentionBody = z
	.object({
		status: z.enum(INTENTION_STATUSES).optional(),
		text: z.string().trim().min(1).optional()
	})
	.refine((v) => v.status !== undefined || v.text !== undefined, {
		message: 'Provide at least one field to update.'
	});

export const FocusActionBody = z.discriminatedUnion('action', [
	z.object({
		action: z.literal('start'),
		kind: z.enum(FOCUS_KINDS).default('pomodoro'),
		minutes: z.number().int().min(1).max(MAX_FOCUS_MINUTES).optional(),
		intentionId: z.number().int().positive().nullable().optional().default(null)
	}),
	z.object({
		action: z.enum(['pause', 'resume', 'stop', 'cancel'])
	})
]);

export function buildOpenApiSpec(serverUrl: string) {
	const toInput = (schema: z.ZodType) =>
		z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
	const toOutput = (schema: z.ZodType) =>
		z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' });
	const jsonContent = (refName: string) => ({
		'application/json': { schema: { $ref: `#/components/schemas/${refName}` } }
	});
	const errorRef = { content: jsonContent('ErrorResponse') };

	return {
		openapi: '3.1.0',
		info: {
			title: 'Someplice API',
			version: '1.0.0',
			description:
				'Self-hosted goals, daily intentions, and focus timer REST API. Authenticate with a per-user scoped Bearer token created in /settings.'
		},
		servers: [{ url: serverUrl }],
		security: [{ bearerAuth: [] }],
		components: {
			securitySchemes: {
				bearerAuth: {
					type: 'http',
					scheme: 'bearer',
					bearerFormat: 'spl_<token>'
				}
			},
			schemas: {
				ErrorResponse: toOutput(ErrorResponseSchema),
				MeResponse: toOutput(MeResponseSchema),
				Goal: toOutput(GoalResponseSchema),
				Intention: toOutput(IntentionResponseSchema),
				TodayResponse: toOutput(TodayResponseSchema),
				CreateGoalBody: toInput(CreateGoalBody),
				CreateIntentionBody: toInput(CreateIntentionBody),
				PatchIntentionBody: toInput(PatchIntentionBody),
				FocusActionBody: toInput(FocusActionBody)
			}
		},
		paths: {
			'/api/v1/me': {
				get: {
					summary: 'Get authenticated user profile, timezone, and token scopes',
					responses: {
						'200': {
							description: 'Authenticated user metadata',
							content: jsonContent('MeResponse')
						},
						'401': { description: 'Unauthorized', ...errorRef }
					}
				}
			},
			'/api/v1/today': {
				get: {
					summary:
						"Get today's goals, intentions, nextAction, and focus timer (supports Accept: text/plain or ?format=text)",
					parameters: [
						{
							name: 'format',
							in: 'query',
							required: false,
							schema: { type: 'string', enum: ['json', 'text'] }
						}
					],
					responses: {
						'200': {
							description: 'Today snapshot in JSON or plain text',
							content: {
								...jsonContent('TodayResponse'),
								'text/plain': { schema: { type: 'string' } }
							}
						},
						'401': { description: 'Unauthorized', ...errorRef }
					}
				}
			},
			'/api/v1/goals': {
				get: {
					summary: 'List goals with their active priority',
					parameters: [
						{
							name: 'active',
							in: 'query',
							required: false,
							schema: { type: 'boolean', default: true }
						}
					],
					responses: {
						'200': {
							description: 'List of goals',
							content: {
								'application/json': {
									schema: {
										type: 'object',
										properties: {
											goals: { type: 'array', items: { $ref: '#/components/schemas/Goal' } }
										},
										required: ['goals']
									}
								}
							}
						}
					}
				},
				post: {
					summary: 'Create a new active goal',
					requestBody: {
						required: true,
						content: jsonContent('CreateGoalBody')
					},
					responses: {
						'201': {
							description: 'Created goal',
							content: {
								'application/json': {
									schema: {
										type: 'object',
										properties: { id: { type: ['integer', 'null'] } },
										required: ['id']
									}
								}
							}
						}
					}
				}
			},
			'/api/v1/intentions': {
				get: {
					summary: 'List intentions for a day (defaults to today in user timezone)',
					parameters: [
						{
							name: 'date',
							in: 'query',
							required: false,
							schema: { type: 'string', format: 'date' }
						}
					],
					responses: {
						'200': {
							description: 'List of intentions',
							content: {
								'application/json': {
									schema: {
										type: 'object',
										properties: {
											day: { type: 'string' },
											intentions: {
												type: 'array',
												items: { $ref: '#/components/schemas/Intention' }
											}
										},
										required: ['day', 'intentions']
									}
								}
							}
						}
					}
				},
				post: {
					summary: "Add an intention to today's list",
					requestBody: {
						required: true,
						content: jsonContent('CreateIntentionBody')
					},
					responses: {
						'201': {
							description: 'Created intention',
							content: {
								'application/json': {
									schema: {
										type: 'object',
										properties: { intention: { $ref: '#/components/schemas/Intention' } },
										required: ['intention']
									}
								}
							}
						}
					}
				}
			},
			'/api/v1/intentions/{id}': {
				patch: {
					summary: 'Update an intention status or text',
					parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
					requestBody: {
						required: true,
						content: jsonContent('PatchIntentionBody')
					},
					responses: {
						'200': {
							description: 'Updated intention',
							content: {
								'application/json': {
									schema: {
										type: 'object',
										properties: { intention: { $ref: '#/components/schemas/Intention' } },
										required: ['intention']
									}
								}
							}
						}
					}
				},
				delete: {
					summary: 'Delete an intention by ID',
					parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
					responses: { '204': { description: 'Deleted' } }
				}
			},
			'/api/v1/focus': {
				get: {
					summary: 'Get current focus timer status and today totals',
					responses: { '200': { description: 'Focus timer state' } }
				},
				post: {
					summary: 'Start, pause, resume, stop, or cancel a focus timer',
					requestBody: {
						required: true,
						content: jsonContent('FocusActionBody')
					},
					responses: { '200': { description: 'Updated focus timer state' } }
				}
			}
		}
	};
}
