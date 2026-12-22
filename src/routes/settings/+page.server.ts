import { error, fail } from '@sveltejs/kit';
import { getDb } from '#lib/db/db.js';
import { getConfiguredTimeZone, isValidTimeZone, setUserSetting } from '#lib/db/queries.js';
import {
	API_SCOPES,
	createApiToken,
	listApiTokens,
	revokeApiToken,
	type ApiScope
} from '#lib/server/auth/api-token.js';
import { invalidateOtherUserSessions } from '#lib/server/auth/session.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.user) {
		error(401, 'Authentication required');
	}
	const db = getDb();
	const now = Date.now();
	const [timeZone, tokens, activeSessions] = await Promise.all([
		getConfiguredTimeZone(db, locals.user.id),
		listApiTokens(db, locals.user.id),
		locals.sessionId
			? db
					.selectFrom('sessions')
					.select('id')
					.where('userId', '=', locals.user.id)
					.where('expiresAt', '>', now)
					.where('id', '!=', locals.sessionId)
					.execute()
			: Promise.resolve([])
	]);
	return {
		user: locals.user,
		authMode: locals.authMode,
		timeZone,
		tokens,
		otherSessionCount: activeSessions.length,
		availableScopes: [...API_SCOPES]
	};
};

function formText(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value.trim() : '';
}

export const actions: Actions = {
	setTimeZone: async ({ request, locals }) => {
		if (!locals.user) return fail(401, { error: 'Authentication required.' });
		const formData = await request.formData();
		const timeZone = formText(formData, 'timeZone');
		if (!isValidTimeZone(timeZone)) {
			return fail(400, { error: `"${timeZone}" is not a valid IANA timezone.` });
		}
		await setUserSetting(getDb(), locals.user.id, 'timezone', timeZone);
		return { savedTimeZone: timeZone };
	},
	createToken: async ({ request, locals }) => {
		if (!locals.user) return fail(401, { error: 'Authentication required.' });
		const formData = await request.formData();
		const name = formText(formData, 'name');
		const validScopes = formData
			.getAll('scopes')
			.filter(
				(s): s is ApiScope => typeof s === 'string' && (API_SCOPES as readonly string[]).includes(s)
			);
		if (!name || name.length > 80) {
			return fail(400, { error: 'Token name must be between 1 and 80 characters.' });
		}
		if (validScopes.length === 0) {
			return fail(400, { error: 'Select at least one API scope.' });
		}
		const created = await createApiToken(getDb(), locals.user.id, {
			name,
			scopes: validScopes
		});
		return { createdToken: created };
	},
	revokeToken: async ({ request, locals }) => {
		if (!locals.user) return fail(401, { error: 'Authentication required.' });
		const formData = await request.formData();
		const tokenId = formText(formData, 'tokenId');
		if (!tokenId) return fail(400, { error: 'Missing token ID.' });
		await revokeApiToken(getDb(), locals.user.id, tokenId);
		return { revoked: tokenId };
	},
	signOutOtherSessions: async ({ locals }) => {
		if (!locals.user || !locals.sessionId) {
			return fail(401, { error: 'Active session required.' });
		}
		await invalidateOtherUserSessions(getDb(), locals.user.id, locals.sessionId);
		return { signedOutOthers: true };
	}
};
