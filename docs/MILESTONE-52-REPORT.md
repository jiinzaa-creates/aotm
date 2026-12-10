# Milestone 52 — Supabase + Cloudflare as the backend (report)

Status: ✅ the backend is described as configuration and validated as far as this environment allows.
**Nothing is deployed.** No Cloudflare service exists for this project and no connection has been made to
the Supabase database.

## 1. What shipped

| Part | Detail |
|---|---|
| `cloudflare/worker.mjs` | Worker + `GameServer` container class: every request and WebSocket upgrade goes to one named Durable Object (`world`), which owns one container; the container gets its environment through `envVars` |
| `wrangler.jsonc` | Worker `aotm`, image `./Dockerfile`, `max_instances: 1`, Durable Object binding and export, `vars` for `LOG_LEVEL`, `CROSS_SITE_ORIGINS`, `SESSION_COOKIE_SAMESITE`, `ALLOWED_ORIGINS` |
| Scripts | `npm run deploy:cloudflare` (`wrangler deploy`), `npm run cloudflare:check` (dry run that needs no Docker, account or plan) |
| Dev dependencies | `wrangler@4.172.1`, `@cloudflare/containers@0.3.7` |
| Config warning | a hosted Postgres URL without `sslmode` warns at boot (`server/config.ts`), because Supabase refuses a plain connection |
| Docs | `BACKEND_HOSTING_PLAN.md` rewritten for this stack; architecture, status, environment docs updated |
| Fallback | `render.yaml` from milestone 51 stays, unused |

## 2. Supabase

The connected account already has one project, read through the Supabase API:

| Item | Value |
|---|---|
| Ref | `lmfadecrcxxgavdmjssx` |
| Engine | Postgres 17.12 |
| Region | `us-east-2` |
| Status | `ACTIVE_HEALTHY` |
| Direct host | `db.lmfadecrcxxgavdmjssx.supabase.co:5432` (IPv6-only) |

The session pooler string (port 5432) is the one to use: IPv4, and it keeps a server connection per
client, which suits the long-lived pool. The transaction pooler (6543) is not chosen because the server
sends `statement_timeout` as a startup option.

## 3. What was verified, and how

| Check | Result |
|---|---|
| `npm run cloudflare:check` | passed: config parsed, Worker bundled (54.09 KiB, 13.45 KiB gzip), bindings listed (`GAME_SERVER`, four variables), container resolved to `aotm-gameserver` from `./Dockerfile` |
| Full `wrangler deploy --dry-run` | reached the image step and stopped: **no Docker daemon in this environment**. The config itself parsed before that point |
| `node --check cloudflare/worker.mjs` | syntax valid |
| TLS parameter | `pg` 8 with `?sslmode=require` gives the client `ssl: {}`; the same URL without it gives `ssl: false`. So the documented connection string really does turn TLS on |
| Boot warning | `configWarnings` names a `supabase.co`/`neon.tech`/`render.com` host with no `sslmode`, and stays quiet for a local database (new test in `tests/infra.test.ts`) |
| Container class API | read from the installed `@cloudflare/containers` types: `defaultPort`, `sleepAfter`, `envVars`, `enableInternet` exist on `Container`, which extends the runtime's `DurableObject` |

## 4. Not verified

- Any deploy: no Cloudflare account access, no Workers Paid plan, no Docker.
- A connection to the Supabase database: the password is not in this repository and no tool here can
  read it. Migrations against the real database are therefore untested. They are tested against the
  bundled Postgres in `tests/postgres.test.ts`.
- WebSocket forwarding through the Worker and the container.
- `sleepAfter`: the behaviour is documented by Cloudflare, not measured here.

## 5. Blockers

1. **Cloudflare API access fails**: the connected app answers `Invalid format for X-Auth-Key header`
   (code 6003) on `GET /accounts`. Reconnect Cloudflare, or set `CLOUDFLARE_API_TOKEN`.
2. **Workers Paid** is required for Containers; that is a billing action.
3. **Supabase database password** must be copied from the dashboard into
   `npx wrangler secret put DATABASE_URL`.
4. After the first deploy: set `vars.ALLOWED_ORIGINS` to the Worker's host and the `VITE_API_BASE`
   repository variable to its URL.

## 6. Cost

Cloudflare Workers Paid is $5/month with container usage allowances; Supabase's free tier is enough for
a small world but pauses after 7 days of inactivity; GitHub Pages is free.
