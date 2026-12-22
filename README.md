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

**There is no built-in authentication.** Keep access local or use an authenticated reverse proxy.

Your data is stored in the `someplice-data` volume. If you use a bind mount instead, its directory must be writable by UID/GID 1000.

## Configuration

Pass environment variables with Docker's `-e`, or set them before starting the Node server.

| Variable             | Purpose                                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_PATH`      | SQLite file; defaults to `./data/db.sqlite`, or `/app/data/db.sqlite` in Docker.                                                  |
| `SOMEPLICE_TIMEZONE` | Initial IANA timezone, e.g. `America/New_York`; otherwise detected on the first browser visit. A stored setting takes precedence. |
| `PORT`               | Node server port; defaults to `3000`.                                                                                             |

The database initializes automatically. Older development databases aren't migrated to the current schema.

## Integration API

Set `SOMEPLICE_API_TOKEN` to a randomly generated secret to enable `GET /api/v1/today`. The token grants read access to this installation's active goals, today's intentions, and the current timer. Send it in the `Authorization` header.

```bash
curl -H "Authorization: Bearer $SOMEPLICE_API_TOKEN" http://localhost:3000/api/v1/today
```

The JSON response includes the installation's current `day`, `goals`, `intentions`, and `timer`. `timer` is `null` when idle or expired. A running timer includes an ISO UTC `endsAt` timestamp. A paused timer has `endsAt: null` and retains its `remainingSeconds`. The API returns `404` while disabled and `401` for missing or invalid credentials.

Use HTTPS when calling the API over a network. When using an authenticated reverse proxy, make sure it forwards the bearer header for this route. Continue to use the proxy to protect the app and `/api/trpc`.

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
