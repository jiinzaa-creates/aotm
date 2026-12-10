# Production release checklist

Use this for every release. Copy it into the release notes and tick it off; an unticked line is a
reason not to ship, not a formality.

## 1. Before the release

- [ ] `npm ci` on a clean checkout (no stale `node_modules`).
- [ ] `npm run verify` passes: type check, lint, 256+ tests, and the balance band at seeds 1 and 7.
- [ ] `npx prettier --check .` is clean.
- [ ] The version is bumped in `package.json` if the release is not a content-only change.
- [ ] No secret is in the diff: `git diff --cached | grep -iE "password|token|secret|DATABASE_URL="`.
- [ ] The database backup is fresh (`npm run backup`, then `npm run db:status`), or the provider's
      automatic backup is younger than the release window.
- [ ] Migrations are reviewed; a destructive one has a rollback (`npm run db:rollback`).
- [ ] `MILESTONE-*` plan and report exist for the change, and the roadmap and traceability rows match.

## 2. Build

- [ ] Client: `VITE_BASE_PATH` and `VITE_API_BASE` are set for the target. A production build refuses
      `http://`.
- [ ] `npm run build` succeeds; `dist/` has `index.html`, `assets/`, `404.html`, `.nojekyll`.
- [ ] `npm run release -- --skip-build` writes `dist/release.json` with this commit.
- [ ] Bundle size is sane: about 440 kB of JavaScript and 57 kB of CSS before gzip.

## 3. Deploy

Topology A (one origin, the container serves the page):

- [ ] Image built from this commit; `GIT_COMMIT` set.
- [ ] Environment variables from `ENVIRONMENT_CONFIGURATION.md` are present, and `NODE_ENV=production`.
- [ ] Migrations applied (boot does it; check the log line).
- [ ] Rolling deploy finished; no instance left on the old image.

Topology B (Pages client + remote API):

- [ ] The repository variable `VITE_API_BASE` points at the live server.
- [ ] `deploy.yml` run on `main` is green, including the "Check the published page" step.
- [ ] The Pages origin is in the server's `ALLOWED_ORIGINS` and the hub's origin allow-list.

## 4. Verify after the deploy

- [ ] `npm run probe -- https://<host>` reports the expected commit and content version.
- [ ] `npm run release -- --verify https://<host>` passes.
- [ ] Pages only: `node scripts/verify-pages.mjs https://<pages-url>` passes.
- [ ] Open the page: it reaches the login screen (not "The doors are closed").
- [ ] Register a throwaway account, create a character, walk one exploration round, fight once,
      open inventory, open the map, log out and back in.
- [ ] Refresh on a deep link and use back/forward once.
- [ ] Watch the browser console: no failed `/api` or `/ws` request other than the expected ones.
- [ ] Check the client at phone width and at desktop width.
- [ ] `/status` reports healthy and `/api/version` matches the release.
- [ ] A party or raid action still resolves on the server (join a party, hit once, see the log entry).

## 5. Roll back

- Client only: re-run the previous successful `deploy` run (Pages), or redeploy the previous image.
- Server: redeploy the previous image. If the database moved forward, `npm run db:rollback` first.
- Database: `npm run restore -- <snapshot> --force` with the server stopped (`--force` is required
  when `NODE_ENV=production`), then start it and run the smoke path again. Postgres restores belong to
  the provider's snapshot or `pg_restore`.
- State it in the release notes: what was live, for how long, and what players could have seen.

## 6. After the release

- [ ] Note the commit, the deploy run URL, the page URL and the time in the milestone report.
- [ ] Keep the previous backup until the next release passes verification.
- [ ] If anything was skipped above, write it down here as a known gap.
