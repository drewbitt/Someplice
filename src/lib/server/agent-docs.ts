export function renderLlmsTxt(origin: string): string {
	const base = origin.replace(/\/+$/, '');
	return `# Someplice

> Self-hosted goals, daily intentions, focus timer, and progress review app with a scoped REST API v1 backed by OpenAPI 3.1.

## Domain Model

- **Goals (1–9 active)**: Numbered slots (\`1\`–\`9\`) with title, description, color, optional active **Top Priority**, and archive/restore lifecycle.
- **Daily Intentions**: Actions planned for a calendar day (\`YYYY-MM-DD\` in the user's configured timezone and day-start rollover hour). Uses Intend-style shorthand such as \`1) Ship PR\` or \`2a) Run 5k\`.
- **NotDones**: Unfinished or deferred intentions from the prior 3 days. Repeating closing parens (\`2))\`, \`2)))\`) intentionally indicate consecutive unfinished days.
- **Focus Timer**: Single active Pomodoro, Hourglass, or Break timer per user with optimistic concurrency and daily completion credits.
- **Daily Outcomes & Journey**: End-of-day review marking intentions \`done\`, \`pending\`, or \`not_today\` with per-goal verdicts (\`enough\`, \`not_enough\`, \`day_off\`) and notes.

## Machine-Readable API & Agent Docs

- [OpenAPI 3.1 Specification](${base}/api/v1/openapi.json): Complete schema for every \`/api/v1/*\` endpoint, input/output type, and \`x-scopes\` requirement.
- [Interactive API Reference (Scalar)](${base}/api/v1/docs): Human-readable documentation and request tester.
- [Agent Skill (SKILL.md)](${base}/SKILL.md): Ready-to-install skill instructions for coding agents and assistants.
- [API Markdown Index](${base}/api/v1/llms.txt): Same document served under \`/api/v1/\`.

## Authentication & Scopes

Create a per-user scoped Bearer token (\`spl_...\`) in \`${base}/settings\` and pass \`Authorization: Bearer $SOMEPLICE_TOKEN\`.

Available scopes:
- \`today:read\` — \`GET /api/v1/today\` (JSON or \`Accept: text/plain\`, includes active timer, outstanding review date, and NotDones)
- \`goals:read\` — \`GET /api/v1/goals\`
- \`goals:write\` — \`POST /api/v1/goals\`, \`PATCH /api/v1/goals/{id}\`, \`DELETE /api/v1/goals/{id}\`, \`POST /api/v1/goals/{id}/archive\`, \`POST /api/v1/goals/{id}/restore\`, \`POST /api/v1/goals/reorder\`, \`PUT /api/v1/goals/{id}/priority\`, \`DELETE /api/v1/goals/{id}/priority\`, \`POST /api/v1/goals/{id}/priority/complete\`
- \`intentions:read\` — \`GET /api/v1/intentions\`
- \`intentions:write\` — \`POST /api/v1/intentions\`, \`POST /api/v1/intentions/batch\`, \`PATCH /api/v1/intentions/{id}\`, \`POST /api/v1/intentions/{id}/append\`, \`POST /api/v1/intentions/reorder\`, \`DELETE /api/v1/intentions/{id}\`
- \`focus:read\` — \`GET /api/v1/focus\`
- \`focus:write\` — \`POST /api/v1/focus\`
- \`outcomes:read\` — \`GET /api/v1/outcomes\`
- \`outcomes:write\` — \`PUT /api/v1/outcomes/{date}\`
- \`journey:read\` — \`GET /api/v1/journey\`, \`GET /api/v1/journey/{date}\`
- \`export:read\` — \`GET /api/v1/export\`

(\`GET /api/v1/me\` works with any valid Bearer token.)

## Quick Start

### Executor.sh

\`\`\`bash
executor add openapi someplice ${base}/api/v1/openapi.json \\
  --header "Authorization: Bearer $SOMEPLICE_TOKEN"
\`\`\`

### Code Mode / TypeScript \`fetch\`

\`\`\`ts
const headers = {
  Authorization: \`Bearer \${process.env.SOMEPLICE_TOKEN}\`,
  'Content-Type': 'application/json'
};
const today = await fetch('${base}/api/v1/today', { headers }).then((r) => r.json());
await fetch('${base}/api/v1/intentions/batch', {
  method: 'POST',
  headers,
  body: JSON.stringify({ text: '1) Review PR\\n2a) Run 5k' })
});
\`\`\`

### curl

\`\`\`bash
curl -H "Authorization: Bearer $SOMEPLICE_TOKEN" ${base}/api/v1/today
curl -H "Authorization: Bearer $SOMEPLICE_TOKEN" -H "Accept: text/plain" ${base}/api/v1/today
\`\`\`
`;
}

