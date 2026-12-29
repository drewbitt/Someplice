import { ORPCError, os } from '@orpc/server';
import { NoResultError, type Kysely, type Transaction } from 'kysely';
import type { ApiScope } from '#lib/server/auth/api-token.js';
import type { UserId } from '#lib/types/auth.js';
import type { DB } from '#lib/types/data.js';
import { rpcLogger } from '#lib/utils/logger.js';
import type { Context } from './context.js';

// node:sqlite failures carry a numeric `errcode`; its low byte is the primary
// result code (19 = SQLITE_CONSTRAINT, covering all extended codes such as
// CHECK/UNIQUE/NOT NULL). Those are rejections of client-supplied data.
const sqliteErrcode = (cause: unknown): number | null =>
	typeof cause === 'object' &&
	cause !== null &&
	'errcode' in cause &&
	typeof (cause as { errcode: unknown }).errcode === 'number'
		? (cause as { errcode: number }).errcode
		: null;

const base = os.$context<Context>();

// Maps well-known failure causes onto proper HTTP codes so a missing row is a 404
// and a rejected constraint is a 400 instead of everything being a 500, and logs errors.
const mapAndLogErrors = base.middleware(async ({ next, path }) => {
	const start = Date.now();
	try {
		const result = await next();
		rpcLogger.debug(`${path.join('.')} - OK - ${Date.now() - start}ms`);
		return result;
	} catch (error) {
		if (error instanceof ORPCError) {
			if (process.env.NODE_ENV === 'test') {
				console.log(
					`orpcLogger Got error in test environment. Message: ${error.message}, Code: ${error.code}`
				);
			} else if (error.status >= 500) {
				rpcLogger.error(`${path.join('.')} - ${error.code}:`, error);
			}
			throw error;
		}
		if (error instanceof NoResultError) {
			throw new ORPCError('NOT_FOUND', { message: 'Not found', cause: error });
		}
		const errcode = sqliteErrcode(error);
		if (errcode !== null && (errcode & 0xff) === 19) {
			throw new ORPCError('BAD_REQUEST', { message: 'Invalid request', cause: error });
		}
		if (process.env.NODE_ENV !== 'test') {
			rpcLogger.error(`${path.join('.')} - INTERNAL_SERVER_ERROR:`, error);
		}
		throw new ORPCError('INTERNAL_SERVER_ERROR', {
			message: 'Internal server error',
			cause: error
		});
	}
});

export const pub = base.use(mapAndLogErrors);

export const authed = pub.use(({ context, next }) => {
	if (!context.user) {
		throw new ORPCError('UNAUTHORIZED', { message: 'Authentication required' });
	}
	return next({
		context: {
			...context,
			user: context.user
		}
	});
});

export const v1Authed = authed.errors({
	BAD_REQUEST: { status: 400, message: 'Invalid request.' },
	UNAUTHORIZED: { status: 401, message: 'Missing or invalid Bearer token.' },
	NOT_FOUND: { status: 404, message: 'Resource not found.' },
	CONFLICT: { status: 409, message: 'Request conflicts with current state.' }
});

export const scoped = (requiredScope: ApiScope, tag: string) =>
	v1Authed
		.errors({
			FORBIDDEN: { status: 403, message: `Token requires the "${requiredScope}" scope.` }
		})
		.route({
			tags: [tag],
			spec: (spec) => ({
				...spec,
				'x-scopes': [requiredScope]
			})
		})
		.use(({ context, next }) => {
			if (context.scopes && !context.scopes.includes(requiredScope)) {
				throw new ORPCError('FORBIDDEN', {
					message: `Token requires the "${requiredScope}" scope.`
				});
			}
			return next();
		});

export const assertOwnedGoals = async (
	db: Kysely<DB> | Transaction<DB>,
	userId: UserId,
	ids: number[],
	message = 'Goal not found.'
): Promise<void> => {
	const uniqueIds = [...new Set(ids)];
	if (uniqueIds.length === 0) return;
	const owned = await db
		.selectFrom('goals')
		.select('id')
		.where('userId', '=', userId)
		.where('id', 'in', uniqueIds)
		.execute();
	if (owned.length !== uniqueIds.length) throw new ORPCError('NOT_FOUND', { message });
};
