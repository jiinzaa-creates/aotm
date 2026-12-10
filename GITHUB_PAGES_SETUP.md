# GitHub Pages setup (retired)

> **Retired in M54.** The client now deploys to Firebase Hosting: `.github/workflows/deploy.yml` and
> `firebase.json`. The Pages site at <https://jiinzaa-creates.github.io/aotm/> still answers with the
> last artifact it received, but no run updates it. This file is kept as the record of the Pages
> setup, and of what breaks if that site is used again. For the current deploy, read
> [DEPLOYMENT_ARCHITECTURE.md](DEPLOYMENT_ARCHITECTURE.md).

## 1. State when it was retired (2026-12-10)

| Item          | State                                                            |
| ------------- | ---------------------------------------------------------------- |
| Repository    | `jiinzaa-creates/aotm` — **public** (was private; see below)     |
| Pages site    | **enabled, then retired**, build type `workflow`, HTTPS enforced |
| Live URL      | <https://jiinzaa-creates.github.io/aotm/> — frozen               |
| First deploy  | run 48455957793, `success`                                       |
| Workflow file | `.github/workflows/deploy.yml`, which now targets Firebase       |

A private repository needs a plan that includes Pages (Pro, Team or Enterprise); without one, Pages
answers "Your current plan does not support GitHub Pages for this repository." The repository was
made public to clear that blocker. Every tracked file was scanned for keys and tokens first: only
placeholders in docs and tests matched, `.env` is not tracked, and no database file is tracked.
Making it private again is a one-step change, but Pages then stops.

## 2. What the workflow did

This was `.github/workflows/deploy.yml` before M54. The file now publishes to Firebase Hosting, so
none of these steps remain:

1. `actions/configure-pages@v5` works out the base path (`/aotm` for a project site, empty for a user
   site or a custom domain at the root).
2. The same gate as `ci.yml`: Prettier check, type check, lint, tests, and the balance band at seeds
   1 and 7.
3. `npm run build` with `VITE_BASE_PATH` and `VITE_API_BASE` from the repository settings.
4. `npm run release -- --skip-build` writes `dist/release.json` (version, content version, commit).
5. `actions/upload-pages-artifact@v3` uploads `dist/`.
6. `actions/deploy-pages@v4` publishes it to the `github-pages` environment.
7. `node scripts/verify-pages.mjs <page_url>` fetches the published page, every script, stylesheet
   and icon it names, `404.html` and `release.json`, and fails the run if one is missing.

Permissions are `contents: read`, `pages: write`, `id-token: write`. No secret is printed or needed
for publishing: the deploy action uses the run's own OIDC token.

## 3. Enable Pages (owner action, one time — no longer used)

1. Repository → **Settings → Pages**.
2. **Build and deployment → Source: GitHub Actions**. (Do not pick "Deploy from a branch"; the
   workflow uploads an artifact instead.)
3. On the game server, set `CROSS_SITE_ORIGINS=https://<owner>.github.io` and
   `SESSION_COOKIE_SAMESITE=none`, so the page can call the API and open the socket with a session
   cookie. The boot log warns if the list is set but the cookie is still `Lax`.
4. Repository → **Settings → Secrets and variables → Actions → Variables → New repository
   variable**:
   - `VITE_API_BASE` = `https://<game-server-host>` (no trailing slash). Leave it empty when the
     same server will serve the page (topology A).
   - Optional `VITE_WS_URL` if the socket lives on another host or path.
5. Push to `main`. The first successful run prints the URL in the deploy job summary.

The first run may pause with "github-pages environment is waiting for review" if an environment
protection rule was added. Approve it, or remove the rule.

## 4. Base path and routing (Pages only)

- A project site lives at `https://<owner>.github.io/aotm/`, so the build must know it. The workflow
  passes the path from `configure-pages`; do not hardcode `aotm` in a file.
- A user site (`<owner>.github.io`) or a custom domain at the root gets an empty base.
- The client has no URL routes: every screen is a phase of one page. A refresh or a deep link at
  `/aotm/anything` is answered by Pages with `404.html`, which is a copy of `index.html`, so the
  client boots. No redirect rules or history fallback are needed.
- `.nojekyll` is written into `dist/` so Pages does not drop files whose names start with `_`.

## 5. Custom domain on Pages (not planned)

1. Settings → Pages → Custom domain: enter `game.example.com`, save. Pages writes a `CNAME` file into
   the published artifact.
2. DNS at the domain provider:
   - Subdomain: `CNAME game → jiinzaa-creates.github.io`
   - Apex: `A 185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` (and the
     matching `AAAA` records `2606:50c0:8000::153`, `:8001::153`, `:8002::153`, `:8003::153`).
3. Wait for the DNS check, then tick **Enforce HTTPS**.
4. Rebuild with the domain as the base (the workflow gets it from `configure-pages` automatically).
5. Change `VITE_API_BASE` to the game server's HTTPS origin and add the new origin to the server's
   `ALLOWED_ORIGINS`.

No domain is configured today. Do not claim otherwise.

## 6. Reproduce a Pages deployment

```bash
npm ci
npm run format:check && npm run typecheck && npm run lint && npm test
VITE_BASE_PATH=/aotm/ VITE_API_BASE=https://game.example.com npm run build
npm run release -- --skip-build
npx serve dist          # or any static server at /aotm/
node scripts/verify-pages.mjs http://127.0.0.1:3000/
```

The live check, while Pages was on:

```bash
node scripts/verify-pages.mjs https://jiinzaa-creates.github.io/aotm/
```

## 7. Roll back a Pages deploy

- Fast: Actions → deploy → pick the last good run → **Re-run all jobs**. It publishes that commit's
  artifact again.
- Explicit: `git revert <bad commit>` and push; the workflow rebuilds and publishes.
- Pages keeps the previous artifact only until the next deploy, so the re-run must happen before a
  newer push.

## 8. Common Pages failures

| Symptom                                     | Cause                                                        | Fix                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Page loads with no styles or a blank screen | wrong base path                                              | check `configure-pages` ran and `VITE_BASE_PATH` reached `npm run build`                   |
| "The doors are closed" on the page          | client loaded, server unreachable                            | `VITE_API_BASE` wrong, or the server is down; this is a backend fault, not a hosting fault |
| Login fails with 401 on `*.github.io`       | cross-site cookie blocked                                    | see `BACKEND_HOSTING_PLAN.md` §6                                                           |
| 404 on every asset                          | Pages not set to GitHub Actions, so it built from a branch   | set the source to GitHub Actions                                                           |
| Verify step fails on `release.json`         | manifest not uploaded or the deploy served an older artifact | re-run the build job                                                                       |
