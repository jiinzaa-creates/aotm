# Backend hosting plan — Supabase Postgres + one Render web service

The backend is **one Node process** (this repository's `server/`) on a **Render web service**, with
**Supabase** as its Postgres database. That process serves the API, the socket and the built client, so
the game lives on one origin and one URL.

**Live since 2026-12-10.** The Render service `aotm` runs this repository's server at
<https://aotm.onrender.com>, and it reads and writes the Supabase database over the session pooler. On
commit `d48519a`, `npm run probe`, `npm run smoke` and `npm run release -- --verify` all passed against
that URL. [RENDER_RELEASE.md](RENDER_RELEASE.md) keeps the setup steps, so a second environment can
repeat them.

Cloudflare is gone from the project: its Worker, container config and workflow were removed in M55.
[CLOUDFLARE_REMOVAL_REPORT.md](CLOUDFLARE_REMOVAL_REPORT.md) lists every file and dependency that left.

## 1. The shape

```
player ──HTTPS──▶ aotm.onrender.com
                    │  /            the built client (dist/)
                    │  /api/*       the game server (authoritative)
                    │  /ws          the socket
                    └──TLS 5432──▶ Supabase Postgres 17 (session pooler)
```

Why one process: the hub, the timers (world bosses, arenas, events, telemetry) and the sockets all live
in one place. One instance is also what the free plan gives.

## 2. What is in the repository

| File                          | Purpose                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `render.yaml`                 | The service: `runtime: node`, `plan: free`, Node 24, build and start command, health check `/api/health/ready` |
| `server/`                     | The game server, run directly as TypeScript on Node 24                                                         |
| `Dockerfile`                  | The same thing as an image, for a local `docker compose` or any host that wants a container                    |
| `npm run build`               | Builds the client into `dist/`, which the server serves in production                                          |
| `npm run release`             | Writes `dist/release.json`; `--verify <url>` compares a live server's `/api/version` with it                   |
| `tests/render-config.test.ts` | Fails when `render.yaml` stops being free, stops booting production, or loses its health route                 |

## 3. Supabase

A project already exists on the connected account:

| Item        | Value                                                                         |
| ----------- | ----------------------------------------------------------------------------- |
| Project ref | `lmfadecrcxxgavdmjssx`                                                        |
| Postgres    | 17.12, region `us-east-2`, status `ACTIVE_HEALTHY`                            |
| Direct host | `db.lmfadecrcxxgavdmjssx.supabase.co:5432` (IPv6-only for direct connections) |

Connection string, from **Supabase → Project Settings → Database → Connection string**:

- **Session pooler** (port `5432`) — the one to use. It is IPv4, so a host without an IPv6 path can
  reach it, and it keeps one server connection per client, which suits this server's long-lived pool.
- **Transaction pooler** (port `6543`) — smaller connection counts, but the server sends
  `statement_timeout` as a startup option (`server/pg-worker.mjs`), which a transaction pooler forwards
  inconsistently. Not chosen.
- Keep `?sslmode=require`. `pg` 8 turns that into a TLS connection (checked: with the parameter the
  client's `ssl` is `{}`, without it `ssl` is `false`).
- The pooler's certificate chain is not in the Node system CA store, so `server/pg-worker.mjs` removes
  `sslmode` from the URL and passes `ssl: { rejectUnauthorized: false }`. The traffic stays encrypted; the
  chain is not verified. A CA bundle would allow `rejectUnauthorized: true`, and nothing loads one yet.

`DATABASE_POOL_MAX` (default 10) must stay under the project's pooler limit; 10 is fine on the smallest
plan. Migrations run at boot, so the first start creates every table.

The password is **not** in this repository and no tool here can read it. It is the one value a person
has to copy.

### What Supabase is not used for

The game does not use Supabase Auth, the Supabase JavaScript client, PostgREST, Storage, Realtime or
Edge Functions. Identity is `server/auth.ts`: an opaque session token in an `HttpOnly` cookie, checked
on every request. The browser never holds a database key and never talks to Postgres, so there is no
anonymous role and no Row Level Security policy to manage: the only database client is the server, with
the server's own credentials. See `FINAL_DEPLOYMENT_ARCHITECTURE.md` §4.

## 4. Render

| Step              | Setting                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Service type      | **Web Service** (not a Static Site: this serves files _and_ runs the game loop)                                               |
| Source            | the repository `jiinzaa-creates/aotm`, branch `main`, Blueprint path `render.yaml`                                            |
| Plan              | **free** — no card, 750 instance hours a month, 512 MB, 0.1 CPU                                                               |
| Region            | Ohio, next to Supabase `us-east-2`                                                                                            |
| Build command     | `npm ci --include=dev --no-audit --no-fund && npm run build && GIT_COMMIT=$RENDER_GIT_COMMIT npm run release -- --skip-build` |
| Start command     | `GIT_COMMIT=$RENDER_GIT_COMMIT npm start`                                                                                     |
| Health check path | `/api/health/ready`                                                                                                           |
| Environment       | `NODE_VERSION=24`, `NODE_ENV=production`, `LOG_LEVEL=info`, and `DATABASE_URL` (secret)                                       |
| Port              | Render sets `PORT`; the server reads it and binds `HOST=0.0.0.0`                                                              |

A free service sleeps after 15 minutes without traffic and wakes in about a minute. A running fight
holds a socket open, and socket messages count as traffic, so an active session stays awake.

## 5. Blockers, exactly

1. **A Render account.** No tool here can sign in or create a service. The Blueprint does the rest.
2. **The Supabase database password.** Needed once, for `DATABASE_URL`. Reset it first if it was ever
   pasted into a chat.

That is the whole list. There is no API token to mint, no paid plan, and no second host.

## 6. Cost

| Piece              | Cost                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| Render web service | $0 on the free plan; 750 instance hours, 512 MB, 0.1 CPU                                       |
| Supabase           | $0 on the free tier; the database pauses after 7 days of inactivity, so a probe keeps it awake |
| GitHub             | $0 for a public repository, including Actions minutes                                          |

## 7. What must never move to the browser

Fight resolution, loot rolls, currency, trades, market fills, guild permissions and world-boss damage
stay in the server process. The browser renders and asks; it never decides.
