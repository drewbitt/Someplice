import { sql } from 'kysely';
import { getDb } from '#lib/db/db.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	await sql`SELECT 1`.execute(getDb());
	return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
};
