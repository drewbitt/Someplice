import type { HandleClientError } from '@sveltejs/kit/hooks';
import { createSessionId } from '#lib/focus.js';
import { appLogger } from '#lib/utils/app-logger.js';

export const handleError: HandleClientError = ({ error, event }) => {
	const errorId = createSessionId();

	appLogger.error(`Error ID: ${errorId}`, error, event);

	return {
		message: 'Whoops!',
		errorId
	};
};
