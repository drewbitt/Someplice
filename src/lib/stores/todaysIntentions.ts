import { PersistedState } from 'runed';

// JSON keeps an empty draft, the literal text "null", and no draft distinct.
export function createTodaysIntentions(
	browser: typeof window | undefined = typeof window === 'undefined' ? undefined : window
) {
	return new PersistedState<string | null>('todaysIntentions', null, { window: browser });
}

export const todaysIntentions = createTodaysIntentions();
