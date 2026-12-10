# Deployment incident baseline

Recorded 2026-12-10 before any change in this investigation. Everything here was read from the code, the
git state or a live request; nothing is copied from older plans.

## 1. Repository and state

| Item              | Value                                                                               |
| ----------------- | ----------------------------------------------------------------------------------- |
| Repository        | `jiinzaa-creates/aotm`, public, GitHub                                              |
| Production branch | `main`                                                                              |
| Baseline commit   | `e41d718` — "ci: stop the two deploy workflows running before their settings exist" |
| Working tree      | clean; ten untracked screenshots under `docs/assets/` (not part of any commit)      |
| Remote            | `git@github.com:jiinzaa-creates/aotm.git`                                           |
| Node / npm        | v24.22.1 / 11.19.1                                                                  |
| Package manager   | npm, `package-lock.json` present and in use                                         |

## 2. Stack

| Layer     | Choice                                            | Version                                   |
| --------- | ------------------------------------------------- | ----------------------------------------- |
| Client    | React + React DOM, built by Vite                  | 19.1.1 / 7.1.3                            |
| Language  | TypeScript, run directly on Node (type stripping) | 5.9.2                                     |
| Server    | no framework: `node:http` router in `server/`     | Node 24 standard library                  |
| WebSocket | `ws`                                              | 8.18.3                                    |
| Database  | Postgres through `pg` (SQLite fallback)           | 8.23.1                                    |
| Tests     | `node:test` through `scripts/test.mjs`            | 32 test files, 281 assertions at baseline |
| Dev DB    | `embedded-postgres` for the real-Postgres suite   | 19.0.0-beta.20                            |

## 3. Structure

```
web/            React client; screens are phases of App.tsx, not routes
server/         authoritative game server: routes, hub, auth, db, game/, content/
shared/         types shared by client and server
migrations/     21 numbered .sql migrations + migrations/postgres/
scripts/        dev, build helpers, probe, smoke, release, balance, backup, admin
tests/          32 node:test files
docs/           01–08 design, QA and roadmap documents, milestone reports
render.yaml     the only deployment file after this investigation
Dockerfile      the same process as an image, for local use
.github/workflows/ci.yml
```

## 4. Deployment targets that existed at baseline

| Target                | State at baseline                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| Render                | `render.yaml` present, **not deployed at baseline**; no account access from here                      |
| Cloudflare Containers | config + workflow present, **never deployed** (Workers Paid needed, token invalid)                    |
| Firebase Hosting      | `firebase.json` + `deploy.yml` present, **never deployed** (3 values never set)                       |
| GitHub Pages          | live once, **frozen** since M54: <https://jiinzaa-creates.github.io/aotm/>                            |
| Supabase              | project `lmfadecrcxxgavdmjssx` healthy (Postgres 17.12, `us-east-2`), **never connected at baseline** |

Since this baseline, Render and Supabase went live together: the service at
<https://aotm.onrender.com> runs commit `d48519a` and uses the Supabase session pooler. `probe`, `smoke`
and `release -- --verify` passed against it on 2026-12-10. The Cloudflare, Firebase and Pages rows stay
as history: those files were removed in M55.

## 5. Environment configuration

- `server/config.ts` is the only reader of `process.env`; it validates at boot and lists every problem at
  once.
- `.env.example` lists all server values; `.env` is gitignored.
- Client build values are `VITE_BASE_PATH`, `VITE_API_BASE`, `VITE_WS_URL`; all empty by default, which
  means "same origin".
- Production needs exactly one secret from a person: `DATABASE_URL` (the Supabase session-pooler string
  with `?sslmode=require`).

## 6. Existing integrations

| Integration | Used by the code?                                             |
| ----------- | ------------------------------------------------------------- |
| GitHub      | source control and `ci.yml`; not a host                       |
| Supabase    | **only** as a Postgres URL; no SDK, Auth, Storage or Realtime |
| Firebase    | **nothing**: no SDK, no config in code, hosting config only   |
| Cloudflare  | **nothing** in `server/` or `web/`; deployment config only    |
| Render      | `render.yaml` only                                            |

## 7. Known errors at baseline

1. **No public game server.** Every static host can serve files only, so `/api/bootstrap` answers 404 and
   the page shows "The doors are closed".
2. `deploy.yml` and `cloudflare.yml` had a `push` trigger but no settings, so both failed on every push
   to `main`. Commit `e41d718` removed the trigger; both now answer `workflow_dispatch` only.
3. Three deployment paths existed for one backend (`wrangler.jsonc`, `render.yaml`, `firebase.json`), which
   is two more than the project can maintain.

## 8. Missing components

- A Render account and service (owner action).
- The Supabase database password (owner action).
- Nothing else: no token, no paid plan, no DNS change.

## 9. Immediate deployment blockers

| Blocker                                | Who can clear it | Effect                                  |
| -------------------------------------- | ---------------- | --------------------------------------- |
| Render sign-in and Blueprint deploy    | the owner        | creates the one service                 |
| Supabase session-pooler `DATABASE_URL` | the owner        | gives the server its database           |
| Cloudflare Workers Paid plan           | the owner        | **not needed** — Cloudflare was removed |

## 10. Conclusion of the baseline

The project is not broken: it builds, its tests pass, and a production build boots against a real
Postgres cluster. It does not deploy because it has no host with credentials, and because three host
configurations competed with each other. The smallest reliable correction is to keep one host, remove
the other two, and leave exactly one owner action: a Render Blueprint plus one database URL.
