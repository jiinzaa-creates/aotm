# Backend hosting plan

GitHub Pages cannot run any of this. The plan below covers the part Pages cannot host, and it is a
plan: **no backend is deployed today** (see `DEPLOYMENT_STATUS.md`).

## 1. What the server needs

| Need                                    | Why                                                                                           | Evidence in the code                            |
| --------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| A long-lived Node 24 process            | game state lives in memory per instance; timers sweep arenas, faction wars, events, telemetry | `server/index.ts`, `sweepArenas`, `sweepEvents` |
| WebSocket support                       | `/ws` carries chat, party, presence and pushes                                                | `server/hub.ts`, `attachHub`                    |
| A database                              | accounts, characters, items, guilds, loot                                                     | `server/db.ts` (Postgres or SQLite)             |
| Persistent disk **or** managed Postgres | SQLite needs a volume; Postgres needs a host                                                  | `MULTIVERSE_DB`, `DATABASE_URL`                 |
| HTTPS                                   | session cookies, `wss://`, mixed-content rules                                                | `server/http.ts` (HSTS in production)           |
| Outbound long connections               | optional gateway + Redis bus                                                                  | `server/gateway.ts`, `server/bus.ts`            |
| ~512 MB RAM, 0.5 vCPU                   | measured: the full 520-fight balance sweep runs in-process in ~4 s on one core                | `scripts/balance.mjs`                           |

## 2. Options, with current published limits

Checked 2026-12-10 against the providers' own pages.

| Provider                                  | Free tier                                                                               | WebSocket | Data                                                | Catch                                                                                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------------- | --------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Render**                                | 750 instance hours/month; free web services                                             | yes       | free Postgres                                       | spins down after 15 idle minutes and wakes in ~1 minute; free services have **no persistent disk**; free Postgres **expires after 30 days**                  |
| **Railway**                               | $5 of usage per month; 1 project, up to 3 services, 0.5 GB RAM each, 1 volume of 0.5 GB | yes       | Postgres/Redis as services                          | services sleep after 5–10 idle minutes; sleep is triggered by _outbound_ inactivity, so an open WebSocket or an idle DB connection can keep a service billed |
| **Fly.io**                                | Free plan includes **$5 of usage per month**, up to 3 Machines, card required           | yes       | a Developer Postgres paid from that $5, or a volume | $5 is a budget, not a guarantee: a small machine plus a volume fits, a Postgres cluster does not                                                             |
| **Cloudways / Kamatera (managed or VPS)** | none free                                                                               | yes       | self-managed Postgres                               | paid, but a whole server you control; the `Dockerfile` fits as-is                                                                                            |

## 3. Recommendation

**Topology A (one origin) on a paid-simple host is the honest production choice.** It needs no code
change: the container serves the client and the API from one host, cookies stay `SameSite=Lax`.

- **Cheapest that behaves**: Render web service at $7/month (never spins down) with a paid Postgres,
  or Fly.io with a volume for SQLite at roughly $2–5/month of usage.
- **Free, for a demo only**: Render free web service plus its free Postgres, accepting the 30-day
  database expiry and the cold start. Fine to show the game; not fine for a world players invest in.
- **Pages frontend + remote backend (topology B)** only when a custom domain is in place, see §6.

## 4. The Render blueprint in this repository

`render.yaml` describes the whole deployment, so the world starts with one click:
**Render → New → Blueprint → this repository**. It creates:

| Resource           | Setting                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Web service `aotm` | Docker build from `Dockerfile`, plan `starter` (~$7/month, does not sleep), one instance, region `oregon`, health check `/api/health` |
| Postgres `aotm-db` | Postgres 16, plan `0.1c-256mb` (~$6/month), database `aotm`, user `aotm`, same region                                                 |
| HTTPS              | Render terminates TLS and gives `https://aotm.onrender.com`; the server adds HSTS itself in production                                |
| Wiring             | `DATABASE_URL` from the database; `ALLOWED_ORIGINS` from `RENDER_EXTERNAL_HOSTNAME`; `GIT_COMMIT` from `RENDER_GIT_COMMIT`            |
| Cross-site session | `CROSS_SITE_ORIGINS=https://jiinzaa-creates.github.io` and `SESSION_COOKIE_SAMESITE=none`, so the live Pages client can log in        |
| Ops                | `METRICS_TOKEN` generated; `BACKUP_MAX_AGE_HOURS=26`                                                                                  |

Migrations run at boot, so the first deploy creates the schema. Nothing else is manual.

