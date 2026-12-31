import { browser } from '$app/env';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { RouterClient } from '@orpc/server';
import type { Router } from './router.js';
import { customJsonSerializers } from './serializers.js';

let browserClient: RouterClient<Router> | undefined;

export function orpc(): RouterClient<Router> {
	if (!browser) {
		throw new Error('orpc() is browser-only; use orpcLoad or createServerClient on the server.');
	}
	if (browserClient) return browserClient;

	const link = new RPCLink({
		url: `${window.location.origin}/api/rpc`,
		customJsonSerializers
	});
	browserClient = createORPCClient(link);
	return browserClient;
}
