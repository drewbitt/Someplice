# Someplice

<img src="src/lib/assets/someplice-compressed-logo-2023-01-21-no-padding.svg" alt="Someplice logo" width="80" />

Self-hosted goals, daily intentions, focus timers, and progress reviews, backed by SQLite and a scoped OpenAPI 3.1 REST API.

## Run with Docker

Published images support amd64 and arm64:

```bash
docker run -d --name someplice --restart unless-stopped --stop-timeout 35 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -v someplice-data:/app/data -p 127.0.0.1:3000:3000 ghcr.io/drewbitt/someplice
```

Open <http://localhost:3000>. To build locally, run `docker build -t someplice .` and use `someplice` as the image above. Data is migrated automatically at startup and stored in `/app/data`; a bind mount must be writable by UID/GID 1000, the image's non-root `node` user.

## Auth and configuration

Auth mode defaults to **auto** (`none` without OIDC settings, `oidc` with both `SOMEPLICE_OIDC_ISSUER` and `SOMEPLICE_OIDC_CLIENT_ID`). In `none` mode every browser is the default admin—keep the port local or behind an authenticated reverse proxy. Only `SOMEPLICE_AUTH_MODE=none` forces single-user when OIDC variables are set; `false` or unknown values still select auto mode.

See [.env.example](.env.example) for every supported variable and defaults. Why the non-obvious ones matter:

- **`ORIGIN` / `SOMEPLICE_PUBLIC_ORIGIN`**: Set the public URL behind a reverse proxy, including `http://...` plain-HTTP OIDC installs, so CSRF checks, Secure cookies, and callback URLs use the right origin. `SOMEPLICE_PUBLIC_ORIGIN` overrides `ORIGIN` everywhere. With neither set on plain HTTP, CSRF falls back to `http://<host>` (Origin header only).
- **`DATABASE_PATH`**: `/app/data/db.sqlite` in Docker (writable under `--read-only`), `./data/db.sqlite` locally.
- **`SOMEPLICE_TIMEZONE`**: Fallback IANA zone before browser auto-detection or a `/settings` override; invalid zones log and fall back. User settings also control `dayStartHour` rollover (0–11).
- **OIDC access**: `SOMEPLICE_OIDC_ALLOWED_GROUP` gates all users and allows group signup unless `SOMEPLICE_ALLOW_SIGNUP=false`; `SOMEPLICE_ALLOW_SIGNUP=true` otherwise allows extra users. The first user and `SOMEPLICE_OIDC_ADMIN_GROUP` members get admin. `SOMEPLICE_OIDC_ALLOW_INSECURE=true` permits non-loopback HTTP issuers (loopback always allowed)—local development only.
- **`SOMEPLICE_API_CORS_ORIGIN`** allowlists browser origins for `/api/v1/*` and public docs; `PORT` defaults to `3000` and `NODE_EXTRA_CA_CERTS` points Node at a private CA PEM bundle.

## API, agents, and backups

Create scoped `spl_...` tokens in `/settings` → **API Tokens** and send `Authorization: Bearer $TOKEN` over HTTPS outside localhost:

- OpenAPI spec and Scalar UI: `/api/v1/openapi.json`, `/api/v1/docs`; agent discovery: `/llms.txt`, `/SKILL.md` (public even in OIDC mode).
- Integration examples and scope details: [docs/agent-integration.md](docs/agent-integration.md).
- JSON backup: `/settings` → **Data & Backup** or `GET /api/v1/export` (`export:read` scope).
- Local companions: [Raycast](integrations/raycast/README.md) and [Alfred 5](integrations/alfred/README.md).

```bash
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/v1/today
curl -H "Authorization: Bearer $TOKEN" -H "Accept: text/plain" http://localhost:3000/api/v1/today
```

## Development

Requires pnpm (`pnpm install` downloads Node via `devEngines`):

```bash
pnpm install
pnpm dev
```

`pnpm check` runs full TypeScript, `.svelte` (`contentMappers`), and service-worker checks through Vite+'s bundled `tsrs` with strict template diagnostics. `pnpm lint` runs format and Oxlint; `lint.options.typeCheck` stays off until Oxlint supports TS content mappers (`oxc-project/oxc#31011`).

For a local production server, run `pnpm build && NODE_ENV=production node build/index.js`. Database scripts: `pnpm db:reset`, `pnpm db:seed`, and `pnpm db:codegen` (after adding a migration). See [package.json](package.json) for all scripts and [CI](.github/workflows/test.yml) for validation.

## License

[MIT](LICENSE). [Report an issue](https://github.com/drewbitt/Someplice/issues).