**This is not deployed.** The file is configuration; no Render account, service or database exists
for this project yet, and no card has been used.

### After the one click

1. Copy the service URL (`https://aotm.onrender.com`).
2. GitHub → Settings → Secrets and variables → Actions → Variables → `VITE_API_BASE` = that URL.
   The next push rebuilds the Pages client against it.
3. If the service name differs from `aotm`, change `CROSS_SITE_ORIGINS` on the server only if the
   _client's_ origin changed; the server's own name is already wired.
4. Verify in this order: `npm run probe -- https://aotm.onrender.com`,
   `npm run smoke -- https://aotm.onrender.com`, `npm run release -- --verify https://aotm.onrender.com`,
   then register on the live Pages URL.
5. Set up a nightly `npm run backup` (a paid Render cron job) and copy snapshots off the box. Render's
   own Postgres backups are the first line; this is the second.

### Free instead of paid

Set `plan: free` on both resources for a demo. Consequences, from Render's own documentation: the web
service sleeps after 15 idle minutes and wakes in about a minute, which drops every WebSocket; the
free Postgres **expires 30 days after creation**; free services cannot use a persistent disk, which is
why this blueprint uses Postgres rather than SQLite on a disk.

### Fly.io as the alternative

The `Dockerfile` works unchanged on Fly. The differences: create a Postgres (Fly attaches one, or use
Neon/Supabase), set the same environment variables with `fly secrets set`, and add a `fly.toml` with
`[http_service] internal_port = 8787` plus a health check on `/api/health`. Fly's free plan is a $5
monthly usage budget, not a free machine, and it needs a card.

## 5. Cost and scale

| Stage            | Shape                                                                           | Rough cost                                 |
| ---------------- | ------------------------------------------------------------------------------- | ------------------------------------------ |
| Demo             | 1 instance, free Postgres                                                       | $0, with cold starts and a 30-day database |
| Small live world | 1 instance, 512 MB, paid Postgres, nightly backup                               | $7 + $6–15/month                           |
| Busy             | 2+ instances, `HUB_MODE=remote`, a gateway per process, Redis, managed Postgres | $40+/month                                 |

The hub is per instance: two instances without `HUB_MODE=remote` and Redis will not see each other's
players. That is the first thing to change before scaling, not a database size.

## 6. Serving a Pages-hosted client (implemented)

Pages on `*.github.io` is a different site from the backend, so three things are configured together.
The server code is in place; the values are deployment settings.

| Setting                   | Value for a Pages client     | What it does                                                                                                                                                        |
| ------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CROSS_SITE_ORIGINS`      | `https://<owner>.github.io`  | exact origins that get `Access-Control-Allow-Origin: <origin>`, `Access-Control-Allow-Credentials: true` and a `204` preflight on `/api/*`, and that may open `/ws` |
| `SESSION_COOKIE_SAMESITE` | `none`                       | the session cookie becomes `SameSite=None; Secure`, because a browser does not send a `Lax` cookie from another site                                                |
| `ALLOWED_ORIGINS`         | unchanged (proxy host names) | still the list of hosts a reverse proxy may forward                                                                                                                 |

**The cookie's protection is kept two ways, not lost:**

1. `HttpOnly` never changes, so script cannot read the token.
2. The browser's `SameSite` guard is replaced by the server's own: with `SESSION_COOKIE_SAMESITE=none`
   a write must carry an `Origin` header naming an origin on the list, or it is refused with 403. A
   plain cross-site form post cannot fake `Origin`, so it fails. `SameSite=None` without
   `CROSS_SITE_ORIGINS` is a boot error, and the socket handshake applies the same list, which closes
   WebSocket hijacking.

This is implemented in `server/origins.ts` (one rule for the API and the socket), `server/http.ts`
(CORS, preflight, cookie flags) and the upgrade handler in `server/hub.ts`/`server/gateway.ts`.
Tests: `tests/cors.test.ts` (13 assertions, including a refused socket) and the config cases in
`tests/infra.test.ts`.

If you would rather avoid cross-site cookies, the same origin covers it: host the client at
`game.example.com` (Pages custom domain) and the API at `api.example.com`. Both are `example.com`, so
the cookie can stay `Lax`, and only the CORS list is needed.

## 7. What must never move to the browser

Fight resolution, loot rolls, currency, trades, market fills, guild permissions and world-boss damage
all stay server-side. The Pages client is a view: it may predict nothing that the server would refuse.
