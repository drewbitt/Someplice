import type { Selectable } from 'kysely';
import type { OutcomeVerdicts, Priorities } from '#lib/types/data.js';
import type { z } from 'zod';
import type { GoalLogSchema } from './routes/goal_logs.js';
import type { GoalSchema } from './routes/goals.js';
import type { IntentionsSchema } from './routes/intentions.js';
import type { OutcomeSchema, VerdictSchema } from './routes/outcomes.js';

export type Goal = z.infer<typeof GoalSchema>;
export type Intention = z.infer<typeof IntentionsSchema>;
export type IntentionStatus = Intention['status'];
export type GoalLog = z.infer<typeof GoalLogSchema>;
export type Outcome = z.infer<typeof OutcomeSchema>;
export type VerdictValue = z.infer<typeof VerdictSchema>['verdict'];
export type OutcomeVerdict = Selectable<OutcomeVerdicts>;
export type Priority = Selectable<Priorities>;
