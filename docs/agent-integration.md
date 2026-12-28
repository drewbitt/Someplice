# Agent & Companion Integration Guide

Someplice exposes an **OpenAPI 3.1–first** REST API (`/api/v1/*`) designed for agents, scripts, and desktop launchers without maintaining a separate custom CLI or a heavy MCP server.

## Why OpenAPI 3.1 + Code Mode / Executor.sh?

1. **Zero schema drift**: `/api/v1/openapi.json` is generated directly from the Zod route schemas powering the server.
2. **Low token overhead**: Coding agents using **Code Mode** (e.g., Opencode) or **Executor.sh** can load the OpenAPI spec or `SKILL.md` on demand and call multiple endpoints in a single typed script instead of keeping dozens of MCP tool definitions resident in context.
3. **No custom CLI to maintain**: `curl`, typed `fetch`, Executor.sh, Raycast, and Alfred all consume the same REST contract. If you ever want an MCP wrapper later, a thin OpenAPI-to-MCP adapter can sit in front of `/api/v1/openapi.json` with no server changes.

## Discovery Endpoints

All discovery endpoints are public (even in OIDC multi-user mode) and use the instance's configured `ORIGIN` / `SOMEPLICE_PUBLIC_ORIGIN`:

| URL | Purpose |
| --- | --- |
| `/llms.txt` | Concise domain model, rollover rules, and links to OpenAPI 3.1 / `SKILL.md` |
| `/SKILL.md` | Ready-to-install Agent Skill with an endpoint/scope table auto-generated from API v1 |
| `/api/v1/openapi.json` | OpenAPI 3.1 spec with reusable `$ref` schemas, `operationId`s, error schemas, examples, and `x-scopes` |
| `/api/v1/docs` | Interactive Scalar API reference (cURL default, Bearer auth pre-selected) |

## Creating a Token

Open **`/settings`**, pick a preset (**Read-only**, **Raycast / Alfred**, or **Full access**), and copy the generated `spl_...` Bearer token. Pass it as:

```
Authorization: Bearer spl_...
```

## Executor.sh

Register your Someplice instance directly from its OpenAPI 3.1 spec:

```bash
executor add openapi someplice https://someplice.example/api/v1/openapi.json \
  --header "Authorization: Bearer $SOMEPLICE_TOKEN"
```

## Opencode / Code Mode

Install the skill directly from your running instance (`https://someplice.example/SKILL.md`), set `SOMEPLICE_URL` and `SOMEPLICE_TOKEN` in your environment, and let the agent script against `/api/v1/*`:

```ts
const base = process.env.SOMEPLICE_URL!;
const headers = {
  Authorization: `Bearer ${process.env.SOMEPLICE_TOKEN}`,
  'Content-Type': 'application/json'
};

const today = await fetch(`${base}/api/v1/today`, { headers }).then((r) => r.json());
if (!today.hasOutstandingReview) {
  await fetch(`${base}/api/v1/intentions/batch`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text: '1) Finish API docs\n2a) Evening run' })
  });
}
```

## Desktop Companions (Local Install)

Both companions live under `integrations/` and talk exclusively to `/api/v1/*` with the **Raycast / Alfred** scope preset (`today:read`, `goals:read`, `intentions:read`, `intentions:write`, `focus:read`, `focus:write`):

- **Raycast extension**: [`integrations/raycast/README.md`](../integrations/raycast/README.md) — Today list, Quick Add (shorthand, goal picker, or save as tomorrow draft), Focus Timer, and Menu Bar countdown.
- **Alfred 5 workflow**: [`integrations/alfred/README.md`](../integrations/alfred/README.md) — zero-dependency Python 3 stdlib workflow (`sp`, `spa`, `spd`, `spf`).

## JSON Backups

- **Browser download**: `/settings` → **Data & Backup** → **Download JSON backup** (`GET /settings/export`, cookie-authenticated).
- **Automated backup**: `GET /api/v1/export` with a token holding the `export:read` scope.

Exports include goals, goal logs, intentions, tomorrow drafts, outcomes, verdicts, priorities, focus sessions, timer preferences, and timezone/rollover settings. Sessions, API tokens, and OAuth account links are never exported.
