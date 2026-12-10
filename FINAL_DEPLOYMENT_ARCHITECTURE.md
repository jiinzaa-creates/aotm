# Final deployment architecture

Supersedes `DEPLOYMENT_ARCHITECTURE.md`'s earlier Cloudflare and two-host designs. Written after the
Cloudflare removal (M55), from the code as it stands.

## 1. Diagram

```
                        ┌─────────────────────────────────────────────┐
   player's browser ───▶│ Render web service (one Node 24 process)    │
        HTTPS           │  /            dist/ — the built React client│
        WSS             │  /api/*       game API, authoritative       │
                        │  /ws          embedded WebSocket hub        │
                        │  /status      operator status page         │
                        └───────────────┬─────────────────────────────┘
                                        │ TLS 5432, session pooler
                                        ▼
                            Supabase Postgres 17 (us-east-2)
```

GitHub holds the source and runs `ci.yml`. It is not a host.

## 2. Responsibilities

| Provider     | Owns                                                                                                     | Does not own                            |
| ------------ | -------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **GitHub**   | source, history, pull requests, `ci.yml` (format, types, lint, 276 tests, balance band, build, artifact) | hosting, runtime secrets                |
| **Render**   | one web service: process, port, HTTPS, sleep/wake, logs, the build and start commands in `render.yaml`   | data, identity                          |
| **Supabase** | Postgres 17: accounts, characters, inventory, equipment, quests, economy, guilds, factions, world state  | HTTP, game logic, sessions, auth tokens |
| **Firebase** | nothing — removed in M55                                                                                 | —                                       |

## 3. Communication

| Flow                 | Detail                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Client → API         | same origin, `fetch` with `credentials: 'include'`, 15 s timeout. `web/src/api.ts` builds the URL; `web/src/env.ts` decides the origin |
| Client → socket      | `wss://<host>/ws`, same origin, session token checked on upgrade                                                                       |
| Server → browser     | JSON responses and pushed frames (`party`, `guild`, `event`, chat, arena) over the socket                                              |
| Server → database    | one `pg` pool, `DATABASE_POOL_MAX` (10), `statement_timeout` 10 s, TLS from `?sslmode=require`                                         |
| No other path exists | the browser has no database key and never talks to Postgres                                                                            |

## 4. Authentication

1. `POST /api/register` or `/api/login` with a username and password over HTTPS.
2. The server stores a password hash and creates a row in the session table.
3. It returns an opaque token in a `HttpOnly; SameSite=Lax` cookie (`Secure` in production), scoped to
   the serving host. Nothing readable is stored in `localStorage`.
4. Every request reads the cookie, loads the session and its account, and expires it after
   `SESSION_TTL_HOURS` (14 days) or on logout.
5. Writes are checked against the request's `Origin` and `Host`, so another site cannot post with the
   player's cookie. Rate limits: 240 requests/min per user, 600/min per IP, 10 auth attempts per 10 min.
6. A page served from a different site would need `CROSS_SITE_ORIGINS` and `SESSION_COOKIE_SAMESITE=none`.
   The code supports it and tests it, but no deployment uses it.

**Deviation from the preferred target:** identity is this server's own session system, not Supabase
Auth. Moving it would rewrite login, sessions, and every route that reads `ctx.session`, with no gain:
the browser already never sees the database. One identity system exists, and it is this one.

## 5. Database access

- The server is the only client. It connects with the Supabase session-pooler URL and runs SQL directly.
- `migrations/` (21 numbered files) runs at boot through `server/migrate-postgres.ts`; the Postgres path
  applied versions `0010`–`0021` on a fresh database in the verified run.
- **Row Level Security is not used and must not be added for its own sake.** There is no anonymous or
  authenticated Postgres role to police: no client holds a database credential, so PostgREST and RLS are
  outside the design. The security boundary is the API, not the database grants.
- No Supabase secret key, service-role key or anon key exists in this repository or in the bundle.

## 6. Multiplayer

- One process serves `/ws`; `server/hub.ts` keeps the sockets, `server/gateway.ts` is the optional
  separate gateway.
