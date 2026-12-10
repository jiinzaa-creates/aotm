# Milestone 49 — The client on GitHub Pages (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-49-REPORT.md](MILESTONE-49-REPORT.md).

## 1. Why

The client has been served by the game server since the first milestone. Nobody can open it without
running Node. GitHub Pages can serve the built client for free, from a URL that works in any browser,
and it gives the project a public front door that does not depend on a container being up.

## 2. Target

- <https://jiinzaa-creates.github.io/aotm/> loads the client with every asset, over HTTPS.
- A refresh or a deep link boots the client instead of a Pages error page.
- A push to `main` publishes only when the full gate passes, and the run fails when the published
  page is broken.
- No repository name is written into a file: the base path comes from the Pages configuration, the
  server origin from one variable.
- The honest state is visible: the page must say the server is not answering, not pretend it works.

## 3. Plan

1. `VITE_BASE_PATH` and `VITE_API_BASE` in `web/vite.config.ts`, validated; `404.html` and `.nojekyll`
   written at build time.
2. One file, `web/src/env.ts`, decides where the API and the socket are; `web/src/api.ts` uses it.
3. `deploy.yml`: configure-pages → gate → build → release manifest → upload → deploy → verify URL.
4. `scripts/verify-pages.mjs`: fetch the page, every asset it names, `404.html` and `release.json`.
5. Clear the blockers: the private repository (free plan cannot publish Pages) and the un-pushed
   branch. Check for secrets before the visibility change.
6. Verify on the live URL, in a browser, including the network log.
