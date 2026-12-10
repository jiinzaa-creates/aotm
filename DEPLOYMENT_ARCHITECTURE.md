# Deployment architecture — Age of the Multiverse

Written 2026-12-10, rewritten in M55 after Cloudflare was removed from the project. Everything here is
read from the code and the files in this repository, not from older plans.

## 1. The repository

| Item            | Value                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| Owner / name    | `jiinzaa-creates/aotm`                                                                                         |
| Visibility      | **public** (Pages needed a public repository in M49; it stays public and costs nothing)                        |
| Default branch  | `main`                                                                                                         |
| Host            | **one Render web service**: it runs the server and serves the built client, so there is one origin and one URL |
| Workflows       | `ci.yml` only, on every push and pull request                                                                  |
| Runtime         | Node ≥ 24, npm, TypeScript run directly on Node (type stripping)                                               |
| Package manager | npm (`package-lock.json`)                                                                                      |

GitHub is source control and the build gate. It is not the production host, and no second frontend
deployment exists.

## 2. What the code is

| Layer          | Where                                | Detail                                                                                                                                                                     |
| -------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser client | `web/` → `dist/`                     | React 19 + Vite 7. One page shell; the screens are phases of `App.tsx` (auth → character gate → game), not URL routes. Assets are hashed files under `dist/assets/`        |
| Game server    | `server/`                            | Authoritative. One `node:http` server on `PORT` (default 8787). Serves `/api/*`, `/ws` (WebSocket hub), `/status`, `/metrics`, and the built client from `MULTIVERSE_DIST` |
| Data           | `server/db.ts`                       | Postgres when `DATABASE_URL` is set, SQLite file otherwise. Migrations in `migrations/`                                                                                    |
| Realtime       | `server/hub.ts`, `server/gateway.ts` | Embedded hub by default; `HUB_MODE=remote` moves `/ws` to a separate gateway process (needs Redis). Cross-instance messages go through `server/bus.ts`                     |
| Auth           | `server/auth.ts`, `server/http.ts`   | Opaque session token in an `HttpOnly; SameSite=Lax` cookie, scoped to the serving host. Every rule, roll and reward is computed on the server                              |
| Build output   | `npm run build`                      | `dist/index.html`, `dist/assets/*`, `dist/favicon.svg`, `dist/art/*`, `dist/release.json`, plus `dist/404.html` and `dist/.nojekyll` (harmless for any static host)        |

## 3. One topology, one origin

```
player ──HTTPS──▶ Render web service (one Node process)
                    │  /            dist/ — the built client
                    │  /api/*       the game server, authoritative
                    │  /ws          the socket (embedded hub)
                    └──TLS 5432──▶ Supabase Postgres 17 (session pooler)
```

- The page and the API share an origin, so the session cookie stays `SameSite=Lax`, no CORS applies and
  `CROSS_SITE_ORIGINS` stays empty.
- `render.yaml` describes the service. `npm run start` does the same thing on any machine.
- The Dockerfile describes the same process for a local `docker compose`.

There is no second hosting layer to keep in step, so a client build and a server deploy are the same
deploy.

### Why not a separate static host

An earlier design published `dist/` to GitHub Pages, then to Firebase Hosting, and pointed the page at a
server on another origin with `VITE_API_BASE`. That split cost more than it gave: a second set of
credentials, CORS, `SameSite=None` cookies, and two deploys to keep in step. One process removes all of
it. `VITE_API_BASE` and `VITE_BASE_PATH` still exist for a page served elsewhere, but nothing in the
release path uses them.

## 4. Data flow and caching

| Path                  | Served by                                              | Cache                               |
| --------------------- | ------------------------------------------------------ | ----------------------------------- |
| `/` and unknown paths | server → `dist/index.html`                             | no-store, so a release is picked up |
| `/assets/*`           | hashed filenames                                       | immutable, one year                 |
| `/api/*`              | server, `no-store` unless the route declares an `etag` | short                               |
| `/ws`                 | server hub                                             | n/a                                 |
| `/release.json`       | server                                                 | short; the deploy gate reads it     |

`npm run release -- --verify <url>` compares a target's `/api/version` with the local manifest. That
gate works wherever the server serves the page, which is every deployment this repository describes.

## 5. Environments

| Environment | Client                                   | Server                       | Data                         |
| ----------- | ---------------------------------------- | ---------------------------- | ---------------------------- |
| development | `npm run dev` (Vite 3000, proxy to 8787) | `npm run server`             | `./data/multiverse.db`       |
| staging     | the same build, a second Render service  | same start command           | separate Postgres database   |
| production  | the Render service's own `dist/`         | `NODE_ENV=production`, HTTPS | Postgres with `DATABASE_URL` |

Values and secrets are listed in `ENVIRONMENT_CONFIGURATION.md`; the release steps are in
`RENDER_RELEASE.md`.

## 6. What this change added and removed

Kept from earlier milestones, still used:

- `web/src/env.ts`: the one place that decides where the server is.
- `web/vite.config.ts`: `VITE_BASE_PATH` (validated), `VITE_API_BASE` (validated, https-only in a
  production build), `VITE_WS_URL`, and the plugin that writes `404.html` and `.nojekyll`.
- `web/src/api.ts`: absolute URLs, `credentials: 'include'`, 15 s timeout.
- `scripts/verify-pages.mjs`: checks that a published page and every asset it names exist.

Removed in M55: `wrangler.jsonc`, `cloudflare/worker.mjs`, `scripts/wrangler-config.mjs`,
`.github/workflows/cloudflare.yml`, `tests/wrangler-config.test.ts`, the Cloudflare npm scripts and dev
dependencies, `firebase.json`, `deploy.yml`, `FIREBASE_HOSTING_SETUP.md` and `GITHUB_PAGES_SETUP.md`.
[CLOUDFLARE_REMOVAL_REPORT.md](CLOUDFLARE_REMOVAL_REPORT.md) explains each one.

## 7. Limits to remember

- A free Render service sleeps after 15 quiet minutes and takes about a minute to wake.
- 750 instance hours a month for the whole workspace: one always-on service just fits (a month is at
  most 744 hours). Do not add a second free service.
- The Render filesystem is wiped on every deploy and every wake. All state is in Postgres; if
  `DATABASE_URL` is missing the server falls back to SQLite and that data is lost.
- The server logs to stdout. Render keeps the log; there is no separate log store.
