# Deployment status

Last checked: 2026-12-10, after M55 removed Cloudflare and the two static hosts.

## 1. Summary

| Question                             | Answer                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Is the game live on a public URL?    | **No.** No server is hosted, so no URL plays the game                                                                                 |
| What is the release architecture?    | **One Render web service** (server + client on one origin) with **Supabase Postgres** (`render.yaml`)                                 |
| Is that service running?             | **No.** It needs a Render sign-in and the Supabase password; `RENDER_RELEASE.md` lists both steps                                     |
| Is a backend config in place?        | **Yes** — `render.yaml`: free plan, Node 24, `npm start`, health check `/api/health/ready`, `DATABASE_URL` asked for in the dashboard |
| Is the config checked automatically? | **Yes** — `tests/render-config.test.ts` runs in `npm test`, and `ci.yml` runs `npm test` on every push                                |
| Does the deploy run on its own?      | **No.** `ci.yml` is the only workflow; it builds and tests, and never touches a host                                                  |
| Is Cloudflare part of the project?   | **No.** Worker, container config, workflow, scripts, tests and dependencies were removed in M55                                       |
| Is Firebase part of the project?     | **No.** Only Hosting was ever configured, and it was removed in M55; no Firebase SDK, Auth or Firestore is used anywhere              |
| Is GitHub Pages still reachable?     | **Yes, frozen** — <https://jiinzaa-creates.github.io/aotm/> still answers with its last artifact and has no server behind it          |
| Supabase                             | project `lmfadecrcxxgavdmjssx` exists and is healthy (Postgres 17, `us-east-2`); no connection has been made from this repository     |
| Is a custom domain configured?       | **No**                                                                                                                                |

## 2. What was live, and why it was not playable

GitHub Pages published `dist/` from M49 to M54. The page loaded, its assets loaded, and
`scripts/verify-pages.mjs` passed with six requests. It could not play: a static host serves files only,
so `/api/bootstrap` answered 404 and the page showed "The doors are closed / Request failed (404)".

Two client bugs were found that way and fixed:

| Bug                                        | Symptom                                                                                                                          | Fix                                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Same-origin API calls dropped the sub-path | the page asked `github.io/api/bootstrap`, the domain root, which is not this project                                             | `web/src/env.ts` keeps `__BASE_PATH__`, so the client asks `/aotm/api/…` and `/aotm/ws`; a server at `/` is unchanged (ba2031a) |
| A non-JSON body crashed the request        | "Unexpected token '<', \"<!doctype \"… is not valid JSON" instead of the status, because Pages answers an unknown path with HTML | `web/src/api.ts` parses only JSON and otherwise reports `Request failed (404)` (4405840)                                        |

The session is now `SameSite=Lax` on one origin, so the cross-site work from M50 (CORS allow-list,
`SameSite=None`) is no longer used by any deployment. The code and its tests stay: they are what a
page on another origin would need.

## 3. What is verified

Run on 2026-12-10 from a clean working tree, Node 24.22.1:

| Check                                                                          | Result                                                                                   |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `npm ci` from `package-lock.json`                                              | exit 0                                                                                   |
| `npm run format:check`, `typecheck`, `lint`                                    | exit 0                                                                                   |
| `npm test`                                                                     | all pass, 0 fail (count in §4 of the handoff)                                            |
| `npm run balance:band`, `--seed 7`                                             | 20/20 bosses inside the band                                                             |
| `npm run build`                                                                | `dist/` written                                                                          |
| Production boot on a real Postgres cluster (embedded, throwaway)               | migrations `0010`–`0021` applied; `server_ready` with `"db":"ok"`, `"dbKind":"postgres"` |
| `npm run probe`, `npm run smoke`, `npm run release -- --verify` on that server | `"ok": true`; `ALL CHECKS PASSED`; `Deploy check passed`                                 |
| `/`, `/api/bootstrap`, `/character` on that server                             | 200, 200, 200                                                                            |

## 4. What is not verified

- **Supabase itself.** No connection has been made: the password is not in this repository, and no tool
  here can read it. The pooler host and TLS are untested.
- **Render.** No service exists, no dashboard access, so build and start on that platform are untested.
- **Gameplay on a public URL.** None, because no server is hosted.
- **Mobile layout.** The page was checked at one window size.

## 5. Next

Follow [RENDER_RELEASE.md](RENDER_RELEASE.md): copy the Supabase session-pooler string, then create the
Blueprint on Render. When the service says **Live**, `npm run probe`, `npm run smoke` and
`npm run release -- --verify` on its URL are the three checks that prove the deploy.
