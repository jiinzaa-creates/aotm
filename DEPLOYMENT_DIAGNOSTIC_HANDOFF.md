# Deployment diagnostic handoff

Written 2026-12-10 for whoever finishes this deploy. It records what failed, what was repaired, what is
still missing, and the exact steps left. No secret values appear here.

## 1. Exact failure

| Question                | Answer                                                                                                                                                                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What failed?            | No deployment has ever succeeded. There is no public game server                                                                                                                                                                                                                    |
| At which stage?         | Before the first deploy: no host had its settings, and three host configurations competed                                                                                                                                                                                           |
| What failed concretely? | `deploy.yml` and `cloudflare.yml` started on every push to `main` and stopped at "Check the deploy settings are set", naming `FIREBASE_SERVICE_ACCOUNT`, `FIREBASE_PROJECT_ID`, `VITE_API_BASE`, `CLOUDFLARE_API_TOKEN`. Those values do not exist and no tool here can create them |
| Root cause              | The project needed **three** things it does not have (a Firebase service account, a Cloudflare token with a paid plan, a database password) to run **one** service. Cloudflare Containers additionally need the Workers Paid plan, which is a payment                               |
| Evidence                | Run history for `e41d718` and every earlier commit: `ci` success, `deploy` failure, `cloudflare` failure, both at the settings-guard step. `api.github.com` run list per commit                                                                                                     |
| Secondary cause         | The client was published to a static host with no server behind it, so the page reached players as "The doors are closed / Request failed (404)"                                                                                                                                    |

## 2. Repository state

| Item             | Value                                                                  |
| ---------------- | ---------------------------------------------------------------------- |
| Repository       | `jiinzaa-creates/aotm` (public)                                        |
| Branch           | `main`                                                                 |
| Baseline commit  | `e41d718`, clean tree, ten untracked `docs/assets/*.png`               |
| Framework        | React 19.1.1 + Vite 7.1.3 client; no server framework (`node:http`)    |
| Runtime          | Node 24.22.1 (the server runs TypeScript directly)                     |
| Package manager  | npm 11.19.1, `package-lock.json`                                       |
| Build            | `npm run build` → `dist/`                                              |
| Start            | `npm start` → `NODE_ENV=production node --no-warnings server/index.ts` |
| Deployment files | `render.yaml`, `Dockerfile`, `.github/workflows/ci.yml`                |
| Test command     | `npm test` (32 files) and `npm run test:postgres` (embedded Postgres)  |

## 3. Frontend

Not a failure. Build output, from this machine:

```
dist/index.html                   0.64 kB │ gzip:   0.37 kB
dist/assets/index-BM02eqSa.css   57.21 kB │ gzip:  11.33 kB
dist/assets/index-Dnrlgxac.js   437.87 kB │ gzip: 123.24 kB
✓ built in 1.36s
```

- No missing dependency, no alias, no SSR, no routing framework. Screens are phases of `App.tsx`.
- Client env values (`VITE_BASE_PATH`, `VITE_API_BASE`, `VITE_WS_URL`) are intentionally empty: the page
  and the API share one origin. Setting `VITE_API_BASE` to another host is what breaks it.

## 4. Backend

Not a failure. A production boot against a real Postgres cluster (embedded, throwaway):

```
{"versions":["0010",…,"0021"],"engine":"postgres","event":"database.migrations_applied"}
{"port":45009,"host":"127.0.0.1","env":"production","distPresent":true,"db":"ok",
 "dbKind":"postgres","allowedOrigins":[],"node":"v24.22.1","event":"server_ready"}
```

Three `config_warning` lines follow (empty `ALLOWED_ORIGINS`, no replica, embedded hub). They are normal
for one process. `probe`, `smoke` and `release -- --verify` all exit 0 against that server, and `/`,
`/api/bootstrap` and `/character` answer 200.

Supabase, TLS to the hosted pooler and the Render platform were first tested by the live deploy on
2026-12-10; §5 has the result.

## 5. Render status

