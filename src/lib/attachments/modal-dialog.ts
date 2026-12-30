import type { Attachment } from 'svelte/attachments';

/**
 * Syncs a native `<dialog>` element's top-layer modal state with a reactive
 * boolean getter using Svelte 5 attachments (`{@attach modalDialog(() => open)}`).
 */
export function modalDialog(
	isOpen: () => boolean,
	options?: { restoreFocus?: boolean }
): Attachment<HTMLDialogElement> {
	let returnFocus: HTMLElement | null = null;
	let wasOpen = false;

	const restore = () => {
		const el = returnFocus;
		returnFocus = null;
		if (el?.isConnected) requestAnimationFrame(() => el.focus());
	};

	return (dialog) => {
		if (isOpen()) {
			if (dialog.isConnected && !dialog.open) {
				if (options?.restoreFocus) {
					returnFocus = document.activeElement as HTMLElement | null;
				}
				dialog.showModal();
			}
			wasOpen = true;
		}

		return () => {
			if (dialog.open) dialog.close();
			if (wasOpen) {
				wasOpen = false;
				if (options?.restoreFocus) restore();
			}
		};
	};
}
