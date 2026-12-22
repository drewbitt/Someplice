import { authed } from '#lib/orpc/base.js';
import { getDb } from '#lib/db/db.js';
import { z } from 'zod';

export const GoalLogSchema = z.object({
	id: z.number().nullable(),
	goalId: z.number(),
	type: z.enum(['start', 'end', 'reorder']),
	date: z.string(),
	orderNumber: z.number().nullable()
});

export const goal_logs = {
	/**
	 * Get all goal logs for a goal owned by the current user.
	 */
	getAllForGoal: authed.input(z.number()).handler(async ({ context, input }) => {
		await getDb()
			.selectFrom('goals')
			.select(['id'])
			.where('id', '=', input)
			.where('userId', '=', context.user.id)
			.executeTakeFirstOrThrow();

		return await getDb().selectFrom('goal_logs').selectAll().where('goalId', '=', input).execute();
	}),
	/**
	 * Get all goal logs for the current user's goals.
	 */
	getAll: authed.handler(async ({ context }) => {
		return await getDb()
			.selectFrom('goal_logs')
			.innerJoin('goals', 'goals.id', 'goal_logs.goalId')
			.select([
				'goal_logs.id',
				'goal_logs.goalId',
				'goal_logs.orderNumber',
				'goal_logs.type',
				'goal_logs.date'
			])
			.where('goals.userId', '=', context.user.id)
			.execute();
	})
};
