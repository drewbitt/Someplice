<script lang="ts">
	import { enhance } from '$app/forms';
	import { onMount } from 'svelte';

	let { data, form } = $props();

	let timeZoneInput = $derived(data.timeZone);
	let dayStartHourInput = $derived(String(data.dayStartHour));
	let browserTimeZone = $state<string | null>(null);
	let savingTimeZone = $state(false);
	let creatingToken = $state(false);
	let selectedScopes = $state<string[]>(['today:read']);
	let copyState = $state<'idle' | 'copied' | 'failed'>('idle');
	let copyTimer: ReturnType<typeof setTimeout> | undefined;

	const dayStartHourOptions = Array.from({ length: 12 }, (_, hour) => ({
		value: String(hour),
		label: hour === 0 ? '12:00 AM (Midnight)' : `${hour}:00 AM`
	}));

	const supportedTimeZones: readonly string[] =
		typeof Intl !== 'undefined' && typeof Intl.supportedValuesOf === 'function'
			? Intl.supportedValuesOf('timeZone')
			: [];

	$effect(() => {
		return () => {
			if (copyTimer) clearTimeout(copyTimer);
		};
	});

	onMount(() => {
		browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
	});

	async function copyToken(token: string) {
		if (copyTimer) clearTimeout(copyTimer);
		try {
			await navigator.clipboard.writeText(token);
			copyState = 'copied';
		} catch {
			copyState = 'failed';
		}
		copyTimer = setTimeout(() => {
			copyState = 'idle';
		}, 2500);
	}

	function formatTimestamp(ms: number | null): string {
		if (ms === null) return 'Never used';
		return new Intl.DateTimeFormat(undefined, {
			dateStyle: 'medium',
			timeStyle: 'short'
		}).format(new Date(ms));
	}
</script>

<svelte:head>
	<title>Settings — Someplice</title>
</svelte:head>

