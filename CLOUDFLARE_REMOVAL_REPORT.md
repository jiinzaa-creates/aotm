# Cloudflare removal report

Cloudflare was the chosen server host from M52 to M54. It never ran anything: Containers need the
Workers Paid plan, and the connected account answered `Invalid format for X-Auth-Key header` (code 6003).
M55 removes every Cloudflare dependency from the repository. This file lists each one, why it existed,
whether it blocked the deploy, and what replaced it.

## 1. Dependency inventory

| Item                                                                                                                                                                   | What it was                                                                                         | Used at runtime? | Blocked the deploy?                           | Replacement                                               | State now     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------- | --------------------------------------------------------- | ------------- |
| `wrangler.jsonc`                                                                                                                                                       | Worker + container config: image `./Dockerfile`, `max_instances: 1`, Durable Object binding, `vars` | no               | yes — paid plan, no token                     | `render.yaml`                                             | **deleted**   |
| `cloudflare/worker.mjs`                                                                                                                                                | Worker that forwarded every request and socket to one container                                     | no               | yes                                           | the server has its own `node:http` listener               | **deleted**   |
| `.github/workflows/cloudflare.yml`                                                                                                                                     | deploy job: dry run, then `wrangler deploy`                                                         | no               | yes — failed on every push at the token guard | none; `ci.yml` is the only workflow                       | **deleted**   |
| `scripts/wrangler-config.mjs`                                                                                                                                          | preflight that refused `SESSION_COOKIE_SAMESITE=none` with no origin                                | no               | no                                            | `server/config.ts` already refuses that pair at boot      | **deleted**   |
| `tests/wrangler-config.test.ts`                                                                                                                                        | 5 tests for that preflight                                                                          | no               | no                                            | `tests/render-config.test.ts` guards the new service file | **deleted**   |
| `npm run deploy:cloudflare`                                                                                                                                            | `wrangler deploy`                                                                                   | no               | yes                                           | `git push` to `main`; Render redeploys                    | **removed**   |
| `npm run cloudflare:check`                                                                                                                                             | `wrangler deploy --dry-run`                                                                         | no               | no                                            | `npm test`, `npm run build`                               | **removed**   |
| `wrangler` (devDependency)                                                                                                                                             | the CLI behind both scripts                                                                         | no               | no                                            | —                                                         | **removed**   |
| `@cloudflare/containers` (devDependency)                                                                                                                               | the base class in `worker.mjs`                                                                      | no               | no                                            | —                                                         | **removed**   |
| `ci.yml` step "Cloudflare dry run"                                                                                                                                     | ran the dry run on every push                                                                       | no               | no                                            | the build step already fails on a broken client           | **removed**   |
| Cloudflare docs (`BACKEND_HOSTING_PLAN.md`, `DEPLOYMENT_ARCHITECTURE.md`, `RENDER_RELEASE.md`, `README.md`, `DEPLOYMENT_STATUS.md`, QA rows R235/R236, QA steps 48/49) | instructions for the removed path                                                                   | no               | no                                            | rewritten for Render + Supabase                           | **rewritten** |

## 2. What still contains the word "Cloudflare"

| Where                                                           | Why it stays                                                                                                                                                                                                        |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/MILESTONE-52-PLAN.md`, `docs/MILESTONE-52-REPORT.md`      | history. They record what was built and why it did not deploy. Deleting them would falsify the record                                                                                                               |
| `docs/04-ROADMAP-AND-MVP.md` row 52                             | history; row 55 records the removal                                                                                                                                                                                 |
| `DEPLOYMENT_ARCHITECTURE.md` §6, `CLOUDFLARE_REMOVAL_REPORT.md` | the list of what was removed                                                                                                                                                                                        |
| `package-lock.json` → `pg-cloudflare@1.4.1`                     | a transitive dependency **inside `pg`**, the Postgres driver. It is a socket adapter the driver ships for that runtime; it is not a Cloudflare service, not a deploy target, and not removable without forking `pg` |

No file under `server/`, `web/`, `shared/`, `scripts/` or `migrations/` imports or mentions Cloudflare.
Checked with `grep -rIl -i "cloudflare\|wrangler\|durable"` over the source tree.

## 3. Functionality that had to be kept

| Function                | Where it lived before                  | Where it lives now                                                                                                                       |
| ----------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| One server instance     | `max_instances: 1` in `wrangler.jsonc` | one Render web service (the free plan gives one instance)                                                                                |
| Container image         | `image: ./Dockerfile`                  | not used: the service runs `npm start`; `Dockerfile` stays for local use                                                                 |
| Freeze when idle        | `sleepAfter = '30m'`                   | Render's own sleep after 15 idle minutes                                                                                                 |
| Cross-site cookie guard | `scripts/wrangler-config.mjs`          | `server/config.ts` refuses `SESSION_COOKIE_SAMESITE=none` with an empty `CROSS_SITE_ORIGINS` at boot, and `tests/cors.test.ts` covers it |
| Config check in CI      | `npm run cloudflare:check`             | `tests/render-config.test.ts` in `npm test`                                                                                              |

## 4. External configuration

- **No DNS, domain or account change was made.** Nothing was deployed to Cloudflare, so there is nothing
  to delete there. If a Worker or container exists in that account from an earlier manual attempt, it is
  outside this repository; leaving it idle costs nothing.
- The connected Cloudflare app and its API key were not used and are not needed.

## 5. Verification after removal

Run from a clean tree on Node 24.22.1:

| Check                                                                      | Result                                                                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `npm ci` after the dependency removal                                      | exit 0; `npm ls wrangler @cloudflare/containers` → empty                        |
| `npm run format:check`, `typecheck`, `lint`                                | exit 0                                                                          |
| `npm test`                                                                 | 276 tests pass, 0 fail (was 281: the 5 preflight tests went with the preflight) |
| `npm run build`                                                            | exit 0                                                                          |
| Production boot with `NODE_ENV=production` against a real Postgres cluster | `server_ready`, `"db":"ok"`, `"dbKind":"postgres"`                              |
| `npm run probe`, `npm run smoke`, `npm run release -- --verify`            | exit 0 each                                                                     |
| `git grep` for `wrangler`/`cloudflare` in code, scripts, workflows         | no match                                                                        |

Nothing in the build or the runtime needs Cloudflare. The application is host-agnostic: it needs a Node
24 process, a port, and a Postgres URL.
