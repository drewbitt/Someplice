import { self } from '$app/service-worker';
import { version } from '$app/env';
import { immutable, assets } from '$app/manifest';
import type { AssetPath } from '$app/types';
import { asset } from '$app/paths';

const cacheName = `someplice-${version}`;
const publicAssets = assets.map(({ path }) => asset(path as AssetPath));
const assetPaths = new Set([
	...publicAssets,
	...immutable.map(({ path }) => asset(path as AssetPath))
]);

self.addEventListener('install', (event) => {
	event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(publicAssets)));
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((key) => key.startsWith('someplice-') && key !== cacheName)
						.map((key) => caches.delete(key))
				)
			)
	);
});

self.addEventListener('fetch', (event) => {
	const url = new URL(event.request.url);
	if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
	if (url.pathname.startsWith('/auth/') || url.pathname.startsWith('/api/')) return;
	if (!assetPaths.has(url.pathname)) {
		// Handle navigation explicitly so Firefox keeps the page controlled.
		if (event.request.mode === 'navigate') event.respondWith(fetch(event.request));
		return;
	}
	event.respondWith(cacheAsset(event, event.request, url.pathname));
});

async function cacheAsset(event: FetchEvent, request: Request, path: string) {
	const cache = await caches.open(cacheName);
	const cached = await cache.match(path);
	if (cached) return cached;

	const response = await fetch(request);
	if (response.ok && response.status !== 206) {
		// Keep responding even if the browser cannot store another asset.
		event.waitUntil(cache.put(path, response.clone()).catch(() => {}));
	}
	return response;
}
