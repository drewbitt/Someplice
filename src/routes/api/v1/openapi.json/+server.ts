import { json } from '@sveltejs/kit';
import { buildOpenApiSpec } from '#lib/server/api/v1.js';
import { getPublicOrigin } from '#lib/server/auth/config.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => {
	return json(buildOpenApiSpec(getPublicOrigin(url.origin)), {
		headers: { 'cache-control': 'no-store' }
	});
};
