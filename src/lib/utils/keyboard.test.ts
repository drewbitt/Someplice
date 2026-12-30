import { afterEach, expect, it, vi } from 'vite-plus/test';
import { hasOpenModal, isComposingEvent, isEditableTarget, isPlainKey } from './keyboard.js';

afterEach(() => {
	vi.unstubAllGlobals();
});

it('detects IME composition events', () => {
	expect(isComposingEvent({ isComposing: true, keyCode: 13 } as KeyboardEvent)).toBe(true);
	expect(isComposingEvent({ isComposing: false, keyCode: 229 } as KeyboardEvent)).toBe(true);
	expect(isComposingEvent({ isComposing: false, keyCode: 13 } as KeyboardEvent)).toBe(false);
});

it('identifies plain keys without ctrl/meta/alt modifiers', () => {
	expect(isPlainKey({ ctrlKey: false, metaKey: false, altKey: false } as KeyboardEvent)).toBe(true);
	expect(isPlainKey({ ctrlKey: true, metaKey: false, altKey: false } as KeyboardEvent)).toBe(false);
	expect(isPlainKey({ ctrlKey: false, metaKey: true, altKey: false } as KeyboardEvent)).toBe(false);
	expect(isPlainKey({ ctrlKey: false, metaKey: false, altKey: true } as KeyboardEvent)).toBe(false);
});

it('identifies editable targets and open dialogs when DOM globals exist', () => {
	class FakeHTMLElement {
		tagName: string;
		isContentEditable: boolean;
		inDialog: boolean;
		constructor(tagName: string, isContentEditable = false, inDialog = false) {
			this.tagName = tagName;
			this.isContentEditable = isContentEditable;
			this.inDialog = inDialog;
		}
		closest(selector: string) {
			return selector === 'dialog[open]' && this.inDialog ? {} : null;
		}
	}
	vi.stubGlobal('HTMLElement', FakeHTMLElement);
	vi.stubGlobal('document', { querySelector: () => null });

	expect(isEditableTarget(new FakeHTMLElement('INPUT') as unknown as EventTarget)).toBe(true);
	expect(isEditableTarget(new FakeHTMLElement('TEXTAREA') as unknown as EventTarget)).toBe(true);
	expect(isEditableTarget(new FakeHTMLElement('SELECT') as unknown as EventTarget)).toBe(true);
	expect(isEditableTarget(new FakeHTMLElement('DIV', true) as unknown as EventTarget)).toBe(true);
	expect(isEditableTarget(new FakeHTMLElement('BUTTON') as unknown as EventTarget)).toBe(false);
	expect(isEditableTarget(null)).toBe(false);

	expect(hasOpenModal(new FakeHTMLElement('BUTTON', false, true) as unknown as EventTarget)).toBe(
		true
	);
	expect(hasOpenModal(new FakeHTMLElement('BUTTON') as unknown as EventTarget)).toBe(false);
	vi.stubGlobal('document', { querySelector: () => ({}) });
	expect(hasOpenModal()).toBe(true);
});
