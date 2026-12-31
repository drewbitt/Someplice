import { type RequestEvent, error, isHttpError, isRedirect } from '@sveltejs/kit';
import { ORPCError } from '@orpc/server';
import { appLogger } from '#lib/utils/app-logger.js';
import { createContext } from './context.js';
import { createServerClient } from './router.js';

export async function orpcLoad<Result>(
	event: RequestEvent,
	method: (client: ReturnType<typeof createServerClient>) => Promise<Result>
): Promise<Result> {
	try {
		const client = createServerClient(createContext(event));
		return await method(client);
	} catch (e) {
		if (isRedirect(e) || isHttpError(e)) throw e;
		if (e instanceof ORPCError) {
			const status = e.status;
			error(status, status >= 500 ? 'Internal server error' : e.message);
		}
		appLogger.error('Unexpected error in orpcLoad', e);
		error(500, 'Unknown error');
	}
}
