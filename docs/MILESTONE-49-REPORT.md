# Milestone 49 — The client on GitHub Pages (report)

Status: ✅ the browser client is live at <https://jiinzaa-creates.github.io/aotm/>. The game itself is
not playable there yet: no server is hosted.

## 1. What shipped

| Part | Detail |
|---|---|
| Pages site | enabled with build type `workflow`, HTTPS enforced |
| Deploy workflow | `.github/workflows/deploy.yml`: gate, build for the Pages path, publish, then verify the live URL |
| Client config | `VITE_BASE_PATH` (validated), `VITE_API_BASE` (https only in a production build), `VITE_WS_URL`; all decisions in `web/src/env.ts` |
| Pages behaviour | `404.html` copy of the shell (refresh and deep links), `.nojekyll` |
| Verification | `scripts/verify-pages.mjs`: the page, every asset it names, `404.html` and `release.json` |
| Docs | `DEPLOYMENT_ARCHITECTURE.md`, `GITHUB_PAGES_SETUP.md`, `DEPLOYMENT_STATUS.md`, `ENVIRONMENT_CONFIGURATION.md`, `BACKEND_HOSTING_PLAN.md`, `PRODUCTION_RELEASE_CHECKLIST.md` |

## 2. Blockers cleared and how

1. **A private repository cannot publish Pages on this plan.** The API said so plainly. Every tracked
   file was scanned for keys, tokens, private keys and password-bearing database URLs first; only
   placeholders in docs and tests matched, `.env` and database files are not tracked. The repository
   was then made public. Making it private again stops Pages.
2. **Nothing was pushed.** `main` was 79 commits behind. The branch was pushed first, then
   `main` fast-forwarded to it.
3. **Pages was off.** Enabled through the API with `build_type: workflow` before the push, so
   `configure-pages` had a site to read.

## 3. Two bugs only the live page could show

- The client asked `github.io/api/bootstrap` and dropped `/aotm/`. An absolute API path at a project
  site leaves the project. Fixed by keeping the build's base path on same-origin calls (ba2031a).
- Pages answers an unknown path with HTML, and the client parsed every body as JSON, so the player
  saw `Unexpected token '<'`. Fixed by parsing only JSON and reporting the status (4405840).

## 4. Verification

| Check | Result |
|---|---|
| Deploy runs | 48455957793 (532abd3), then ba2031a and 4405840: all `success`, including the verify step |
| CI runs | same three commits: all `success` |
| Live page in a browser | document, CSS, JS, icon 200; shell renders "The doors are closed / Request failed (404)" |
| Network log | one expected 404: `/aotm/api/bootstrap` |
| `verify-pages.mjs` | passed, 6 requests |
| Deep link `/aotm/character` | 404 status with the shell body, client boots |
| Local gate | typecheck, lint, Prettier, 256 tests: all pass |

## 5. What remains

The world needs a host. The server is a long-lived Node process with WebSockets and a database;
Pages cannot run it. `BACKEND_HOSTING_PLAN.md` names the work: a host, HTTPS, the database, then CORS
with credentials (or a bearer token) so a Pages-hosted client can hold a session, and
`VITE_API_BASE` set to that origin.
