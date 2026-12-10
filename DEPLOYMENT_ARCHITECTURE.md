# Deployment architecture — Age of the Multiverse

Written 2026-12-10 after reading the repository, `package.json`, `web/vite.config.ts`,
`server/index.ts`, `server/http.ts`, `server/config.ts` and the existing workflow.
Everything here is read from the code, not from older plans.

## 1. The repository

| Item            | Value                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Owner / name    | `jiinzaa-creates/aotm`                                                                                                                                                                           |
| Visibility      | **public** since 2026-12-10 (a free plan cannot publish Pages from a private repository)                                                                                                         |
| Default branch  | `main`                                                                                                                                                                                           |
| Client host     | **Firebase Hosting** (`firebase.json`), published by `deploy.yml`. GitHub Pages is **retired**: it still answers at <https://jiinzaa-creates.github.io/aotm/> with the last artifact it received |
| Chosen backend  | **Cloudflare Containers + Supabase Postgres** (B0). Nothing is deployed (§4)                                                                                                                     |
| Interim host    | **Render free web service** (`render.yaml`), for a release that costs $0 (B0i). Not deployed either                                                                                              |
| Workflows       | `ci.yml` (every push) and `deploy.yml` (push to `main` or manual)                                                                                                                                |
| Runtime         | Node ≥ 24, npm, TypeScript run directly on Node (type stripping)                                                                                                                                 |
| Package manager | npm (`package-lock.json`)                                                                                                                                                                        |

## 2. What the code is

| Layer          | Where                                | Detail                                                                                                                                                                     |
| -------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser client | `web/` → `dist/`                     | React 19 + Vite 7. One page shell; the screens are phases of `App.tsx` (auth → character gate → game), not URL routes. Assets are hashed files under `dist/assets/`        |
| Game server    | `server/`                            | Authoritative. One `node:http` server on `PORT` (default 8787). Serves `/api/*`, `/ws` (WebSocket hub), `/status`, `/metrics`, and the built client from `MULTIVERSE_DIST` |
| Data           | `server/db.ts`                       | Postgres when `DATABASE_URL` is set, SQLite file otherwise. Migrations in `migrations/`                                                                                    |
| Realtime       | `server/hub.ts`, `server/gateway.ts` | Embedded hub by default; `HUB_MODE=remote` moves `/ws` to a separate gateway process (needs Redis). Cross-instance messages go through `server/bus.ts`                     |
| Auth           | `server/auth.ts`, `server/http.ts`   | Opaque session token in an `HttpOnly; SameSite=Lax` cookie, scoped to the serving host. Every rule, roll and reward is computed on the server                              |
| Build output   | `npm run build`                      | `dist/index.html`, `dist/assets/*`, `dist/favicon.svg`, `dist/art/*`, `dist/release.json`, plus `dist/404.html` and `dist/.nojekyll` (kept for any static host)            |

## 3. The central fact

A static host serves **files only**. Firebase Hosting is the one used now; GitHub Pages was the
first one and is retired. Neither can run the Node process, hold a database, keep a WebSocket open,
sign a session cookie, roll loot or arbitrate a fight. The client without the server can show its
shell and nothing more: `GET /api/bootstrap` fails and `App.tsx` renders "The doors are closed".

So the static host is only a **hosting layer for the client**, and the game server lives elsewhere.

## 4. Two supported topologies

### A. One origin (what the container image does today) — recommended

```
player ──HTTPS──▶ Node server ──▶ Postgres or SQLite volume
                    │  /api/*        (authoritative)
                    │  /ws
                    └─ serves dist/ (the same client build)
```

- Cookies stay `SameSite=Lax`, same origin, no CORS, no third-party cookie rules.
- `Dockerfile` and `docker-compose.yml` already describe this; `npm run start` does it without Docker.
- A static host is not involved. Firebase Hosting can still serve a landing page.

### B0. Supabase + Cloudflare (the chosen backend)

```
player ──HTTPS──▶ Firebase Hosting (client)
      └──HTTPS/WSS──▶ Cloudflare Worker ──▶ one container (this repo's Dockerfile)
                                              └──TLS──▶ Supabase Postgres 17
```

`cloudflare/worker.mjs` and `wrangler.jsonc` describe the Worker, the container and the Durable Object
that keeps exactly one instance. The database is Supabase project `lmfadecrcxxgavdmjssx` (Postgres 17,
`us-east-2`) reached through its session pooler with `?sslmode=require`.
The Worker's `CROSS_SITE_ORIGINS` is passed at deploy time from the repository variable
`FIREBASE_PROJECT_ID` (`https://<project>.web.app`), so it always names the current Hosting site.
Containers need the Workers Paid plan. Nothing is deployed; `BACKEND_HOSTING_PLAN.md` §5 lists the
exact blockers.

