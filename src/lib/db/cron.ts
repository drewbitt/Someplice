import { Cron, scheduledJobs } from 'croner';
import { sql } from 'kysely';
import { getDb } from './db';
import { defaultTimeZone, isValidTimeZone } from './queries';
import { pruneExpiredSessions } from '../server/auth/session';
import { cronLogger } from '../utils/logger';

const jobName = 'outcomeCron';

export function stopCronJobs() {
	scheduledJobs.find((job) => job.name === jobName)?.stop();
}

export function createCronJobs() {
	// Avoid duplicate jobs after hot reload.
	const existingJob = scheduledJobs.find((j) => j.name === jobName);
	if (existingJob) {
		return;
	}

	// Retry past-day repairs hourly; each user's zone owns their day boundaries.
	new Cron(
		'0 * * * *',
		{ name: jobName, catch: (error) => cronLogger.error('outcomeCron: job failed', error) },
		async () => {
			await checkMissingOutcomes();
		}
	);
	process.once('sveltekit:shutdown', stopCronJobs);
}

export async function checkMissingOutcomes(now: Date = new Date()) {
	cronLogger.info('Checking for missing past-day outcomes');

	const db = getDb();
	await pruneExpiredSessions(db, now.getTime());
	try {
		await sql`PRAGMA optimize`.execute(db);
	} catch {
		// Best-effort periodic planner stats maintenance.
	}

	const userRows = await db.selectFrom('intentions').select('userId').distinct().execute();
	if (userRows.length === 0) {
		cronLogger.info('No missing outcome links');
		return;
	}

	// Batch-load all user timezone overrides in one query instead of per-user lookups.
	const tzRows = await db
		.selectFrom('user_settings')
		.select(['userId', 'value'])
		.where('key', '=', 'timezone')
		.execute();
	const tzByUser = new Map(tzRows.map((row) => [row.userId, row.value]));
	const fallbackZone = defaultTimeZone();
	const instant = Temporal.Instant.fromEpochMilliseconds(now.getTime());

	let totalLinks = 0n;
	for (const { userId } of userRows) {
		// Backfill only past days in this user's timezone; a stale link to another day does not count.
		const stored = tzByUser.get(userId);
		const zone = stored && isValidTimeZone(stored) ? stored : fallbackZone;
		const today = instant.toZonedDateTimeISO(zone).toPlainDate().toString();
		await db.transaction().execute(async (trx) => {
			const day = sql<string>`DATE("intentions"."date")`;
			await trx
				.insertInto('outcomes')
				.columns(['userId', 'date', 'reviewed'])
				.expression(
					trx
						.selectFrom('intentions')
						.leftJoin('outcomes', (join) =>
							join
								.onRef('outcomes.userId', '=', 'intentions.userId')
								.onRef('outcomes.date', '=', day)
						)
						.select(['intentions.userId', day.as('date'), sql.lit(0).as('reviewed')])
						.distinct()
						.where('intentions.userId', '=', userId)
						.where(day, '<', today)
						.where('outcomes.id', 'is', null)
				)
				.execute();

			const links = await trx
				.insertInto('outcomes_intentions')
				.columns(['outcomeId', 'intentionId'])
				.expression(
					trx
						.selectFrom('intentions')
						.innerJoin('outcomes', (join) =>
							join
								.onRef('outcomes.userId', '=', 'intentions.userId')
								.onRef('outcomes.date', '=', day)
						)
						.leftJoin('outcomes_intentions as link', (join) =>
							join
								.onRef('link.outcomeId', '=', 'outcomes.id')
								.onRef('link.intentionId', '=', 'intentions.id')
						)
						.select((eb) => [
							eb.ref('outcomes.id').$notNull().as('outcomeId'),
							eb.ref('intentions.id').$notNull().as('intentionId')
						])
						.where('intentions.userId', '=', userId)
						.where(day, '<', today)
						.where('link.intentionId', 'is', null)
				)
				.executeTakeFirst();

			totalLinks += links.numInsertedOrUpdatedRows ?? 0n;
		});
	}

	if (totalLinks === 0n) {
		cronLogger.info('No missing outcome links');
	}
}
