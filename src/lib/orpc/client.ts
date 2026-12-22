import { browser } from '$app/env';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { RouterClient } from '@orpc/server';
import type { Router } from './router.js';

let browserClient: RouterClient<Router> | undefined;

export function orpc(): RouterClient<Router> {
	if (browser && browserClient) return browserClient;

	const link = new RPCLink({
		url: browser ? `${window.location.origin}/api/rpc` : 'http://localhost:5173/api/rpc'
	});
	const client: RouterClient<Router> = createORPCClient(link);

	if (browser) browserClient = client;
	return client;
}
