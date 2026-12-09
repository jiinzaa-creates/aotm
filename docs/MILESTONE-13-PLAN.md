# Milestone 13 Plan — Security Hardening (M28)

**Roadmap:** M28 · **Theme:** close the browser-side and operator-side gaps that M2 (auth/session)
and M25b (operator tools) left open, then put an external review on a defined scope.

**Status:** 🟡 code-side hardening implemented and gated. The external pentest needs a third party
and is not performed in this environment; [PENTEST-SCOPE.md](PENTEST-SCOPE.md) is the brief for it.

## Goal

1. **CSP and security headers** on every response, not only on the static shell.
2. **Audit-log anomaly alerts**: explainable threshold rules over the existing audit trail, an
   admin-only endpoint, and a log line when a rule fires.
3. **Failed sign-ins become auditable**, so repeated guessing is visible without storing a password.
4. **A pentest scope** a real reviewer can accept: what is in scope, what is deliberately out, how
   to run the stack and how to report.

Acceptance targets:

1. `/api/*` responses carry `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`,
   `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and
   `Cross-Origin-Opener-Policy`; production adds HSTS.
2. The static shell keeps a full CSP with `object-src 'none'`, `base-uri 'self'` and
   `form-action 'self'`. `frame-ancestors` stays `*` because preview panels embed the game; the
   policy is documented, not accidental.
3. A failed login writes an `auth_failed` audit row (name and IP, never the password).
4. `GET /api/admin/alerts?window=` returns the firing rules, their counts, thresholds, actors and
   window; a player receives `403 admin_required`.
5. A 60-second sweeper logs each firing rule at most once per 15-minute bucket.
6. Rules are unit-tested below, at and above the threshold, inside and outside the window.
7. `typecheck`, `lint`, `format:check`, `npm test` and `build` pass.

## Rules (initial set)

| Rule | Audit event | Threshold (60 min) | Severity |
|---|---|---|---|
| `admin_role_changes` | `admin_player_role` | 3 | high |
| `admin_bans` | `admin_player_ban` | 3 | high |
| `admin_signouts` | `admin_player_signout` | 5 | medium |
| `admin_gold_grants` | `admin_player_gold` | 10 | medium |
| `admin_xp_grants` | `admin_player_xp` | 10 | medium |
| `admin_item_grants` | `admin_player_item` | 10 | medium |
| `admin_profile_edits` | `admin_player_profile` | 5 | low |
| `content_edits` | `content_update` | 10 | low |
| `failed_signins` | `auth_failed` | 10 | medium |

The window is clamped to 5–1440 minutes. Alerts are counts of allowed actions, not a judgment that
an action was wrong; the operator reads the rule and decides.

## Design

- `server/game/alerts.ts` reads `audit_log` with one grouped query per snapshot and maps rows onto
  the rule table. No state is stored between snapshots; a restart changes nothing.
- `server/index.ts` sweeps once a minute. The sweep keeps a small map of `rule:bucket` keys so a
  live alert cannot flood the log.
- The admin endpoint is the same function on demand, so the log and the panel cannot disagree.
- `server/http.ts` centralises the base headers in `securityHeaders()`; HSTS is added only when
  `NODE_ENV=production`, because the development server speaks plain HTTP.

## Out of scope (stated, not hidden)

- **The external pentest itself.** It requires an independent reviewer and a deployed target; the
  repository now carries the scope, threat notes and a reproducible local stack for that review.
- WAF, IP reputation, MFA, password breach checks and account recovery; those are product decisions
  outside M28.
- Changing `frame-ancestors` away from `*`: the preview panel embeds the app, and a deployment that
  is never embedded can narrow the policy.
- Real-time alert delivery (email, chat webhook); the endpoint and structured log are the delivery
  points for now.
