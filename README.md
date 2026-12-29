# Someplice

<img src="src/lib/assets/someplice-compressed-logo-2023-01-21-no-padding.svg" alt="Someplice logo" width="80" />

A minimalist, self-hosted app for daily intentions, focus timers, and outcome reviews—built around a simple daily loop instead of endless backlogs.

## Why Someplice

- **Goals before tasks.** Keep up to 9 active goals with a top priority each; every daily intention ties back to a goal using fast shorthand (`1) Ship release`, `2a) Run 5k`).
- **One day at a time.** Set intentions for today (or draft tomorrow's), work through them with built-in [Pomodoro and Hourglass timers](docs/focus-timer.md), then review the day with goal verdicts and a `NotDones` list that surfaces unfinished items without auto-cluttering tomorrow.
- **Zero external services.** Everything lives in one SQLite file with automatic migrations and portable JSON backups.
- **Single-user or OIDC.** Run locally with zero setup, or enable multi-user OpenID Connect (Pocket ID, Authelia, Authentik, Keycloak, etc.).
- **OpenAPI 3.1 first.** Scoped Bearer tokens, `/llms.txt`, `/SKILL.md`, and local [Raycast](integrations/raycast/README.md) and [Alfred 5](integrations/alfred/README.md) companions—see [docs/agent-integration.md](docs/agent-integration.md).

## Quick start

Published Docker images support `amd64` and `arm64`:

```bash
docker run -d --name someplice --restart unless-stopped --stop-timeout 35 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -v someplice-data:/app/data -p 127.0.0.1:3000:3000 ghcr.io/drewbitt/someplice
```

Open <http://localhost:3000>. All data lives in `/app/data/db.sqlite` (bind mounts must be writable by UID/GID 1000). To build locally, run `docker build -t someplice .` and substitute `someplice` above.

## Configuration

Pass environment variables with `docker run -e`. Auth defaults to single-user (`none`) unless both `SOMEPLICE_OIDC_ISSUER` and `SOMEPLICE_OIDC_CLIENT_ID` are set—keep single-user instances local or behind an authenticated reverse proxy. See [.env.example](.env.example) for all options and edge cases.

| Variable | Purpose |
| --- | --- |
| `DATABASE_PATH` | SQLite file path (`/app/data/db.sqlite` in Docker, `./data/db.sqlite` locally). |
| `ORIGIN` | Public URL (`https://...` behind a proxy, or `http://...` on plain-HTTP OIDC installs) for CSRF, cookies, and callbacks. |
| `SOMEPLICE_TIMEZONE` | Fallback IANA timezone (e.g. `America/New_York`) before browser auto-detect or `/settings`. |
| `SOMEPLICE_OIDC_ISSUER` | OIDC issuer URL; paired with `SOMEPLICE_OIDC_CLIENT_ID` to enable multi-user OIDC mode. |
| `SOMEPLICE_ALLOW_SIGNUP` | Set `true` to allow users beyond the first admin (or gate access via `SOMEPLICE_OIDC_ALLOWED_GROUP`). |
| `SOMEPLICE_API_CORS_ORIGIN` | Optional comma-separated origins (or `*`) for `/api/v1/*` browser/companion clients. |

## API, agents, and backups

Create scoped `spl_...` tokens in `/settings` → **API Tokens** (use HTTPS outside localhost):

- **Docs & discovery** (public, even in OIDC mode): `/api/v1/docs`, `/api/v1/openapi.json`, `/llms.txt`, `/SKILL.md`
- **Guides & companions**: [Agent & API guide](docs/agent-integration.md) · [Focus timer](docs/focus-timer.md) · [Raycast](integrations/raycast/README.md) · [Alfred 5](integrations/alfred/README.md)
- **JSON backup**: `/settings` → **Data & Backup** or `GET /api/v1/export` (`export:read`)

```bash
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/v1/today
curl -H "Authorization: Bearer $TOKEN" -H "Accept: text/plain" http://localhost:3000/api/v1/today
```

## Development

Requires `pnpm` (`pnpm install` provisions Node via `devEngines`):

```bash
pnpm install
pnpm dev
```

`pnpm check` runs TypeScript, `.svelte`, and service-worker checks; `pnpm lint` runs formatting and Oxlint. For a local production server, run `pnpm build && NODE_ENV=production pnpm exec node build/index.js`. Database scripts: `pnpm db:reset`, `pnpm db:seed`, `pnpm db:codegen`. See [package.json](package.json) and [CI](.github/workflows/test.yml).

## License

[MIT](LICENSE) · [Report an issue](https://github.com/drewbitt/Someplice/issues)
