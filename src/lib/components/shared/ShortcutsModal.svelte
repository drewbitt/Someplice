<script lang="ts">
	import { modalDialog } from '#lib/attachments/modal-dialog.js';

	let { open = $bindable(false) }: { open: boolean } = $props();

	const headingId = $props.id();

	const groups = [
		{
			title: 'Global',
			items: [
				{ keys: ['?'], label: 'Show or hide keyboard shortcuts' },
				{ keys: ['⌘ / Ctrl', 'J'], label: 'Toggle light / dark theme' },
				{ keys: ['g', 't'], label: 'Go to Today' },
				{ keys: ['g', 'f'], label: 'Go to Focus' },
				{ keys: ['g', 'g'], label: 'Go to Goals' },
				{ keys: ['g', 'j'], label: 'Go to Journey' },
				{ keys: ['g', 's'], label: 'Go to Settings' }
			]
		},
		{
			title: 'Today',
			items: [
				{ keys: ['t'], label: 'Start timer or pause / resume Hourglass' },
				{ keys: ['v'], label: 'Show or hide completed intentions' },
				{ keys: ['f'], label: 'Toggle Zen single-column mode' },
				{ keys: ['Shift', 'I'], label: 'Toggle draft for tomorrow' },
				{ keys: ['⌘ / Ctrl', 'Enter'], label: 'Submit intentions or draft editor' }
			]
		},
		{
			title: 'Outcomes Review (verdict button focused)',
			items: [
				{ keys: ['y / e'], label: 'Mark goal enough and focus note' },
				{ keys: ['n'], label: 'Mark goal not enough and focus note' },
				{ keys: ['d'], label: 'Mark goal day off and focus note' },
				{ keys: ['Enter'], label: 'Move to next goal (or Save button)' }
			]
		}
	];
</script>

<dialog
	{@attach modalDialog(() => open, { restoreFocus: true })}
	class="modal"
	closedby="any"
	aria-labelledby={headingId}
	onclose={() => (open = false)}
>
	<div class="modal-box max-w-lg border border-base-300 bg-base-100 shadow-xl">
		<div class="mb-4 flex items-center justify-between gap-2">
			<h2 id={headingId} class="text-lg font-bold">Keyboard shortcuts</h2>
			<form method="dialog">
				<button type="submit" class="btn btn-ghost btn-sm">Close</button>
			</form>
		</div>
		<div class="space-y-5">
			{#each groups as group (group.title)}
				<section>
					<h3 class="mb-2 text-xs font-semibold tracking-wide text-base-content/60 uppercase">
						{group.title}
					</h3>
					<dl class="divide-y divide-base-200 text-sm">
						{#each group.items as item (item.label)}
							<div class="flex items-center justify-between gap-3 py-1.5">
								<dt class="text-base-content/85">{item.label}</dt>
								<dd class="flex shrink-0 items-center gap-1">
									{#each item.keys as key, index (index)}
										{#if index > 0}
											<span class="text-xs text-base-content/50">then</span>
										{/if}
										<kbd class="kbd font-mono kbd-sm">{key}</kbd>
									{/each}
								</dd>
							</div>
						{/each}
					</dl>
				</section>
			{/each}
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button tabindex="-1" aria-hidden="true">close</button>
	</form>
</dialog>
