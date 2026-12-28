import { publicDocCacheControl, publicDocCorsHeaders } from '#lib/orpc/openapi.js';
import { renderLlmsTxt } from '#lib/server/agent-docs.js';
import { getPublicOrigin } from '#lib/server/auth/config.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request, url }) => {
	const origin = getPublicOrigin(url.origin);
	return new Response(renderLlmsTxt(origin), {
		status: 200,
		headers: {
			'content-type': 'text/markdown; charset=utf-8',
			'cache-control': publicDocCacheControl(),
			...publicDocCorsHeaders(request)
		}
	});
};
