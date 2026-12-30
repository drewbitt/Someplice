export function isComposingEvent(event: KeyboardEvent): boolean {
	return event.isComposing || event.keyCode === 229;
}

export function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function hasOpenModal(target?: EventTarget | null): boolean {
	if (target instanceof HTMLElement && target.closest('dialog[open]')) return true;
	return typeof document !== 'undefined' && Boolean(document.querySelector('dialog[open]'));
}

export function isPlainKey(event: KeyboardEvent): boolean {
	return !event.ctrlKey && !event.metaKey && !event.altKey;
}
