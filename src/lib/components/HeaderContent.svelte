<script lang="ts">
	import { page } from '$app/state';
	import logo from '#lib/assets/someplice-compressed-logo-2023-01-21.svg';
	import theme from '#lib/stores/theme.js';
	import { isComposingEvent } from '#lib/utils/keyboard.js';
	import { onMount } from 'svelte';
	import Keyboard from 'virtual:icons/lucide/keyboard';
	import Moon from 'virtual:icons/lucide/moon';
	import Settings from 'virtual:icons/lucide/settings';
	import Sun from 'virtual:icons/lucide/sun';

	let {
		toggleTheme,
		onOpenShortcuts
	}: {
		toggleTheme: () => void;
		onOpenShortcuts?: () => void;
	} = $props();

	let mod = $state('');

	onMount(() => {
		const platform =
			(navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
				?.platform || navigator.userAgent;
		mod = /Mac/i.test(platform) ? '⌘' : 'ctrl';
	});

	function handleKeydown(e: KeyboardEvent) {
		if (e.repeat || isComposingEvent(e) || e.altKey || e.shiftKey) return;
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
			e.preventDefault();
			toggleTheme();
		}
	}

	let isDark = $derived(theme.current === 'dark');
	let navLinks = $derived([
		{
			href: '/today',
			label: 'Today',
			active: page.route.id === '/today' || page.route.id === '/today/focus'
		},
		{ href: '/goals', label: 'Goals', active: page.url.pathname === '/goals' },
		{ href: '/journey', label: 'Journey', active: page.url.pathname === '/journey' }
	]);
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
				{#each navLinks as item (item.href)}
					<li>
						<a
							href={item.href}
							aria-current={item.active ? 'page' : undefined}
							class={[
								'inline-flex items-center rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-base-content/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid max-[400px]:px-2 max-[400px]:text-xs',
								{
									'bg-primary': item.active,
									'text-primary-content': item.active,
									'hover:bg-primary': item.active
								}
							]}
						>
							{item.label}
						</a>
					</li>
				{/each}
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
			{#if onOpenShortcuts}
				<button
					type="button"
					class="btn hidden btn-square btn-ghost btn-sm sm:inline-flex"
					onclick={onOpenShortcuts}
					aria-label="Keyboard shortcuts"
					title="Keyboard shortcuts (?)"
				>
					<Keyboard class="size-[18px]" aria-hidden="true" />
				</button>
			{/if}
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
