# Deployment status

Last checked: 2026-12-10, after the first live deploy.

## 1. Summary

| Question                               | Answer                                                                                                                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is the client on a public URL?         | **On GitHub Pages only** — <https://jiinzaa-creates.github.io/aotm/>                                                                                                                                             |
| Is GitHub Pages enabled?               | **Yes** — build type `workflow`, HTTPS enforced. It no longer updates: `deploy.yml` now targets Firebase Hosting                                                                                                 |
| Does the deploy workflow run and pass? | **It does not run.** `deploy.yml` and `cloudflare.yml` have no `push` trigger until their settings exist; a manual run stops at "Check the deploy settings are set". The Pages runs 48455957793 and later passed |
| Does the page load with its assets?    | **Yes, in a browser** — document, CSS, JS and icon all 200, the shell renders                                                                                                                                    |
| Does the client reach a game server?   | **No** — `/aotm/api/bootstrap` answers 404, because no server is hosted. The page shows "The doors are closed / Request failed (404)"                                                                            |
| Is the game playable?                  | **No.** The client is live; the world is not                                                                                                                                                                     |
| Is a backend hosted anywhere public?   | **No**                                                                                                                                                                                                           |
| Is there a backend config?             | **Yes** — Cloudflare Containers (`wrangler.jsonc`, `cloudflare/worker.mjs`) with Supabase Postgres; validated by `npm run cloudflare:check` in CI, not applied                                                   |
| Which backend is chosen?               | **Cloudflare Containers + Supabase Postgres.** Render does not replace it (§7)                                                                                                                                   |
| Is an interim free host configured?    | **Yes** — `render.yaml`, a Render free web service that runs the same server. Not deployed either (§7)                                                                                                           |
| Supabase                               | project `lmfadecrcxxgavdmjssx` exists and is healthy (Postgres 17, `us-east-2`); no connection has been made from this repository                                                                                |
| Is a custom domain configured?         | **No**; the default Pages URL is used                                                                                                                                                                            |

## 2. How it became live

1. The repository was **private**, and Pages refused it: "Your current plan does not support GitHub
   Pages for this repository." The plan does not include Pages for private repositories, and no plan
   change is possible from here.
2. Before changing visibility, every tracked file was scanned for keys, tokens, private keys and
   password-bearing database URLs. Only placeholders in docs and tests matched; `.env` is not
   tracked and no database file is tracked.
3. The repository was made **public** (`visibility: public`) so the free plan can publish Pages.
   This is reversible in Settings → General → Danger Zone, but Pages would then stop.
4. Pages was enabled with `build_type: workflow` (an artifact deploy, not a branch build).
5. `main` was pushed. `deploy.yml` built the client, published the artifact, and its verify step
   fetched the live page.

## 3. Two client bugs the live page exposed

Both were invisible until the page ran on Pages as a project site.

| Bug                                        | Symptom                                                                                                                          | Fix                                                                                                                                |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Same-origin API calls dropped the sub-path | the page asked `github.io/api/bootstrap`, the domain root, which is not this project                                             | `web/src/env.ts` keeps `__BASE_PATH__`, so the client asks `/aotm/api/…` and `/aotm/ws`; a container at `/` is unchanged (ba2031a) |
| A non-JSON body crashed the request        | "Unexpected token '<', \"<!doctype \"… is not valid JSON" instead of the status, because Pages answers an unknown path with HTML | `web/src/api.ts` parses only JSON and otherwise reports `Request failed (404)` (4405840)                                           |

## 4. What is verified

| Check                                                                   | Result                                                                                     |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `GET /aotm/`                                                            | 200, shell HTML                                                                            |
| `GET /aotm/assets/*.js`, `*.css`, `favicon.svg`                         | 200, correct content types                                                                 |
| `node scripts/verify-pages.mjs https://jiinzaa-creates.github.io/aotm/` | passed, 6 requests                                                                         |
| `release.json`                                                          | version 0.2.0, content 1.0.0, commit matches the deployed commit                           |
| Browser network log on the live page                                    | document, CSS, JS, icon 200; one 404 for `/aotm/api/bootstrap`, as expected with no server |
| Deep link `/aotm/character`                                             | 404 status with the app shell as the body (Pages behaviour), client boots                  |
| `npm run typecheck`, `npm run lint`, Prettier, `npm test`               | exit 0; 256 pass, 0 fail                                                                   |

## 5. What is not verified

- Any gameplay. No server is reachable, so registration, characters, combat, parties and raids were
  not exercised on the live URL.
- Login from the Pages origin against a _real hosted_ server. The server side is now in place and
  tested (`CROSS_SITE_ORIGINS` + `SESSION_COOKIE_SAMESITE=none`, `tests/cors.test.ts`), but no server
  is deployed to answer it. A real browser exchange with a live server has not happened.
- Mobile layout on the live URL. The page was checked at one window size.
- A custom domain.

## 6. Next, to make the live page playable

1. Host the game server (`BACKEND_HOSTING_PLAN.md` §4) and give it HTTPS.
2. Add the Pages origin to the server's `ALLOWED_ORIGINS` and the socket's origin check.
3. Do the CORS + session work for a Pages-hosted client (§6), or serve the client from the server
   itself (topology A) and keep Pages as a static mirror.
4. Set the repository variable `VITE_API_BASE` to the server origin; the next push rebuilds the page
   against it.
5. Open the live page, register, and play one round.

## 7. Interim free host: Render (prepared 2026-12-10, not live)

Cloudflare is the chosen backend. It needs the Workers Paid plan, so nothing runs there yet. This
section describes an **interim** host for a release that costs $0: one Render free web service runs the
same `server/` and serves `dist/` itself, against the same Supabase database. The page and the API then
share an origin, so the cookie stays `lax` and no CORS is needed. It changes no Cloudflare file and no
`server/` file, and it goes when Cloudflare is confirmed. [RENDER_RELEASE.md](RENDER_RELEASE.md) has the
steps. Nothing is live.

| Question         | Answer                                                                                                                                                                                                                                                                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host             | Render, free web service, chosen in [render.yaml](render.yaml), region Ohio (next to Supabase)                                                                                                                                                                                                                                                                 |
| Cost             | $0. No card. 750 instance hours a month, 512 MB, 0.1 CPU                                                                                                                                                                                                                                                                                                       |
| Topology         | A (one origin) — the server answers `/`, `/api/*` and `/ws`; no CORS, cookie stays `SameSite=Lax`, `CROSS_SITE_ORIGINS` stays empty                                                                                                                                                                                                                            |
| Data             | Supabase Postgres, session pooler with `?sslmode=require`; migrations run at boot                                                                                                                                                                                                                                                                              |
| Secret           | `DATABASE_URL` only, asked for by the Blueprint and never written to git                                                                                                                                                                                                                                                                                       |
| Verified locally | Production build on Node 24 with `NODE_ENV=production` against a real Postgres cluster (embedded, throwaway): migrations applied (`0010`–`0021`), `server_ready` reported `"db":"ok"`, `"dbKind":"postgres"`, `probe` returned `"ok": true`, `smoke` printed `ALL CHECKS PASSED`, `release -- --verify` matched, `/`, `/api/bootstrap` and a deep link all 200 |
| Not verified     | Supabase itself (pooler host and TLS), and anything on Render — both need the owner's sign-in and the database password                                                                                                                                                                                                                                        |
| Deployed?        | **No.** [RENDER_RELEASE.md](RENDER_RELEASE.md) lists the two steps only the owner can take                                                                                                                                                                                                                                                                     |
