import type { Reroute } from '@sveltejs/kit/hooks';

export const reroute: Reroute = ({ url }) => {
	if (url.pathname === '/today' && url.searchParams.get('view') === 'focus') {
		return '/today/focus';
	}
};
