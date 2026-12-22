import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { os, type RouterClient } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { DeleteResult, InsertResult, UpdateResult } from 'kysely';
import { expect, it } from 'vite-plus/test';
import { customJsonSerializers } from './serializers.js';

it('round-trips Kysely UpdateResult, DeleteResult, and InsertResult over oRPC HTTP', async () => {
	const testRouter = {
		update: os.handler(() => new UpdateResult(2n, 1n)),
		del: os.handler(() => [new DeleteResult(3n)]),
		ins: os.handler(() => new InsertResult(42n, 1n))
	};
	const handler = new RPCHandler(testRouter, { customJsonSerializers });
	const link = new RPCLink({
		url: 'http://localhost/api/rpc',
		customJsonSerializers,
		fetch: async (input, init) => {
			const request = input instanceof Request ? input : new Request(input, init);
			const { response } = await handler.handle(request, { prefix: '/api/rpc' });
			if (!response) throw new Error('Expected matched response');
			return response;
		}
	});
	const client: RouterClient<typeof testRouter> = createORPCClient(link);

	expect(await client.update()).toEqual({ numUpdatedRows: 2n, numChangedRows: 1n });
	expect(await client.del()).toEqual([{ numDeletedRows: 3n }]);
	expect(await client.ins()).toEqual({ insertId: 42n, numInsertedOrUpdatedRows: 1n });
});
