<script lang="ts">
	import { page } from '$app/state';
	import logo from '#lib/assets/someplice-compressed-logo-2023-01-21.svg';
	import theme from '#lib/stores/theme.js';
	import { onMount } from 'svelte';

	let { toggleTheme }: { toggleTheme: () => void } = $props();

	let os = $state('');
	let mod = $state('');

	onMount(() => {
		os = navigator.platform.includes('Mac') ? 'macos' : 'other';
		mod = os === 'macos' ? '⌘' : 'ctrl';

		const handler = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key === 'j') {
				e.preventDefault();
				toggleTheme();
			}
		};
		document.addEventListener('keydown', handler);
		return () => document.removeEventListener('keydown', handler);
	});

	let isDark = $derived(theme.current === 'dark');
</script>

<nav class="flex h-full w-full items-center justify-between px-5 max-[400px]:px-2">
	<div class="flex items-center gap-6 max-[400px]:gap-1.5">
		<a href="/" class="flex shrink-0 items-center gap-2 no-underline">
			<img
				src={logo}
				alt="Someplice logo"
				width="35"
				height="35"
				class="max-[400px]:h-7 max-[400px]:w-7"
				style="transform: scale(1.8); filter: invert(39%) sepia(96%) saturate(1162%) hue-rotate(187deg) brightness(96%) contrast(87%);"
			/>
			<span translate="no" class="hidden text-xl text-blue-500 sm:block">Someplice</span>
		</a>
		{#if page.data.user}
			<ul class="flex items-center gap-1 p-0 max-[400px]:flex-nowrap max-[400px]:gap-0.5">
				<li>
					<a
						href="/today"
						aria-current={page.route.id === '/today' || page.route.id === '/today/focus'
							? 'page'
							: undefined}
						class="inline-flex items-center rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-base-content/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid max-[400px]:px-2 max-[400px]:text-xs"
						class:bg-primary={page.route.id === '/today' || page.route.id === '/today/focus'}
						class:text-primary-content={page.route.id === '/today' ||
							page.route.id === '/today/focus'}
						class:hover:bg-primary={page.route.id === '/today' || page.route.id === '/today/focus'}
					>
						Today
					</a>
				</li>
				<li>
					<a
						href="/goals"
						aria-current={page.url.pathname === '/goals' ? 'page' : undefined}
						class="inline-flex items-center rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-base-content/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid max-[400px]:px-2 max-[400px]:text-xs"
						class:bg-primary={page.url.pathname === '/goals'}
						class:text-primary-content={page.url.pathname === '/goals'}
						class:hover:bg-primary={page.url.pathname === '/goals'}
					>
						Goals
					</a>
				</li>
				<li>
					<a
						href="/journey"
						aria-current={page.url.pathname === '/journey' ? 'page' : undefined}
						class="inline-flex items-center rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-base-content/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid max-[400px]:px-2 max-[400px]:text-xs"
						class:bg-primary={page.url.pathname === '/journey'}
						class:text-primary-content={page.url.pathname === '/journey'}
						class:hover:bg-primary={page.url.pathname === '/journey'}
					>
						Journey
					</a>
				</li>
			</ul>
		{/if}
	</div>
	<div class="flex shrink-0 items-center gap-1 max-[400px]:gap-0">
		{#if page.data.user}
			<a
				href="/settings"
				aria-label="Settings"
				aria-current={page.url.pathname === '/settings' ? 'page' : undefined}
				class="btn btn-ghost px-2 btn-sm max-[400px]:btn-square"
				class:btn-active={page.url.pathname === '/settings'}
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					width="18"
					height="18"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<circle cx="12" cy="12" r="3"></circle>
					<path
						d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
					></path>
				</svg>
				<span class="hidden sm:inline">Settings</span>
			</a>
		{/if}
		<button
			class="btn btn-square btn-ghost max-[400px]:btn-sm"
			onclick={toggleTheme}
			aria-label="Toggle theme"
			title={mod ? `Toggle theme (${mod} + J)` : 'Toggle theme'}
		>
			{#if isDark}
				<svg
					xmlns="http://www.w3.org/2000/svg"
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<circle cx="12" cy="12" r="5"></circle>
					<line x1="12" y1="1" x2="12" y2="3"></line>
					<line x1="12" y1="21" x2="12" y2="23"></line>
					<line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
					<line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
					<line x1="1" y1="12" x2="3" y2="12"></line>
					<line x1="21" y1="12" x2="23" y2="12"></line>
					<line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
					<line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
				</svg>
			{:else}
				<svg
					xmlns="http://www.w3.org/2000/svg"
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
				</svg>
			{/if}
		</button>
	</div>
</nav>
