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

## 4. Deploy steps (topology A)

1. Create the service from the repository. Build: `docker build` (the `Dockerfile` is present) or
   `npm ci && npm run build`, start `npm run start`.
2. Set the environment: `NODE_ENV=production`, `PORT` (the platform's value), `LOG_LEVEL=info`,
   `DATABASE_URL` (or `MULTIVERSE_DB=/data/multiverse.db` with a volume), `ALLOWED_ORIGINS` if a
   proxy rewrites the host, `GIT_COMMIT` from the build.
3. Create the database, then `npm run db:migrate` on the service (boot also migrates).
4. Turn on HTTPS at the provider; the server adds HSTS itself in production.
5. Verify, in this order: `npm run probe -- https://host`, `npm run smoke -- https://host`,
   `npm run release -- --verify https://host`, then open the page and log in.
6. Schedule `npm run backup` (paid Render jobs or a Fly machine cron) and copy snapshots off the box.

## 5. Cost and scale

| Stage            | Shape                                                                           | Rough cost                                 |
| ---------------- | ------------------------------------------------------------------------------- | ------------------------------------------ |
| Demo             | 1 instance, free Postgres                                                       | $0, with cold starts and a 30-day database |
| Small live world | 1 instance, 512 MB, paid Postgres, nightly backup                               | $7 + $6–15/month                           |
| Busy             | 2+ instances, `HUB_MODE=remote`, a gateway per process, Redis, managed Postgres | $40+/month                                 |

The hub is per instance: two instances without `HUB_MODE=remote` and Redis will not see each other's
players. That is the first thing to change before scaling, not a database size.

## 6. The work a Pages-hosted client still needs (not done)

Pages on `*.github.io` is a **different site** from any backend. The server sets
`HttpOnly; SameSite=Lax` cookies (`server/http.ts`) and sends no CORS headers, so a login from Pages
fails today. Two honest ways forward:

1. **Same-site subdomains (preferred).** Put Pages on `game.example.com` (custom domain) and the API
   on `api.example.com`. Both are `example.com`, so a `Lax` cookie is still sent. Requires:
   `Access-Control-Allow-Origin: https://game.example.com`,
   `Access-Control-Allow-Credentials: true`, an `OPTIONS` answer, and the Pages origin in
   `ALLOWED_ORIGINS`. The cookie stays `Lax`, which keeps its CSRF protection.
2. **Bearer token for the Pages origin.** `SameSite=None; Secure` plus CORS is the textbook answer,
   but it makes the cookie cross-site and needs every CSRF defence re-checked. A token in a header,
   stored in memory with a refresh path, is the safer long-term shape and is a real feature, not a
   config flag.

Either way the socket needs the same treatment: the hub checks `Origin` (`server/hub.ts`), so the
Pages origin must be allowed there too.

Do **not** flip the cookie flags to `SameSite=None` on their own. Without the CORS allow-list and a
re-checked CSRF story, that weakens every deployment to fix one.

## 7. What must never move to the browser

Fight resolution, loot rolls, currency, trades, market fills, guild permissions and world-boss damage
all stay server-side. The Pages client is a view: it may predict nothing that the server would refuse.