| Item                | Value                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service             | `aotm` exists (Blueprint sync), plan free, **live** at <https://aotm.onrender.com> on commit `b92f237`                                                                                            |
| Type needed         | Web Service (not a Static Site)                                                                                                                                                                   |
| Repository / branch | `jiinzaa-creates/aotm` / `main`, Blueprint path `render.yaml`                                                                                                                                     |
| Plan                | free (no card)                                                                                                                                                                                    |
| Region              | Ohio (next to Supabase `us-east-2`)                                                                                                                                                               |
| Build command       | `npm ci --include=dev --no-audit --no-fund && npm run build && GIT_COMMIT=$RENDER_GIT_COMMIT npm run release -- --skip-build`                                                                     |
| Start command       | `GIT_COMMIT=$RENDER_GIT_COMMIT npm start`                                                                                                                                                         |
| Health check        | `/api/health/ready`                                                                                                                                                                               |
| Environment         | `NODE_VERSION=24`, `NODE_ENV=production`, `LOG_LEVEL=info`, `DATABASE_URL` (secret, set in the dashboard)                                                                                         |
| Current failure     | none. The service came up on 2026-12-10 with `dbKind: postgres`                                                                                                                                   |
| Correct host        | `aws-1-us-east-2.pooler.supabase.com`, user `postgres.lmfadecrcxxgavdmjssx`, port `5432`, `?sslmode=require`                                                                                      |
| TLS                 | `server/pg-worker.mjs` removes `sslmode` and passes `ssl: { rejectUnauthorized: false }`: the pooler chain is not in the system CA store, which stopped the boot with `SELF_SIGNED_CERT_IN_CHAIN` |
| Readiness now       | `GET /api/health/ready` → `ready:true`, database ok, migrations up to date (`applied 12`, `pending 0`, `current 0021`)                                                                            |
| Verified from here  | `npm run probe` exit 0 (commit `b92f237`), `npm run smoke` `ALL CHECKS PASSED`, `npm run release -- --verify` `Deploy check passed`                                                               |

## 6. Supabase status

| Item                            | Value                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------ |
| Project                         | `lmfadecrcxxgavdmjssx`, Postgres 17.12, `us-east-2`, `ACTIVE_HEALTHY`                            |
| Connection from this repository | **none, ever**                                                                                   |
| Connection string needed        | session pooler, port `5432`, host like `aws-0-us-east-2.pooler.supabase.com`, `?sslmode=require` |
| Direct host                     | `db.<ref>.supabase.co` is IPv6-only; do not use it                                               |
| Migrations                      | 21 numbered files; the Postgres backend applies `0010`–`0021` on a fresh database at boot        |
| Auth                            | not used: the server has its own sessions (`server/auth.ts`)                                     |
| RLS                             | not used, and no policy should be added: no browser client holds a database credential           |
| Missing credential              | the database password. **Reset it** in the dashboard if it was ever pasted into a chat           |
| Risk                            | the free project pauses after 7 days of inactivity                                               |

## 7. Firebase status

| Service                                                     | Used?                                              |
| ----------------------------------------------------------- | -------------------------------------------------- |
| Hosting                                                     | was configured, never deployed; **removed in M55** |
| Auth, Firestore, Storage, Realtime DB, Messaging, Analytics | never configured, never imported                   |

No Firebase SDK is a dependency, no `firebase` import exists in `server/`, `web/` or `shared/`, and no
Firebase project holds game data. Nothing to preserve; nothing was deleted outside this repository.

## 8. Cloudflare removal status

| Item                                                                                                                                          | State                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wrangler.jsonc`, `cloudflare/worker.mjs`, `scripts/wrangler-config.mjs`, `.github/workflows/cloudflare.yml`, `tests/wrangler-config.test.ts` | deleted                                                                                                                                                          |
| `wrangler`, `@cloudflare/containers`, `deploy:cloudflare`, `cloudflare:check`, the CI dry-run step                                            | removed                                                                                                                                                          |
| Docs naming Cloudflare                                                                                                                        | rewritten (`BACKEND_HOSTING_PLAN.md`, `DEPLOYMENT_ARCHITECTURE.md`, `RENDER_RELEASE.md`, `DEPLOYMENT_STATUS.md`, `README.md`, QA rows R235/R236, QA steps 48/49) |
| Milestone history (`docs/MILESTONE-52-*`, roadmap row 52)                                                                                     | kept as history; row 55 records the removal                                                                                                                      |
| `pg-cloudflare` in `package-lock.json`                                                                                                        | transitive inside `pg`; a socket adapter, not a service dependency                                                                                               |
| External Cloudflare account, DNS, domain                                                                                                      | untouched and not needed                                                                                                                                         |

Full detail: `CLOUDFLARE_REMOVAL_REPORT.md`.

## 9. Exact next actions

1. **Rotate the Supabase database password.** Open <https://supabase.com/dashboard/project/lmfadecrcxxgavdmjssx/settings/database>
   → _Database password_ → **Reset database password**. Copy the new password now; the dashboard does not
   show it again. Do this because an old password was pasted into a chat.
2. **Copy the session-pooler URL.** Same page → _Connection string_ → tab **Session pooler** → copy.
   For this project it reads `postgresql://postgres.lmfadecrcxxgavdmjssx:<password>@aws-1-us-east-2.pooler.supabase.com:5432/postgres`.
   Append `?sslmode=require` if it is absent. Check it before pasting it anywhere:
   `node scripts/check-database-url.mjs '<the URL>'` prints a verdict and masks the password.
