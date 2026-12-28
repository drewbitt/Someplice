import { v1 } from '#lib/orpc/routes/v1.js';

interface EndpointMeta {
	method: string;
	path: string;
	summary: string;
	scope: string;
}

function listV1Endpoints(): EndpointMeta[] {
	const entries: EndpointMeta[] = [];
	for (const proc of Object.values(v1)) {
		const route = (
			proc as unknown as {
				'~orpc'?: {
					route?: {
						method?: string;
						path?: string;
						summary?: string;
						spec?: (op: Record<string, unknown>) => { 'x-scopes'?: string[] };
					};
				};
			}
		)['~orpc']?.route;
		if (!route) continue;
		const method = typeof route.method === 'string' ? route.method.toUpperCase() : 'POST';
		const path = typeof route.path === 'string' ? route.path : '';
		const summary = typeof route.summary === 'string' ? route.summary : '';
		const specFn = route.spec;
		let scope = 'any token';
		if (typeof specFn === 'function') {
			const spec = specFn({});
			if (Array.isArray(spec['x-scopes']) && spec['x-scopes'].length > 0) {
				scope = spec['x-scopes'].map((s) => `\`${s}\``).join(', ');
			}
		}
		entries.push({ method, path: `/api/v1${path}`, summary, scope });
	}
	return entries;
}

export function renderLlmsTxt(origin: string): string {
	const base = origin.replace(/\/+$/, '');
	return `# Someplice

> Self-hosted goals, daily intentions, tomorrow drafts, focus timer, and progress review app with a scoped REST API v1 backed by OpenAPI 3.1.

## Domain Model

- **Goals (1–9 active)**: Numbered slots with title, description, color, optional active Top Priority, and archive/restore lifecycle.
- **Intentions & Tomorrow Drafts**: Daily intentions use Intend shorthand (\`1) Task\`, \`2a) Subtask\`). Drafts (\`/api/v1/drafts\`) have no date and prefill the next empty day — never auto-committed.
- **NotDones**: Unfinished/deferred items from the prior 3 days. Repeating \`)\` (\`2))\`, \`2)))\`) intentionally counts consecutive unfinished days.
- **Day Rollover**: Days roll over in the user's timezone at \`dayStartHour\` (0–11, configured in \`/settings\` or \`/api/v1/settings\`).

## Docs & Spec

- [OpenAPI 3.1 Specification](${base}/api/v1/openapi.json): Source of truth for schemas, \`operationId\`s, error codes, and \`x-scopes\`.
- [Interactive API Reference (Scalar)](${base}/api/v1/docs): Request tester and browsable reference.
- [Agent Skill (SKILL.md)](${base}/SKILL.md): Workflows, shorthand rules, safety guidelines, and generated endpoint table.

## Quick Start (Executor.sh)

\`\`\`bash
executor add openapi someplice ${base}/api/v1/openapi.json \\
  --header "Authorization: Bearer $SOMEPLICE_TOKEN"
\`\`\`
`;
}

export function renderSkillMd(origin: string): string {
	const base = origin.replace(/\/+$/, '');
	const rows = listV1Endpoints()
		.map((ep) => `| \`${ep.method} ${ep.path}\` | ${ep.scope} | ${ep.summary} |`)
		.join('\n');

	return `---
name: someplice
description: Manage goals, daily intentions, tomorrow drafts, focus timers, outcome reviews, journey history, settings, and backups in a self-hosted Someplice instance via its OpenAPI 3.1 REST API.
---

# Someplice Agent Skill

Use Someplice's REST API v1 to inspect today's plan, manage intentions and tomorrow drafts, run focus timers, record daily reviews, update day-start/timezone settings, and export backups.

## Environment

- \`SOMEPLICE_URL\`: Base URL of the instance (default: \`${base}\`)
- \`SOMEPLICE_TOKEN\`: Scoped Bearer token (\`spl_...\`) created in \`/settings\`

Always send \`Authorization: Bearer $SOMEPLICE_TOKEN\` on authenticated requests and \`Content-Type: application/json\` on JSON request bodies. Fetch \`$SOMEPLICE_URL/api/v1/openapi.json\` for exact schemas and error payloads.

## Endpoints (generated from API v1)

| Endpoint | Scope | Summary |
| --- | --- | --- |
${rows}

## Common Workflows

### 1. Morning Check-In & Batch Shorthand

Read \`GET /api/v1/today\` (or pass \`Accept: text/plain\` / \`?format=text\`). Surface \`outstandingReviewDate\` if \`hasOutstandingReview\` is \`true\`. Repeating \`)\` in NotDones indicates consecutive missed days.

\`\`\`bash
curl -X POST "$SOMEPLICE_URL/api/v1/intentions/batch" \\
  -H "Authorization: Bearer $SOMEPLICE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"text": "1) Finish release notes\\n2a) Run 5k"}'
\`\`\`

### 2. Tomorrow Drafts (Prefill-Only Buffer)

Use \`POST /api/v1/drafts\` to append without disturbing existing drafts (including any referencing archived goals). Drafts prefill the Today box when the next day starts empty and never auto-commit.

\`\`\`bash
curl -X POST "$SOMEPLICE_URL/api/v1/drafts" \\
  -H "Authorization: Bearer $SOMEPLICE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"text": "1) Prep demo"}'
\`\`\`

### 3. Focus Timer Control

\`\`\`bash
curl -X POST "$SOMEPLICE_URL/api/v1/focus" \\
  -H "Authorization: Bearer $SOMEPLICE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"action": "start", "kind": "pomodoro", "intentionId": 42}'
\`\`\`

Omit \`minutes\` to respect the user's configured duration preferences. Use \`pause\`, \`resume\`, \`stop\`, \`cancel\`, or \`adjust\` (\`deltaMinutes\`) to control the active timer.

## Safety Rules

- **Confirm with the user before calling \`DELETE /api/v1/goals/{id}\`** — it permanently cascades to intentions, logs, priorities, drafts, and outcome verdicts. Prefer \`POST /api/v1/goals/{id}/archive\`.
- Never print, commit, or log \`$SOMEPLICE_TOKEN\`.
- Respect least-privilege scopes; on \`403\`, tell the user which scope to enable in \`/settings\`.
`;
}
