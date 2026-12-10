# Backend hosting plan

The backend is **Cloudflare (compute) + Supabase (Postgres)**. Firebase Hosting serves the client (GitHub
Pages is retired); the Worker hands every request and socket to one container that runs the game server,
and that server keeps the world in Supabase.

**Nothing is deployed.** No Cloudflare service exists for this project, and no connection to the
Supabase database has been made from this repository.

**The interim free host.** Cloudflare Containers need the Workers Paid plan. Until that plan is paid
for, `render.yaml` describes one **Render free web service** that runs the same `server/` and serves the
same `dist/`, against the same Supabase database. It is an interim host for a release that costs $0, not
a second backend: it needs no change to `wrangler.jsonc` or `cloudflare/worker.mjs`, and it is removed
when Cloudflare is confirmed. [RENDER_RELEASE.md](RENDER_RELEASE.md) has its steps. Nothing is live on it
yet.

## 1. The shape

```
player ──HTTPS──▶ GitHub Pages (client, live)
      │
      └──HTTPS/WSS──▶ Cloudflare Worker `aotm` ──▶ Durable Object `GameServer` (one instance)
                                                   └─ Container: this repo's Dockerfile
                                                        ├─ /api, /ws   (authoritative game)
                                                        └──TLS 5432──▶ Supabase Postgres 17
```

Why one container: the hub, the timers (world bosses, arenas, events, telemetry) and the sockets all
live in one process. `max_instances: 1` and a single Durable Object name (`world`) keep it that way.

## 2. What is in the repository

| File                        | Purpose                                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cloudflare/worker.mjs`     | The Worker and the `GameServer` container class. Forwards every request (including WebSocket upgrades) to the one container and passes the environment through `envVars` |
| `wrangler.jsonc`            | Worker name `aotm`, container from `./Dockerfile`, `max_instances: 1`, the Durable Object binding, and the plain `vars`                                                  |
| `Dockerfile`                | Already present: Node 24, builds the client, runs `server/index.ts` on `PORT` (8787)                                                                                     |
| `npm run cloudflare:check`  | `wrangler deploy --dry-run --containers-rollout=none`: validates the config and bundles the Worker without Docker, an account or a plan. CI runs it on every push        |
| `npm run deploy:cloudflare` | `wrangler deploy`: builds the image and publishes both Worker and container                                                                                              |

## 3. Supabase

A project already exists on the connected account:

| Item        | Value                                                                         |
| ----------- | ----------------------------------------------------------------------------- |
| Project ref | `lmfadecrcxxgavdmjssx`                                                        |
| Postgres    | 17.12, region `us-east-2`, status `ACTIVE_HEALTHY`                            |
| Direct host | `db.lmfadecrcxxgavdmjssx.supabase.co:5432` (IPv6-only for direct connections) |

Connection string to use, from **Supabase → Project Settings → Database → Connection string**:

- **Session pooler** (port `5432`) — the one to use. It is IPv4, so a container can reach it without an
  IPv6 path, and it keeps one server connection per client, which suits this server's long-lived pool.
- **Transaction pooler** (port `6543`) — smaller connection counts, but the server sends
  `statement_timeout` as a startup option (`server/pg-worker.mjs`), which a transaction pooler forwards
  inconsistently. Not chosen.
- Keep `?sslmode=require` on the string. `pg` 8 turns that into a TLS connection (checked: with the
  parameter the client's `ssl` is `{}`, without it `ssl` is `false`).
- `DATABASE_POOL_MAX` (default 10) must stay under the project's pooler limit; 10 is fine on the
  smallest Supabase plan.

Migrations run at boot, so the first container start creates all 21 tables.

The password is **not** in this repository and no tool here can read it. It is the one value a person
has to copy.

## 4. Cloudflare

| Step                   | Command / setting                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Plan                   | Workers **Paid**: Containers are not on the free plan                                                                      |
| Log in                 | `npx wrangler login`, or set `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit) for CI                                         |
| Database secret        | `npx wrangler secret put DATABASE_URL` → paste the Supabase session-pooler string                                          |
| Worker host            | After the first deploy the Worker answers at `https://aotm.<account>.workers.dev`; put that host in `vars.ALLOWED_ORIGINS` |
| Deploy                 | `npm run deploy:cloudflare` (runs `scripts/wrangler-config.mjs` first)                                                     |
| Check the config first | `npm run cloudflare:check`                                                                                                 |

`wrangler.jsonc` holds the safe default: `CROSS_SITE_ORIGINS` empty and `SESSION_COOKIE_SAMESITE=lax`, so
a hand deploy boots and serves the client on the Worker's own host. The deploy workflow passes
`https://<project>.web.app` from the repository variable `FIREBASE_PROJECT_ID` and flips the cookie to
`none` in the same command, which is the pair the server accepts for a client on another site (see §6
of the older notes in `ENVIRONMENT_CONFIGURATION.md`). The GitHub Pages origin is no longer listed:
that site no longer updates.

`none` with an empty origin list is a config error, and the server would throw at boot after the
Worker was already published. Two guards stop that before the upload: `npm run deploy:cloudflare` and
`npm run cloudflare:check` both run `scripts/wrangler-config.mjs`, which reads `wrangler.jsonc` and
refuses that pair.

Container behaviour to know:

- `sleepAfter = '30m'`: after 30 minutes without a request or socket, the container stops and the world
  freezes; the next request starts it again (a few seconds) and the database is untouched.
- Usage is billed per second of container time while it runs, so an idle world should be allowed to
  sleep.
- The Worker is a doorman only. It has no game logic, no secrets in its code, and no way to change a
  character.

## 5. Blockers, exactly

1. **Cloudflare credentials.** The connected Cloudflare app answers
   `Invalid format for X-Auth-Key header` (error 6003) on `GET /accounts`, so the account, its plan and
   its Workers cannot be read or deployed from here. Reconnect Cloudflare in Freebuff, or set a
   `CLOUDFLARE_API_TOKEN` project secret.
2. **Workers Paid.** Containers require it. That is a billing action on the account.
3. **Supabase database password.** Needed for `DATABASE_URL`. Copy the session-pooler string from the
   dashboard and run `npx wrangler secret put DATABASE_URL`.
4. **One more variable.** After the first deploy, set `ALLOWED_ORIGINS` to the Worker's host and the
   `VITE_API_BASE` repository variable to the Worker's URL so the Pages client calls it.

## 6. Cost

| Piece                   | Cost                                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cloudflare Workers Paid | $5/month, includes Containers usage allowances; a small always-on container fits inside the included amounts or just above                                                     |
| Supabase                | free tier is enough for one small world; the database pauses after 7 days of inactivity on free, so a paid plan or a nightly probe is needed for a world people expect to find |
| Firebase Hosting        | free tier is enough for one small client build                                                                                                                                 |
| Current state           | nothing is deployed: no Worker, no container, no Render service, and no connection to Supabase                                                                                 |

This is the chosen backend. One interim file, `render.yaml`, describes the free Render host from the
note at the top; it is not a fallback for this architecture and it is removed when Cloudflare is
confirmed. No other host is configured.

## 7. What must never move to the browser

Fight resolution, loot rolls, currency, trades, market fills, guild permissions and world-boss damage
stay in the container. The Worker forwards; it never decides.
