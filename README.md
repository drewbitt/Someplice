# Someplice

<img src="src/lib/assets/someplice-compressed-logo-2023-01-21-no-padding.svg" alt="Someplice logo" width="80" />

A self-hosted app for goals, daily intentions, and progress reviews.

## Run with Docker

The published image supports amd64 and arm64.

```bash
docker run -d --name someplice --restart unless-stopped --stop-timeout 35 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -v someplice-data:/app/data -p 127.0.0.1:3000:3000 ghcr.io/drewbitt/someplice
```

Open <http://localhost:3000>. To run a local build, use `docker build -t someplice .` and substitute `someplice` for the image name above.

By default, Someplice runs in single-user mode (`SOMEPLICE_AUTH_MODE=none`). Set `SOMEPLICE_OIDC_ISSUER` and `SOMEPLICE_OIDC_CLIENT_ID` (see [.env.example](.env.example)) to enable multi-user OpenID Connect authentication; otherwise keep access local or behind an authenticated reverse proxy.

Your data is stored in the `someplice-data` volume. If you use a bind mount instead, its directory must be writable by UID/GID 1000.

## Configuration

Pass environment variables with Docker's `-e`, or set them before starting the Node server. See [.env.example](.env.example) for all options.

| Variable                 | Purpose                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_PATH`          | SQLite file; defaults to `./data/db.sqlite`, or `/app/data/db.sqlite` in Docker.                                                             |
| `SOMEPLICE_TIMEZONE`     | Initial IANA timezone, e.g. `America/New_York`; otherwise detected on first browser visit. Per-user settings in `/settings` take precedence. |
| `SOMEPLICE_OIDC_ISSUER`  | OIDC issuer URL (e.g. Pocket ID, Authelia, Authentik, Keycloak). Enables multi-user OIDC mode when paired with `SOMEPLICE_OIDC_CLIENT_ID`.   |
| `SOMEPLICE_ALLOW_SIGNUP` | Set `true` to allow additional users beyond the first admin (or gate via `SOMEPLICE_OIDC_ALLOWED_GROUP`). Defaults to `false`.               |
| `ORIGIN`                    | Public origin (`https://...` behind a reverse proxy, or `http://...` on plain-HTTP LAN/OIDC installs; used for CSRF and OIDC callbacks).     |
| `SOMEPLICE_API_CORS_ORIGIN` | Optional comma-separated list of allowed CORS origins (or `*`) for `/api/v1/*` browser/companion clients.                                    |
| `PORT`                      | Node server port; defaults to `3000`.                                                                                                        |

The database initializes and migrates automatically on startup.

## REST API, Agents & Companions

Create per-user scoped Bearer tokens (`spl_...`) in `/settings` (with **Read-only**, **Raycast / Alfred**, and **Full access** presets) to access `/api/v1/*` (`me`, `today`, `goals`, `intentions`, `drafts`, `focus`, `outcomes`, `journey`, `settings`, `export`).

- **OpenAPI 3.1 spec**: `GET /api/v1/openapi.json` (with shared `$ref` schemas, `operationId`s, error schemas, and `x-scopes`)
- **Interactive Scalar docs**: `GET /api/v1/docs`
- **Agent discovery**: `GET /llms.txt` (concise pointer) and `GET /SKILL.md` (endpoint table generated from API v1)
- **JSON backup**: `/settings` → **Data & Backup** (`GET /settings/export`) or `GET /api/v1/export` (`export:read`)
- **Guide**: [docs/agent-integration.md](docs/agent-integration.md) (Executor.sh, Code Mode / TypeScript, curl)
- **Local companions**: [integrations/raycast](integrations/raycast/README.md) (Raycast extension) and [integrations/alfred](integrations/alfred/README.md) (zero-dependency Alfred 5 workflow)

```bash
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/v1/today
curl -H "Authorization: Bearer $TOKEN" -H "Accept: text/plain" http://localhost:3000/api/v1/today
```

Use HTTPS when calling the API over a network.

## Development

From a checkout with pnpm installed (Node.js is provisioned automatically via `devEngines`):

```bash
pnpm install
pnpm dev
```

For a production server without Docker, run `pnpm build`, then `NODE_ENV=production pnpm exec node build/index.js`.

Run `pnpm db:reset` to recreate the local development database, `pnpm db:seed` to add sample data, and `pnpm db:codegen` after adding a migration to regenerate `src/lib/types/data.d.ts`.

See [package.json](package.json) for available scripts and [CI](.github/workflows/test.yml) for validation.

## License

[MIT](LICENSE). [Report an issue](https://github.com/drewbitt/Someplice/issues).
