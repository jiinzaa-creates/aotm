# Supply-Chain Audit (Batch 163)

## Verdict

No committed secret, no hard-coded credential fallback, no third-party runtime
asset, and no install hook was found. The audit is clean apart from the
proposals listed below.

## Secret handling

- Credentials enter only through environment variables read by `server/config.ts`.
- `.env` and `.env.*` are git-ignored and not tracked; only `.env.example`
  (names and purpose, no values) is committed.
- `scripts/check-database-url.mjs` masks the password in all output.
- No secret value is logged or returned by an API route; error messages name
  the problem, not the value.

## Dependencies

- Direct runtime dependencies: `pg`, `react`, `react-dom`, `ws`. All are
  imported. No unused direct dependency was found.
- The lockfile is committed; CI and Render use `npm ci` (frozen installs).
- Node 24 is pinned consistently in `package.json` engines, `.nvmrc`,
  `Dockerfile`, CI and Render.
- No `preinstall`/`postinstall`/`prepare` hooks are declared. `npm ci` warns
  that `esbuild` and `@embedded-postgres` run their own postinstall scripts;
  those are transitive and expected for the toolchain.

## Client exposure

- The browser bundle contains no server secrets; only `__API_BASE__`,
  `__WS_URL__` and `__BASE_PATH__` are injected at build time.
- Source maps are disabled in production (`sourcemap: false`).
- No third-party script, font or CDN asset is loaded at runtime.
- Admin routes are guarded server-side by role checks; the client only hides UI.

## Proposed but not applied

- Review the two transitive postinstall scripts (`esbuild`, `embedded-postgres`)
  whenever the toolchain is upgraded. They are needed for the build and tests.
- `embedded-postgres` is a beta release used only in tests; keep it pinned and
  revisit when a stable release ships.
- No credential rotation was performed; nothing in the repository required it.
EOF
echo done