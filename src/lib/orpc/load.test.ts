import type { RequestEvent } from '@sveltejs/kit';
import { ORPCError } from '@orpc/server';
import { describe, expect, expectTypeOf, it } from 'vite-plus/test';
import { orpcLoad } from './load.js';

const event = {} as RequestEvent;

describe('orpcLoad', () => {
	it('preserves the resolved result type', async () => {
		const result = orpcLoad(event, async () => ({ id: 1, title: 'Goal' }));
		expectTypeOf(result).toEqualTypeOf<Promise<{ id: number; title: string }>>();
		expect(await result).toEqual({ id: 1, title: 'Goal' });
	});

	it('preserves actionable client errors and their HTTP status', async () => {
		await expect(
			orpcLoad(event, async () => {
				throw new ORPCError('NOT_FOUND', { message: 'Goal not found' });
			})
		).rejects.toMatchObject({ status: 404, body: { message: 'Goal not found' } });
	});

	it('does not expose internal oRPC errors in server load responses', async () => {
		await expect(
			orpcLoad(event, async () => {
				throw new ORPCError('INTERNAL_SERVER_ERROR', {
					message: 'SQLite failed at /private/data/database.sqlite'
				});
			})
		).rejects.toMatchObject({ status: 500, body: { message: 'Internal server error' } });
	});

	it('does not expose unexpected errors in server load responses', async () => {
		await expect(
			orpcLoad(event, async () => {
				throw new Error('Private database detail');
			})
		).rejects.toMatchObject({ status: 500, body: { message: 'Unknown error' } });
	});
});