export function renderSkillMd(origin: string): string {
	const base = origin.replace(/\/+$/, '');
	return `---
name: someplice
description: Manage goals, daily intentions, focus timers, outcome reviews, journey history, and backups in a self-hosted Someplice instance via its OpenAPI 3.1 REST API.
---

# Someplice Agent Skill

Use Someplice's REST API v1 to inspect today's plan, add or complete intentions, run focus timers, record daily reviews, and export backups.

## Environment

- \`SOMEPLICE_URL\`: Base URL of the instance (default: \`${base}\`)
- \`SOMEPLICE_TOKEN\`: Scoped Bearer token (\`spl_...\`) created in \`/settings\`

Always send \`Authorization: Bearer $SOMEPLICE_TOKEN\` on authenticated requests and \`Content-Type: application/json\` on JSON request bodies. Fetch \`$SOMEPLICE_URL/api/v1/openapi.json\` whenever you need exact field schemas.

## Endpoint Cheatsheet

| Task | Request | Scope |
| --- | --- | --- |
| Profile, timezone, scopes | \`GET /api/v1/me\` | any token |
| Today snapshot (goals, intentions, nextAction, timer, outstanding review, NotDones) | \`GET /api/v1/today\` (\`?format=text\` for plain text) | \`today:read\` |
| List goals + active priorities | \`GET /api/v1/goals?active=true\` | \`goals:read\` |
| Create / edit / reorder goals | \`POST /api/v1/goals\`, \`PATCH /api/v1/goals/{id}\`, \`POST /api/v1/goals/reorder\` | \`goals:write\` |
| Archive / restore / delete goal | \`POST /api/v1/goals/{id}/archive\`, \`POST /api/v1/goals/{id}/restore\`, \`DELETE /api/v1/goals/{id}\` | \`goals:write\` |
| Set / complete / clear goal priority | \`PUT /api/v1/goals/{id}/priority\`, \`POST /api/v1/goals/{id}/priority/complete\`, \`DELETE /api/v1/goals/{id}/priority\` | \`goals:write\` |
| List day intentions | \`GET /api/v1/intentions?date=YYYY-MM-DD\` | \`intentions:read\` |
| Add one intention | \`POST /api/v1/intentions\` | \`intentions:write\` |
| Batch-add shorthand or items | \`POST /api/v1/intentions/batch\` | \`intentions:write\` |
| Update / append / reorder / delete intention | \`PATCH /api/v1/intentions/{id}\`, \`POST /api/v1/intentions/{id}/append\`, \`POST /api/v1/intentions/reorder\`, \`DELETE /api/v1/intentions/{id}\` | \`intentions:write\` |
| Focus timer state / control | \`GET /api/v1/focus\`, \`POST /api/v1/focus\` | \`focus:read\` / \`focus:write\` |
| List / save outcome reviews | \`GET /api/v1/outcomes\`, \`PUT /api/v1/outcomes/{date}\` | \`outcomes:read\` / \`outcomes:write\` |
| Journey history | \`GET /api/v1/journey\`, \`GET /api/v1/journey/{date}\` | \`journey:read\` |
| Portable JSON backup | \`GET /api/v1/export\` | \`export:read\` |

## Common Workflows

### 1. Morning Check-In & Batch Shorthand

Read \`GET /api/v1/today\`. If \`hasOutstandingReview\` is \`true\`, surface \`outstandingReviewDate\` so the user can review yesterday first. Review \`notDones\` (repeating \`)\` counts indicate consecutive missed days).

Add multiple intentions in one atomic call using Intend shorthand:

\`\`\`bash
curl -X POST "$SOMEPLICE_URL/api/v1/intentions/batch" \\
  -H "Authorization: Bearer $SOMEPLICE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"text": "1) Ship Milestone 0.8\\n2a) Run 5k"}'
\`\`\`

Or pass structured items: \`{"items": [{"goalOrderNumber": 1, "text": "Ship Milestone 0.8", "subIntentionQualifier": null}]}\`.

### 2. Focus Timer Control

\`\`\`bash
# Start a 25-minute Pomodoro on intention 42
curl -X POST "$SOMEPLICE_URL/api/v1/focus" \\
  -H "Authorization: Bearer $SOMEPLICE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"action": "start", "kind": "pomodoro", "minutes": 25, "intentionId": 42}'

# Control active timer: pause | resume | stop | cancel | adjust (with deltaMinutes)
curl -X POST "$SOMEPLICE_URL/api/v1/focus" \\
  -H "Authorization: Bearer $SOMEPLICE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"action": "pause"}'
\`\`\`

### 3. Evening Outcome Review

\`\`\`bash
curl -X PUT "$SOMEPLICE_URL/api/v1/outcomes/2026-12-27" \\
  -H "Authorization: Bearer $SOMEPLICE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "reviewed": true,
    "statuses": [{"intentionId": 42, "status": "done"}],
    "verdicts": [{"goalId": 1, "verdict": "enough", "note": "Good focus"}]
  }'
\`\`\`

Omit \`verdicts\` to preserve existing verdicts when only updating \`reviewed\` or \`statuses\`.

### 4. JSON Export

\`\`\`bash
curl -H "Authorization: Bearer $SOMEPLICE_TOKEN" "$SOMEPLICE_URL/api/v1/export" > someplice-backup.json
\`\`\`

## Safety Rules

- **Confirm with the user before calling \`DELETE /api/v1/goals/{id}\`**, because deleting a goal permanently cascades to all of its intentions, logs, priorities, and outcome verdicts. Prefer \`POST /api/v1/goals/{id}/archive\` when retiring a goal.
- Never print, commit, or log \`$SOMEPLICE_TOKEN\`.
- Respect least-privilege scopes; if a call returns \`403\`, tell the user which scope to enable in \`/settings\`.
`;
}
