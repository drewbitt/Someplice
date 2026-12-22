import { json } from '@sveltejs/kit';
import { API_HEADERS, CreateGoalBody, withApiAuth } from '#lib/server/api/v1.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	withApiAuth(event, { scope: 'goals:read' }, async ({ caller }) => {
		const activeParam = event.url.searchParams.get('active');
		const active = activeParam === 'false' || activeParam === '0' ? 0 : 1;

		const [goals, priorities] = await Promise.all([
			caller.goals.list(active),
			caller.priorities.list({ activeOnly: true })
		]);
		const priorityByGoalId = new Map(priorities.map((p) => [p.goalId, p]));
		return json(
			{
				goals: goals.map((goal) => ({
					...goal,
					priority: goal.id === null ? null : (priorityByGoalId.get(goal.id) ?? null)
				}))
			},
			{ headers: API_HEADERS }
		);
	});

export const POST: RequestHandler = (event) =>
	withApiAuth(event, { scope: 'goals:write', body: CreateGoalBody }, async ({ caller, body }) => {
		const created = await caller.goals.add({
			active: 1,
			title: body.title,
			description: body.description,
			color: body.color
		});
		return json({ id: created.id }, { status: 201, headers: API_HEADERS });
	});
