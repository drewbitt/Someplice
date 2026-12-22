import { createRouterClient, type InferRouterInputs, type InferRouterOutputs } from '@orpc/server';
import type { Context } from './context.js';
import { goal_logs } from './routes/goal_logs.js';
import { goals } from './routes/goals.js';
import { intentions } from './routes/intentions.js';
import { outcomes } from './routes/outcomes.js';
import { priorities } from './routes/priorities.js';
import { settings } from './routes/settings.js';
import { focus } from './routes/focus.js';
import { journey } from './routes/journey.js';
import { v1 } from './routes/v1.js';

export const router = {
	goals,
	intentions,
	goal_logs,
	outcomes,
	priorities,
	settings,
	focus,
	journey
};

export const v1Router = v1;

export type Router = typeof router;
export type RouterInputs = InferRouterInputs<Router>;
export type RouterOutputs = InferRouterOutputs<Router>;

export function createServerClient(context: Context) {
	return createRouterClient(router, { context });
}

export function createV1Client(context: Context) {
	return createRouterClient(v1Router, { context });
}
