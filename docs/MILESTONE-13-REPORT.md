# Milestone 13 Report — Security Hardening (M28)

**Status:** 🟡 code-side hardening implemented and gated; the external pentest is outstanding. No
independent reviewer was available in this environment, so no pentest result is claimed. The scope,
threat notes and reproduction steps a reviewer needs are in [PENTEST-SCOPE.md](PENTEST-SCOPE.md).

## 1. What shipped

| Area | Implementation |
|---|---|
| Security headers | `securityHeaders()` in `server/http.ts` adds `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()` and `Cross-Origin-Opener-Policy: same-origin` to every API and static response. `Strict-Transport-Security: max-age=15552000; includeSubDomains` is added only in production. |
| API CSP | Every `/api/*` response now sends `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; a JSON document has no business loading anything. |
| Static CSP | The shell policy adds `object-src 'none'`, `base-uri 'self'` and `form-action 'self'`. `frame-ancestors *` is deliberate and documented: preview/tunnel panels embed the game in an iframe on another host. |
| Failed sign-ins | A wrong username or password writes `auth_failed` to `audit_log` with the attempted name (64 chars) and the client IP, never the password. The existing 10-per-10-minute auth limiter bounds the write rate. |
| Anomaly rules | `server/game/alerts.ts`: nine explainable threshold rules over `audit_log` (role changes, bans, sign-outs, gold/XP/item grants, sheet edits, content edits, failed sign-ins), a 5–1440 minute window and severity ordering. |
| Admin endpoint | `GET /api/admin/alerts?window=` returns `generatedAt`, the clamped `windowMinutes`, firing `alerts` (count, threshold, first/last time, distinct actors, detail) and the full rule table. A player receives `403 admin_required`. |
| Sweeper | `server/index.ts` runs `sweepSecurityAlerts()` every 60 seconds; each firing rule logs one `security_alert` warning per 15-minute bucket. The map is pruned when it grows past 200 keys. |
| Review brief | [PENTEST-SCOPE.md](PENTEST-SCOPE.md): in-scope surfaces, known deliberate choices, out-of-scope systems, how to run the stack locally and how to report findings. |

## 2. Rules

| Rule | Event | Threshold | Severity | Why it exists |
|---|---|---|---|---|
| `admin_role_changes` | `admin_player_role` | 3 / 60 min | high | privilege escalation |
| `admin_bans` | `admin_player_ban` | 3 / 60 min | high | hijacked or careless operator session |
| `admin_signouts` | `admin_player_signout` | 5 / 60 min | medium | mass disconnects |
| `admin_gold_grants` | `admin_player_gold` | 10 / 60 min | medium | economy inflation |
| `admin_xp_grants` | `admin_player_xp` | 10 / 60 min | medium | progression skip |
| `admin_item_grants` | `admin_player_item` | 10 / 60 min | medium | loot/crafting bypass |
| `admin_profile_edits` | `admin_player_profile` | 5 / 60 min | low | wide sheet changes |
| `content_edits` | `content_update` | 10 / 60 min | low | balance drift or unauthorised change |
| `failed_signins` | `auth_failed` | 10 / 60 min | medium | credential stuffing |

## 3. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **174 pass, 0 fail** (49.8 s) |
| `npm run build` | exit 0 (411.22 kB JS / 117.14 kB gzip; 56.00 kB CSS / 11.11 kB gzip) |

New suite `tests/security.test.ts` — **5 pass**: a burst alerts exactly at its threshold (2 are
silent, 3 fire with `high`, count, threshold and one actor); rows outside the window and unrelated
events do not alert; 10 failed sign-ins fire `medium` with zero actors and severity orders bans ahead
of them; every rule names an event, a positive threshold and a real explanation; the sweeper returns
the snapshot and is safe on a clean log.

Extended coverage:

- `tests/api.test.ts`: a real API response carries the API CSP, `nosniff`, `Permissions-Policy` and
  no HSTS outside production.
- `tests/infra.test.ts`: the static asset carries `nosniff` and a CSP with `object-src 'none'` next
  to its ETag and gzip checks.
- `tests/admin-ops.test.ts`: a player is refused `/api/admin/alerts` with `403 admin_required`; an
  admin gets the feed with `windowMinutes: 60`, the rule list including `auth_failed`, and normal
  operations stay below every threshold.

## 4. Limitations (stated, not hidden)

1. **The pentest is not performed.** This report cannot claim an external review. The scope document
   is ready; a reviewer, a deployed target and a findings window are still needed.
2. **Thresholds, not behaviour models.** Nine count rules over one-hour windows. A patient operator
   or attacker staying below every threshold is invisible; there is no baseline, scoring or
   per-actor deviation.
3. **No alert delivery.** Alerts appear in the endpoint and the structured log. There is no email,
   webhook or in-game admin toast.
4. **Anonymous failures have no actor.** `auth_failed` rows carry no character id, so the `actors`
   count is zero for that rule; the attempted name and IP are in the detail only.
5. **`frame-ancestors *` remains.** It is a deliberate compatibility choice for embedded preview
   panels; a deployment that is never embedded should narrow it. The API policy is already `'none'`.
6. **HSTS is production-only and needs TLS in front.** The Node process does not terminate TLS; the
   header is only as good as the proxy that serves HTTPS.
7. **The audit trail is append-only by convention and trigger on the ledger, not on `audit_log`.**
   A database administrator can delete rows directly; the alerts are a detection aid, not tamper
   evidence.

## 5. Files

New: `server/game/alerts.ts`, `tests/security.test.ts`, `docs/MILESTONE-13-PLAN.md`,
`docs/MILESTONE-13-REPORT.md`, `docs/PENTEST-SCOPE.md`.

Changed: `server/http.ts` (base headers, API CSP, static CSP), `server/routes.ts` (`auth_failed`
audit, `/api/admin/alerts`), `server/index.ts` (alert sweeper), `tests/api.test.ts`,
`tests/infra.test.ts`, `tests/admin-ops.test.ts`, `package.json`, `README.md`, `docs/04`, `docs/05`,
`docs/06`, `docs/07`, `docs/OPERATOR-TOOLS.md`.

## 6. Next

M29 — closed beta: telemetry, a balance sweep and the onboarding funnel. The M26–M28 measurement,
alert and scope tooling is what that beta can run on.
