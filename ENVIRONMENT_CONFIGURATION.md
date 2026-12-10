# Environment configuration

Two kinds of values, kept apart:

| Kind                            | Read by                                       | Lives in                                                                                                      |
| ------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Client build values**         | Vite at build time, burned into the bundle    | `VITE_*` variables in the workflow or a local shell; they are public by nature                                |
| **Server settings and secrets** | the Node process at boot (`server/config.ts`) | `.env` locally, the platform's environment variables in staging/production; never in the bundle, never in git |

`.env.example` lists every server value with a safe default. Copy it to `.env` for local work. Real
values are never committed: `.env` is gitignored and the CI/deploy workflows never read one.

## 1. Client build values

| Variable         | Default | Meaning                                                                                                  | Validated                                                                          |
| ---------------- | ------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `VITE_BASE_PATH` | `/`     | Path the page is served from. Pages passes `/aotm` for a project site                                    | must start with `/`; a missing slash fails the build                               |
| `VITE_API_BASE`  | empty   | Origin of the game server (`https://game.example.com`). Empty means the page and the API share an origin | must be an absolute `http(s)` URL; `http://` is **rejected** in a production build |
| `VITE_WS_URL`    | empty   | Full socket URL, when it is not `<API_BASE>/ws`                                                          | used as given                                                                      |

`web/src/env.ts` is the only reader. `VITE_ALLOWED_HOSTS` is different: it is a development-only
value that lets a preview hostname reach the Vite dev server.

### Setting them

- **Locally:** prefix the command, e.g.
  `VITE_BASE_PATH=/aotm/ VITE_API_BASE=https://game.example.com npm run build`.
- **CI/deploy:** repository **Variables** (`Settings → Secrets and variables → Actions → Variables`),
  read by `deploy.yml`. They are not secrets; the bundle is public.
- **Nowhere else.** A repository name in a file is a bug; the deploy takes the base path from
  `actions/configure-pages`.

## 2. Server values

| Group                   | Variables                                                                                                                      | Notes                                                                                                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime                 | `NODE_ENV`, `PORT`, `HOST`, `LOG_LEVEL`                                                                                        | `production` adds HSTS and hides stack traces                                                                                                                                                                     |
| Data                    | `DATABASE_URL`, `DATABASE_REPLICA_URL`, `DATABASE_POOL_MAX`, `DATABASE_STATEMENT_TIMEOUT_MS`, `MULTIVERSE_DB`, `SLOW_QUERY_MS` | `DATABASE_URL` switches from SQLite to Postgres; migrations run at boot                                                                                                                                           |
| Sessions                | `SESSION_TTL_HOURS`, `CHARACTER_LIMIT`                                                                                         |                                                                                                                                                                                                                   |
| Limits                  | `MAX_BODY_BYTES`, `RATE_LIMIT_USER`, `RATE_LIMIT_IP`, `RATE_LIMIT_AUTH`                                                        |                                                                                                                                                                                                                   |
| Origins                 | `ALLOWED_ORIGINS`, `CROSS_SITE_ORIGINS`                                                                                        | `ALLOWED_ORIGINS` names hosts a proxy may forward. `CROSS_SITE_ORIGINS` names full origins (`https://<owner>.github.io`) of a client on another site; they get CORS with credentials on `/api` and may open `/ws` |
| Session cookie          | `SESSION_COOKIE_SAMESITE`                                                                                                      | `lax` (default) keeps the browser's cross-site write protection. `none` is only for a Pages client: it always adds `Secure`, needs `CROSS_SITE_ORIGINS`, and makes the server refuse a write with no `Origin`     |
| Realtime                | `HUB_MODE`, `REDIS_URL`, `INTERNAL_TOKEN`, `GATEWAY_PORT`, `GATEWAY_SHARDS`, `GATEWAY_SHARD`, `GAME_HTTP_URL`                  | `embedded` needs nothing else                                                                                                                                                                                     |
| Ops                     | `METRICS_TOKEN`, `BACKUP_MAX_AGE_HOURS`, `TELEMETRY_RETENTION_DAYS`, `MULTIVERSE_BACKUP_DIR`, `BACKUP_KEEP`, `MULTIVERSE_DIST` | `METRICS_TOKEN` (16+ chars) turns on `/metrics`                                                                                                                                                                   |
| Hosted Postgres         | `DATABASE_URL`                                                                                                                 | For Supabase use the **session pooler** string (port 5432) with `?sslmode=require`. The boot warns when a hosted host has no `sslmode`                                                                            |
| Build-time, server side | `GIT_COMMIT`                                                                                                                   | Stamped into `/api/version` and `release.json`; the deploy sets it                                                                                                                                                |

`server/config.ts` validates these at boot and refuses to start on a bad value. It also warns about
risky combinations (for example an empty `ALLOWED_ORIGINS` behind a proxy).

## 3. Secrets policy

- Server secrets (`DATABASE_URL` with a password, `INTERNAL_TOKEN`, `METRICS_TOKEN`) go in the
  platform's environment for staging and production, and in `.env` locally.
- They never go in a `VITE_*` value: every `VITE_*` value is in the published JavaScript.
- The deploy workflow needs no application secret. Publishing uses the run's own OIDC token, and
  `permissions` are limited to `contents: read`, `pages: write`, `id-token: write`.
- A leaked value is rotated at the provider, then in the platform's environment. Rotating is cheaper
  than auditing: treat any secret that reached a log as burnt.

## 4. Environments

|                 | development                       | staging                             | production                         |
| --------------- | --------------------------------- | ----------------------------------- | ---------------------------------- |
| Client          | Vite dev server, proxy to `:8787` | Pages preview or a container        | Pages, or the container's `dist/`  |
| `VITE_API_BASE` | empty                             | staging server origin               | production server origin           |
| Server          | `node server/index.ts`            | one instance, `NODE_ENV=production` | one or more instances behind HTTPS |
| Data            | `./data/multiverse.db`            | separate Postgres database          | Postgres, backed up                |
| `LOG_LEVEL`     | `debug`                           | `info`                              | `info`                             |

Keep staging and production on different databases. The migration runner is destructive on
`db:reset`; never point it at production.

## 5. Checking a configuration

```bash
npm run db:status                 # data backend and migration state
npm run probe -- https://host     # identity, version, content version
npm run smoke -- https://host     # register→play path against a live server
npm run release -- --verify https://host   # bundle commit matches the server
node scripts/verify-pages.mjs https://owner.github.io/aotm/   # published files only
```