3. **Create the Render service.** Open <https://dashboard.render.com/blueprint/new?repo=https://github.com/jiinzaa-creates/aotm>,
   sign in with GitHub, allow Render to read the repository, keep branch `main` and Blueprint path
   `render.yaml`, confirm the one service `aotm` on plan **free** in **Ohio**, paste the URL from step 2
   when it asks for `DATABASE_URL`, then click **Deploy Blueprint**.
4. **Watch the first build.** Render → `aotm` → **Logs**. Expected: `npm ci`, the Vite build, the release
   manifest, then `database.migrations_applied` and `server_ready` with `"db":"ok"` and
   `"dbKind":"postgres"`. If the log stops at a `ConfigError`, the message names the variable.
5. **Check the URL.** Open the service URL: the game page must render, not "The doors are closed". Open
   `/status` for the operator page.
6. **Verify from a checkout of this repository:**
   ```bash
   npm run probe -- https://<service>.onrender.com        # "ok": true
   npm run smoke -- https://<service>.onrender.com        # ALL CHECKS PASSED
   npm run release -- --verify https://<service>.onrender.com   # Deploy check passed
   ```
7. **Play one round** in a browser: register, create a character, move once, fight once. Then reload the
   page and confirm the character is still there. That proves the database, not just the server.
8. **Only if a step fails**, read §5–§6 above against the dashboard values, then the failure table in
   `RENDER_RELEASE.md` §4.

## 10. Evidence package

| Check                           | Command                                        | Result                                              |
| ------------------------------- | ---------------------------------------------- | --------------------------------------------------- |
| Install                         | `npm ci`                                       | exit 0                                              |
| Format                          | `npm run format:check`                         | exit 0, "All matched files use Prettier code style" |
| Types                           | `npm run typecheck`                            | exit 0                                              |
| Lint                            | `npm run lint`                                 | exit 0                                              |
| Unit + integration              | `npm test`                                     | 276 tests, 276 pass, 0 fail                         |
| Balance gate                    | `npm run balance:band`                         | `20/20 bosses inside the band`, exit 0              |
| Client build                    | `npm run build`                                | exit 0                                              |
| Postgres suite                  | `npm run test:postgres`                        | included in `npm test`; passes                      |
| Production boot (real Postgres) | `NODE_ENV=production DATABASE_URL=… npm start` | `server_ready`, `"db":"ok"`, `"dbKind":"postgres"`  |
| Readiness                       | `npm run probe -- <local>`                     | exit 0, `"ok": true`                                |
| End-to-end play path            | `npm run smoke -- <local>`                     | `ALL CHECKS PASSED`                                 |
| Build identity                  | `npm run release -- --verify <local>`          | `Deploy check passed`, `mismatches: []`             |
| Page and API on one origin      | `GET /`, `/api/bootstrap`, `/character`        | 200, 200, 200                                       |
| Old static page                 | `GET https://jiinzaa-creates.github.io/aotm/`  | 200 for the page, 404 for `/aotm/api/bootstrap`     |
| Render URL guess                | `GET https://aotm.onrender.com/`               | no answer (nothing deployed)                        |

### Status of every test, honestly

| Kind            | State                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------- |
| Passed          | every row above                                                                              |
| Failed          | none                                                                                         |
| Blocked         | Supabase connection, Render build and start, live gameplay: all need the owner's credentials |
| Not implemented | Supabase Auth, RLS, Firebase features (deliberately: not part of this architecture)          |
| Not tested      | mobile layout on a live URL, a custom domain, wake-from-sleep timing on Render               |
