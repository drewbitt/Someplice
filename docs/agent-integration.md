# Agent & Companion Integration

Someplice serves an OpenAPI 3.1 REST API at `/api/v1/*` for agents, scripts, and desktop launchers.

Spec and `SKILL.md` are generated from the server's Zod routes, so schemas don't drift and agents can load only the spec or skill on demand, then call several endpoints in one typed script instead of loading dozens of MCP tool definitions. `curl`, typed `fetch`, Executor.sh, Raycast, and Alfred share this one contract (an MCP wrapper can proxy `openapi.json` without server changes).

## Discovery (public, even in OIDC mode)

URLs use `SOMEPLICE_PUBLIC_ORIGIN`, then `ORIGIN`, then the request origin:

| URL | Purpose |
| --- | --- |
| `/llms.txt` | Concise domain model, rollover rules, and doc links |
| `/SKILL.md` | Agent Skill with endpoint/scope table generated from API v1 |
| `/api/v1/openapi.json` | OpenAPI 3.1 schemas, `operationId`s, error shapes, and `x-scopes` |
| `/api/v1/docs` | Interactive Scalar API reference (cURL default, Bearer auth) |

## Token and authentication

In `/settings` → **API Tokens**, choose **Read-only**, **Raycast / Alfred**, or **Full access** and send the `spl_...` token as `Authorization: Bearer $TOKEN`. Use HTTPS on untrusted networks and the narrowest preset that fits.

## Executor.sh and code-mode agents

```bash
executor add openapi someplice https://someplice.example/api/v1/openapi.json \
  --header "Authorization: Bearer $SOMEPLICE_TOKEN"
```

Or install `https://someplice.example/SKILL.md` in a coding agent, set `SOMEPLICE_URL` and `SOMEPLICE_TOKEN`, and script against `/api/v1/*` (skip batch writes while a review is outstanding if the user must review first):

```ts
const base = process.env.SOMEPLICE_URL!;
const headers = { Authorization: `Bearer ${process.env.SOMEPLICE_TOKEN}`, 'Content-Type': 'application/json' };
const today = await fetch(`${base}/api/v1/today`, { headers }).then((r) => r.json());
if (!today.hasOutstandingReview) {
  await fetch(`${base}/api/v1/intentions/batch`, {
    method: 'POST', headers, body: JSON.stringify({ text: '1) Finish API docs\n2a) Evening run' })
  });
}
```

## Companions and backups

Companions talk only to `/api/v1/*` with the **Raycast / Alfred** scope preset: [Raycast](../integrations/raycast/README.md) (Today, Quick Add, Focus Timer, Menu Bar) and [Alfred 5](../integrations/alfred/README.md) (Python stdlib keywords `sp`, `spa`, `spd`, `spf`).

- **Browser backup**: `/settings` → **Data & Backup** (`GET /settings/export`, cookie session).
- **API backup**: `GET /api/v1/export` with `export:read` scope.

Exports contain goals/logs, intentions, drafts, outcomes/verdicts, priorities, focus sessions, timer preferences, and day settings. Sessions, API tokens, and OAuth links are never exported.
