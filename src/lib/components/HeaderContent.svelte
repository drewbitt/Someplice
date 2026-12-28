<script lang="ts">
	import { page } from '$app/state';
	import logo from '#lib/assets/someplice-compressed-logo-2023-01-21.svg';
	import theme from '#lib/stores/theme.js';
	import { onMount } from 'svelte';
	import Moon from 'virtual:icons/lucide/moon';
	import Settings from 'virtual:icons/lucide/settings';
	import Sun from 'virtual:icons/lucide/sun';

	let { toggleTheme }: { toggleTheme: () => void } = $props();

	let os = $state('');
	let mod = $state('');

	onMount(() => {
		const platform =
			(navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
				?.platform || navigator.userAgent;
		os = /Mac/i.test(platform) ? 'macos' : 'other';
		mod = os === 'macos' ? '⌘' : 'ctrl';
	});

	function handleKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
			e.preventDefault();
			toggleTheme();
		}
	}

	let isDark = $derived(theme.current === 'dark');
</script>

<svelte:document onkeydown={handleKeydown} />

<nav class="flex h-full w-full items-center justify-between px-5 max-[400px]:px-2">
	<div class="flex items-center gap-6 max-[400px]:gap-1.5">
		<a href="/" class="flex shrink-0 items-center gap-2 no-underline">
			<img
				src={logo}
				alt="Someplice logo"
				width="35"
				height="35"
				class="scale-125 max-[400px]:h-7 max-[400px]:w-7 min-[400px]:scale-180"
				style="filter: invert(39%) sepia(96%) saturate(1162%) hue-rotate(187deg) brightness(96%) contrast(87%);"
			/>
			<span translate="no" class="hidden text-xl text-blue-600 sm:block dark:text-blue-400">
				Someplice
			</span>
		</a>
		{#if page.data.user}
			<ul class="flex items-center gap-1 p-0 max-[400px]:flex-nowrap max-[400px]:gap-0.5">
				<li>
					<a
						href="/today"
						aria-current={
							page.route.id === '/today' || page.route.id === '/today/focus' ? 'page' : undefined
						}
						class={[
							'inline-flex items-center rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-base-content/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid max-[400px]:px-2 max-[400px]:text-xs',
							{
								'bg-primary': page.route.id === '/today' || page.route.id === '/today/focus',
								'text-primary-content':
									page.route.id === '/today' || page.route.id === '/today/focus',
								'hover:bg-primary': page.route.id === '/today' || page.route.id === '/today/focus'
							}
						]}
					>
						Today
					</a>
				</li>
				<li>
					<a
						href="/goals"
						aria-current={page.url.pathname === '/goals' ? 'page' : undefined}
						class={[
							'inline-flex items-center rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-base-content/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid max-[400px]:px-2 max-[400px]:text-xs',
							{
								'bg-primary': page.url.pathname === '/goals',
								'text-primary-content': page.url.pathname === '/goals',
								'hover:bg-primary': page.url.pathname === '/goals'
							}
						]}
					>
						Goals
					</a>
				</li>
				<li>
					<a
						href="/journey"
						aria-current={page.url.pathname === '/journey' ? 'page' : undefined}
						class={[
							'inline-flex items-center rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-base-content/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid max-[400px]:px-2 max-[400px]:text-xs',
							{
								'bg-primary': page.url.pathname === '/journey',
								'text-primary-content': page.url.pathname === '/journey',
								'hover:bg-primary': page.url.pathname === '/journey'
							}
						]}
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
				class={[
					'btn btn-ghost px-2 btn-sm max-[400px]:btn-square',
					{ 'btn-active': page.url.pathname === '/settings' }
				]}
			>
				<Settings class="size-[18px]" aria-hidden="true" />
				<span class="hidden sm:inline">Settings</span>
			</a>
		{/if}
		<button
			type="button"
			class="btn btn-square btn-ghost max-[400px]:btn-sm"
			onclick={toggleTheme}
			aria-label="Toggle theme"
			title={mod ? `Toggle theme (${mod} + J)` : 'Toggle theme'}
		>
			{#if isDark}
				<Sun class="size-5" aria-hidden="true" />
			{:else}
				<Moon class="size-5" aria-hidden="true" />
			{/if}
		</button>
	</div>
</nav>
