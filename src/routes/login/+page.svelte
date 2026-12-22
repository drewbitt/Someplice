<script lang="ts">
	let { data } = $props();
</script>

<svelte:head>
	<title>Sign in — Someplice</title>
</svelte:head>

<div class="mx-auto mt-16 max-w-md">
	<div class="card border border-base-300 bg-base-100 shadow-sm">
		<div class="card-body gap-4">
			<h1 class="card-title text-2xl">Sign in to Someplice</h1>
			<p class="text-sm text-base-content/70">
				Sign in with your OpenID Connect identity provider to access your goals, intentions, and
				focus sessions.
			</p>

			{#if data.errorMessage}
				<div role="alert" class="alert text-sm alert-error">
					<span>{data.errorMessage}</span>
				</div>
			{/if}

			{#if data.oidcEnabled}
				<a
					href={`/auth/oidc/login?next=${encodeURIComponent(data.next)}`}
					class="btn w-full btn-primary"
					data-sveltekit-reload
				>
					Continue with SSO
				</a>
			{:else}
				<div role="alert" class="alert text-sm alert-warning">
					<span>
						OIDC is not configured. Set <code>SOMEPLICE_OIDC_ISSUER</code> and
						<code>SOMEPLICE_OIDC_CLIENT_ID</code>, or set <code>SOMEPLICE_AUTH_MODE=none</code>.
					</span>
				</div>
			{/if}
		</div>
	</div>
</div>
