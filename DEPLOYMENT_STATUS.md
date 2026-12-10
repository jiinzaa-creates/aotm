# Deployment status

Last checked: 2026-12-10. Facts only; nothing here is inferred from a plan.

## 1. Summary

| Question                                    | Answer                                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Is the game on a public URL?                | **No.**                                                                                                                                                      |
| Is GitHub Pages enabled?                    | **No.** The Pages API answers 404 for `jiinzaa-creates/aotm`.                                                                                                |
| Is the deploy workflow written?             | **Yes** — `.github/workflows/deploy.yml`, committed locally, **not pushed**.                                                                                 |
| Does the client build for a Pages sub-path? | **Yes** — `VITE_BASE_PATH=/aotm/ npm run build` produced `dist/` with `/aotm/assets/…` URLs, `404.html` and `.nojekyll`.                                     |
| Do the published files pass the check?      | **Yes, against a local static server** that mimics Pages (`/aotm/`, unknown path → `404.html`). Not against a real Pages URL.                                |
| Is the backend hosted anywhere public?      | **No.**                                                                                                                                                      |
| Can the Pages page log a player in?         | **Not yet.** Cross-site cookies are blocked by browsers; the server needs CORS with credentials and an origin allow-list (see `BACKEND_HOSTING_PLAN.md` §6). |

## 2. Exact blockers

1. **The repository is private.** GitHub Pages for a private repository needs Pro, Team or
   Enterprise. On the free plan the repository must be public. Owner decision.
2. **Pages is not enabled.** Settings → Pages → Source: GitHub Actions. Owner action, one click,
   after item 1.
3. **Nothing is pushed.** This branch has the workflow, the client changes and the docs; `main` does
   not. The deploy workflow only runs on `main` (or by hand), so the first real deploy needs a push.
4. **No game server is deployed.** The server, database and socket have no public host. Without one,
   the Pages page shows "The doors are closed" by design, and that is the honest state: the frontend
   loaded, the backend did not.
5. **No `VITE_API_BASE` variable** exists in the repository. It can only point at a server that is
   running.

## 3. What was verified locally

| Check                                                       | Result                                                                                            |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run typecheck`                                         | exit 0                                                                                            |
| `npm run lint`                                              | exit 0                                                                                            |
| `npx prettier --check .`                                    | exit 0                                                                                            |
| `npm test`                                                  | 256 pass, 0 fail                                                                                  |
| `VITE_BASE_PATH=/aotm npm run build`                        | exit 0; `dist/index.html` names `/aotm/assets/…`; `404.html` and `.nojekyll` written              |
| `VITE_API_BASE=https://game.example.com npm run build`      | exit 0; the URL is present in the bundle                                                          |
| `VITE_API_BASE=http://… npm run build` (production)         | **fails on purpose** — "must use https in a production build"                                     |
| `node scripts/verify-pages.mjs http://127.0.0.1:4321/aotm/` | passed, 6 requests                                                                                |
| Deep link `/aotm/character` on that server                  | 404 status with the app shell as the body, which is what Pages does; the browser renders the game |

## 4. What was not verified

- A real `*.github.io` URL. Pages is off and the repository is private.
- A real GitHub Actions run of `deploy.yml`. The workflow was not executed on GitHub.
- The client in a browser at the Pages path. Only the files and their content types were checked.
- Login across origins. The code path exists (`credentials: 'include'`, absolute URLs) but the server
  has no CORS support yet, so this would fail today.
- A staging or production server deployment.

## 5. To finish (in order)

1. Decide on repository visibility or plan, so Pages can be enabled.
2. Deploy the game server (`BACKEND_HOSTING_PLAN.md` §4) and note its HTTPS origin.
3. Add the origin to the server's `ALLOWED_ORIGINS`, and add the CORS + cookie work in
   `BACKEND_HOSTING_PLAN.md` §6 if the client stays on Pages.
4. Add the repository variable `VITE_API_BASE`.
5. Push to `main`; approve the `github-pages` environment if it asks.
6. Confirm the run's verify step passed and open the URL.