### B0i. The interim free host — Render (`render.yaml`)

Cloudflare Containers need the Workers Paid plan. While that plan is not paid for, a **Render free web
service** runs the same `server/` and serves the same `dist/`, with the same Supabase database. It is
an interim host, not a second architecture: it changes no Cloudflare file, no `server/` file and no
database, and it goes the moment Cloudflare is confirmed. It is topology A on other people's
hardware; the only new file is `render.yaml`, and `RENDER_RELEASE.md` gives the steps. Nothing is live
there either.

### B. Static client + remote API (implemented; Firebase Hosting)

```
player ──HTTPS──▶ static client (Firebase Hosting) ──HTTPS──▶ game server ──▶ database
                          VITE_API_BASE ──────────────────────┘
                          VITE_WS_URL (optional)
```

- The client reads both addresses in `web/src/env.ts`. Firebase Hosting serves at the root, so
  `VITE_BASE_PATH` is `/`; `firebase.json` rewrites an unknown path to the shell; `404.html` and
  `.nojekyll` stay in the build for any other static host.
- Requests go to `VITE_API_BASE` with `credentials: 'include'`, and the socket to
  `VITE_API_BASE` (http→ws) or `VITE_WS_URL`.
- **This needs one server change that is not in place yet:** the server answers with
  `SameSite=Lax` cookies and no CORS headers. A client on another site, such as
  `<project>.web.app`, is a different site, so login would fail in Safari (third-party cookies
  blocked) and in Chrome's default cookie policy. This is listed in `BACKEND_HOSTING_PLAN.md` §6 as the work item, with the two honest
  options (a bearer token for the static client, or `SameSite=None; Secure` + CORS + a strict origin
  allow-list). Do not flip the cookie flags without that work: it widens exposure for every
  deployment.

## 5. Data flow and caching

| Path                  | Served by                                                               | Cache                               |
| --------------------- | ----------------------------------------------------------------------- | ----------------------------------- |
| `/` and unknown paths | server → `dist/index.html`; Firebase Hosting → the `index.html` rewrite | no-store, so a release is picked up |
| `/assets/*`           | hashed filenames                                                        | immutable, one year                 |
| `/api/*`              | server, `no-store` unless the route declares an `etag`                  | short                               |
| `/ws`                 | server hub                                                              | n/a                                 |
| `/release.json`       | server                                                                  | short; the deploy gate reads it     |

`npm run release -- --verify <url>` compares a target's `/api/version` with the local manifest. That
gate only works where the server serves the page; on Firebase Hosting, `scripts/verify-pages.mjs`
checks the published files instead.

## 6. Environments

| Environment | Client                                                                                                                                   | Server                            | Data                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------- |
| development | `npm run dev` (Vite 3000, proxy to 8787)                                                                                                 | `npm run server`                  | `./data/multiverse.db`                                     |
| staging     | a Firebase preview channel or a container at a staging host                                                                              | same image, `NODE_ENV=production` | separate Postgres database                                 |
| production  | Cloudflare container serving its own `dist/` (B0), the interim Render service (B0i), or Firebase Hosting for the page alone (topology B) | `NODE_ENV=production`, HTTPS      | Postgres with `DATABASE_URL`, backups via `npm run backup` |

Values and secrets are listed in `ENVIRONMENT_CONFIGURATION.md`.

## 7. What this change added

- `web/src/env.ts`: the one place that decides where the server is.
- `web/vite.config.ts`: `VITE_BASE_PATH` (validated), `VITE_API_BASE` (validated, https-only in a
  production build), `VITE_WS_URL`, and the plugin that writes `404.html` and `.nojekyll`.
- `web/src/api.ts`: absolute URLs, `credentials: 'include'` for a remote server, 15 s timeout.
- `.github/workflows/deploy.yml`: checks, build, publish to Firebase Hosting, then verify the live URL.
- `scripts/verify-pages.mjs`: the check that the published page and every asset it names exist.

## 8. Limits to remember

- A static host has site-size and bandwidth quotas; this build is under 1 MB of assets.
- The retired Pages path kept its own limits: 1 GB per site, 100 GB/month soft bandwidth, and a
  private repository needed a plan that included Pages.
- A static host has no logging beyond the workflow, so the workflow check is the only signal.
