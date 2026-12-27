import { Cron, scheduledJobs } from 'croner';
import { sql } from 'kysely';
import { getDb } from './db';
import { pruneExpiredSessions } from '../server/auth/session';
import { cronLogger } from '../utils/logger';

const jobName = 'maintenanceCron';

export function stopCronJobs() {
	scheduledJobs.find((job) => job.name === jobName)?.stop();
}

export function createCronJobs() {
	// Avoid duplicate jobs after hot reload.
	const existingJob = scheduledJobs.find((j) => j.name === jobName);
	if (existingJob) {
		return;
	}

	// Prune expired sessions and refresh SQLite planner statistics hourly.
	new Cron(
		'0 * * * *',
		{ name: jobName, catch: (error) => cronLogger.error('maintenanceCron: job failed', error) },
		async () => {
			await runMaintenance();
		}
	);
	process.once('sveltekit:shutdown', stopCronJobs);
}

export async function runMaintenance(now: Date = new Date()) {
	cronLogger.info('Running hourly maintenance');

	const db = getDb();
	await pruneExpiredSessions(db, now.getTime());
	try {
		await sql`PRAGMA optimize`.execute(db);
	} catch {
		// Best-effort periodic planner stats maintenance.
	}
}