<div class="mx-auto flex max-w-2xl flex-col gap-6 py-4">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<h1 class="text-2xl font-bold">Settings</h1>
			<p class="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-base-content/70">
				<span>
					Signed in as <strong>{data.user.displayName ?? data.user.username}</strong>
					<span class="font-mono text-xs">({data.user.username})</span>
				</span>
				<span class="badge badge-outline badge-xs">{data.user.role}</span>
			</p>
		</div>
		{#if data.authMode === 'oidc'}
			<div class="flex flex-wrap items-center gap-2">
				{#if data.otherSessionCount > 0}
					<form method="POST" action="?/signOutOtherSessions" {@attach enhance()}>
						<button type="submit" class="btn btn-ghost btn-sm">
							Sign out {data.otherSessionCount} other
							{data.otherSessionCount === 1 ? 'session' : 'sessions'}
						</button>
					</form>
				{/if}
				<form method="POST" action="/auth/logout">
					<button type="submit" class="btn btn-soft btn-sm">Sign out</button>
				</form>
			</div>
		{/if}
	</div>

	{#if form?.signedOutOthers}
		<div role="status" class="alert text-sm alert-success">
			<span>Signed out all other active sessions.</span>
		</div>
	{/if}

	{#if form?.error}
		<div role="alert" class="alert text-sm alert-error">
			<span>{form.error}</span>
		</div>
	{/if}

	<section class="flex flex-col gap-3 surface-card">
		<h2 id="timezone-heading" class="text-lg font-semibold">Timezone &amp; Day Rollover</h2>
		<p id="timezone-help" class="text-xs text-base-content/70">
			Controls day boundaries for Today, nightly outcome rollovers, and API queries. Hours before
			the rollover time still count as the previous day.
		</p>
		<form
			method="POST"
			action="?/setTimeZone"
			aria-labelledby="timezone-heading"
			{@attach enhance(() => {
				savingTimeZone = true;
				return async ({ update }) => {
					try {
						await update({ reset: false });
					} finally {
						savingTimeZone = false;
					}
				};
			})}
			class="flex flex-col gap-3"
		>
			<div class="flex flex-wrap items-end gap-3">
				<div class="flex min-w-48 flex-1 flex-col gap-1">
					<label for="timezone-input" class="text-sm font-medium">IANA Timezone</label>
					<input
						id="timezone-input"
						type="text"
						name="timeZone"
						list="iana-timezones"
						bind:value={timeZoneInput}
						aria-describedby="timezone-help"
						autocorrect="off"
						autocapitalize="none"
						spellcheck="false"
						enterkeyhint="done"
						class="input w-full"
						required
					/>
					<datalist id="iana-timezones">
						{#each supportedTimeZones as zone (zone)}
							<option value={zone}></option>
						{/each}
					</datalist>
				</div>
				<div class="flex flex-col gap-1">
					<label for="day-start-select" class="text-sm font-medium">Day starts at</label>
					<select
						id="day-start-select"
						name="dayStartHour"
						bind:value={dayStartHourInput}
						aria-describedby="timezone-help"
						class="select"
					>
						{#each dayStartHourOptions as opt (opt.value)}
							<option value={opt.value}>{opt.label}</option>
						{/each}
					</select>
				</div>
				<button type="submit" class="btn btn-primary" disabled={savingTimeZone}>
					{savingTimeZone ? 'Saving…' : 'Save'}
				</button>
			</div>
			{#if browserTimeZone && browserTimeZone !== timeZoneInput}
				<div>
					<button
						type="button"
						class="btn btn-ghost btn-xs"
						onclick={() => {
							if (browserTimeZone) timeZoneInput = browserTimeZone;
						}}
					>
						Use browser timezone ({browserTimeZone})
					</button>
				</div>
			{/if}
		</form>
		{#if form?.savedTimeZone}
			<p role="status" class="text-xs text-success">
				Saved <span class="font-mono">{form.savedTimeZone}</span> · day starts at
				{dayStartHourOptions[form.savedDayStartHour ?? 0]?.label}.
			</p>
		{/if}
	</section>

	<section class="flex flex-col gap-4 surface-card">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<h2 id="tokens-heading" class="text-lg font-semibold">API Tokens</h2>
			<div class="flex flex-wrap items-center gap-3 text-xs">
				<a
					href="/api/v1/docs"
					target="_blank"
					rel="noopener"
					class="text-primary underline-offset-2 hover:underline"
				>
					API Docs<span class="sr-only">(opens in new tab)</span>
				</a>
				<a
					href="/api/v1/openapi.json"
					target="_blank"
					rel="noopener"
					class="text-primary underline-offset-2 hover:underline"
				>
					OpenAPI 3.1<span class="sr-only">(opens in new tab)</span>
				</a>
				<a
					href="/llms.txt"
					target="_blank"
					rel="noopener"
					class="text-primary underline-offset-2 hover:underline"
				>
					llms.txt<span class="sr-only">(opens in new tab)</span>
				</a>
				<a
					href="/SKILL.md"
					target="_blank"
					rel="noopener"
					class="text-primary underline-offset-2 hover:underline"
				>
					SKILL.md<span class="sr-only">(opens in new tab)</span>
				</a>
			</div>
		</div>

		{#if form?.createdToken}
			<div role="status" class="alert flex flex-col items-start gap-2 text-sm alert-success">
				<span>Copy this token now — it will not be shown again:</span>
				<div class="flex w-full items-center gap-2">
					<code
						class="flex-1 overflow-x-auto rounded bg-base-100 px-2 py-1 text-xs text-base-content select-all"
					>
						{form.createdToken.token}
					</code>
					<button
						type="button"
						class="btn btn-xs"
						onclick={() => copyToken(form.createdToken.token)}
					>
						{copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy'}
					</button>
				</div>
			</div>
		{/if}

		<form
			method="POST"
			action="?/createToken"
			aria-labelledby="tokens-heading"
			{@attach enhance(() => {
				creatingToken = true;
				return async ({ result, update }) => {
					try {
						await update();
						if (result.type === 'success') {
							selectedScopes = ['today:read'];
						}
					} finally {
						creatingToken = false;
					}
				};
			})}
			class="flex flex-col gap-3"
		>
			<div class="flex flex-wrap gap-3">
				<div class="flex min-w-48 flex-1 flex-col gap-1">
					<label for="token-name-input" class="text-sm font-medium">Token name</label>
					<input
						id="token-name-input"
						type="text"
						name="name"
						placeholder="e.g. Raycast, Status Bar, Cron Script"
						enterkeyhint="done"
						class="input w-full"
						required
						maxlength="80"
					/>
				</div>
				<div class="flex flex-col gap-1">
					<label for="token-expiry-select" class="text-sm font-medium">Expiration</label>
					<select id="token-expiry-select" name="expiresInDays" class="select">
						<option value="">Never</option>
						<option value="30">30 days</option>
						<option value="90">90 days</option>
						<option value="365">1 year</option>
					</select>
				</div>
			</div>
			<div class="flex flex-wrap items-center gap-1.5">
				<span class="mr-1 text-xs text-base-content/60">Presets:</span>
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					onclick={() => {
						selectedScopes = [
							'today:read',
							'goals:read',
							'intentions:read',
							'focus:read',
							'outcomes:read',
							'journey:read',
							'settings:read'
						];
					}}
				>
					Read-only
				</button>
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					onclick={() => {
						selectedScopes = [
							'today:read',
							'goals:read',
							'intentions:read',
							'intentions:write',
							'focus:read',
							'focus:write'
						];
					}}
				>
					Raycast / Alfred
				</button>
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					onclick={() => {
						selectedScopes = [...data.availableScopes];
					}}
				>
					Full access
				</button>
			</div>
			<fieldset class="flex flex-wrap gap-2">
				<legend class="mb-1 text-xs font-semibold text-base-content/70">Scopes</legend>
				{#each data.availableScopes as scope (scope)}
					<label class="label cursor-pointer gap-1.5 px-2 py-1">
						<input
							type="checkbox"
							name="scopes"
							value={scope}
							bind:group={selectedScopes}
							class="checkbox checkbox-xs"
						/>
						<span class="label-text font-mono text-xs">{scope}</span>
					</label>
				{/each}
			</fieldset>
			<div>
				<button type="submit" class="btn btn-primary btn-sm" disabled={creatingToken}>
					{creatingToken ? 'Creating…' : 'Create token'}
				</button>
			</div>
		</form>

		<div class="border-t border-base-300/70 pt-4">
			{#if data.tokens.length > 0}
				<ul class="flex flex-col gap-2">
					{#each data.tokens as token (token.id)}
						<li
							class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-base-200/50 px-3.5 py-2.5 text-sm"
						>
							<div class="flex min-w-0 flex-col gap-0.5 break-words">
								<div class="font-medium">
									{token.name}
									<code class="ml-1 text-xs text-base-content/60">{token.tokenPrefix}…</code>
								</div>
								<div class="font-mono text-xs text-base-content/60">
									{token.scopes.join(', ')}
								</div>
								<div class="text-xs text-base-content/50">
									Created {formatTimestamp(token.createdAt)} · Last used{' '}{formatTimestamp(
										token.lastUsedAt
									)}{#if token.expiresAt !== null}
										· Expires {formatTimestamp(token.expiresAt)}{#if token.expiresAt <= Date.now()}
											<span class="ml-1 badge badge-xs badge-error">Expired</span>
										{/if}
									{/if}
								</div>
							</div>
							<form method="POST" action="?/revokeToken" {@attach enhance()}>
								<input type="hidden" name="tokenId" value={token.id} />
								<button type="submit" class="btn btn-ghost text-error btn-xs">Revoke</button>
							</form>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-xs text-base-content/60">
					No personal API tokens yet. Create one above to access <code>/api/v1/*</code>.
				</p>
			{/if}
		</div>
	</section>

	<section class="flex flex-col gap-3 surface-card">
		<h2 id="backup-heading" class="text-lg font-semibold">Data &amp; Backup</h2>
		<p class="text-sm text-base-content/70">
			Download a portable JSON backup of your goals, goal logs, intentions, outcomes, verdicts,
			priorities, focus sessions, and timezone settings. Sessions, API tokens, and OAuth account
			links are excluded.
		</p>
		<div>
			<a href="/settings/export" download class="btn btn-soft btn-sm">Download JSON backup</a>
		</div>
	</section>

	<p class="pt-1 text-center font-mono text-xs text-base-content/40">
		Someplice v{data.appVersion}
	</p>
</div>