- An active fight or lobby keeps the socket open, and socket traffic keeps the free service awake.
- Scale-out (`HUB_MODE=remote`, Redis, several gateways) is implemented and tested but **not used**:
  the free plan runs one instance, which is what the game's single-world design wants anyway.

## 7. Environment variables

| Name                                                   | Component      | Public?         | Where                                             | Present now?       | Needed to deploy?        |
| ------------------------------------------------------ | -------------- | --------------- | ------------------------------------------------- | ------------------ | ------------------------ |
| `DATABASE_URL`                                         | server         | **secret**      | Render → Environment (asked for by the Blueprint) | **no**             | **yes**                  |
| `NODE_VERSION`                                         | Render build   | public          | `render.yaml`                                     | yes (`24`)         | yes                      |
| `NODE_ENV`                                             | server         | public          | `render.yaml`                                     | yes (`production`) | yes                      |
| `LOG_LEVEL`                                            | server         | public          | `render.yaml`                                     | yes (`info`)       | no                       |
| `PORT`                                                 | server         | public          | Render sets it                                    | automatic          | automatic                |
| `HOST`                                                 | server         | public          | default `0.0.0.0`                                 | default            | no                       |
| `MULTIVERSE_DIST`                                      | server         | public          | default `./dist`                                  | default            | no                       |
| `ALLOWED_ORIGINS`                                      | server         | public          | default empty                                     | empty              | no                       |
| `CROSS_SITE_ORIGINS`                                   | server         | public          | default empty                                     | empty              | no                       |
| `SESSION_COOKIE_SAMESITE`                              | server         | public          | default `lax`                                     | `lax`              | no                       |
| `GIT_COMMIT`                                           | build + server | public          | `render.yaml` (`$RENDER_GIT_COMMIT`)              | yes                | no                       |
| `METRICS_TOKEN`                                        | server         | secret          | optional                                          | no                 | no                       |
| `REDIS_URL`, `INTERNAL_TOKEN`, `HUB_MODE`, `GATEWAY_*` | server         | secret / public | optional scale-out                                | no                 | no                       |
| `VITE_API_BASE`, `VITE_BASE_PATH`, `VITE_WS_URL`       | client build   | public          | not set: one origin                               | no                 | **no — must stay empty** |
| `FIREBASE_*`, `CLOUDFLARE_*`                           | —              | —               | removed                                           | no                 | no                       |

The full list with defaults is in `ENVIRONMENT_CONFIGURATION.md`; the sample file is `.env.example`.

## 8. Production URLs

| Purpose                   | URL                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------- |
| Game                      | `https://<service-name>.onrender.com/` — set by Render when the service is created |
| Server status page        | `https://<service-name>.onrender.com/status`                                       |
| Health (for the platform) | `https://<service-name>.onrender.com/api/health/ready`                             |
| Identity and version      | `https://<service-name>.onrender.com/api/version`                                  |
| Old, frozen, not the game | `https://jiinzaa-creates.github.io/aotm/`                                          |

No URL here is live yet.

## 9. Security boundaries

- One origin: no CORS, no third-party cookie, no allow-list to keep in step.
- The browser receives HTML, JS, CSS and JSON. It never receives a credential for the database.
- Session cookie: `HttpOnly`, `Secure` in production, `SameSite=Lax`.
- Every rule, roll, reward, price, loot outcome and permission is computed on the server; the client
  sends intents only.
- Secrets live in Render's environment, never in git and never in a `VITE_*` value.

## 10. Remaining limitations

1. **Nothing is live.** A Render account and the Supabase password are still needed.
2. The free plan sleeps after 15 idle minutes (about a minute to wake) and has 750 instance hours a
   month, 512 MB and 0.1 CPU.
3. One instance: no horizontal scaling. The gateway mode exists for that day, with Redis.
4. The filesystem is ephemeral. `DATABASE_URL` must always be set, or the server falls back to SQLite
   and loses data on the next wake.
5. No custom domain, no CDN, no TLS termination of its own beyond Render's.
6. Supabase, its pooler and TLS have never been contacted from this repository; the first real deploy
   is their first test.
