import { type RequestEvent, error } from '@sveltejs/kit';
import { ORPCError } from '@orpc/server';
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
		if (e instanceof ORPCError) {
			const status = e.status;
			error(status, status >= 500 ? 'Internal server error' : e.message);
		}
		error(500, 'Unknown error');
	}
}
