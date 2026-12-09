# Milestone 9 Report — Content Management Tools

**Roadmap:** M24 · **Status:** complete · **Schema:** 10 · **Tests:** 131 passing

## 1. What shipped

**Scope boundary:** M24 is a numeric tuning overlay with read/list/update/reset over existing
content. It does **not** create or retire whole enemies, items, abilities or raids; that remains a
code-reviewed content change. These docs do not claim full entity CRUD.

### Admin authority

- `users.role` is `player` by default and constrained to `player | admin` by `0010_content_management.sql`.
- `readSession` reads the current role on every request; `adminChar` refuses a player with
  `403 admin_required` before touching content.
- `scripts/admin.mjs` (`npm run admin -- …`) is the only grant path. It supports `list`, `grant` and
  `revoke`, audits grants/revokes, and refuses to remove the last administrator.
- `/api/me` returns the role, so the Admin rail item is rendered only for admins. The server, not the
  hidden button, is the boundary.

### Live balance overlay

The studio edits numeric fields on four content kinds:

| Kind | Fields |
|---|---|
| Enemies and bosses | level, health, attack, defense, agility, XP, gold |
| Item templates | tier, power, defense, minimum level |
| Abilities | power, coefficient, cooldown, energy cost, stamina cost |
| Raids | minimum level, minimum power, each mechanic's trigger HP and effect value |

Each field has a server-side range, type and step. `content_tuning` stores one JSON number per
`(kind, content_id, field)`. `POST /api/admin/content/:kind/:id` validates the whole patch before
writing; unknown fields, out-of-range values and fractional integers are refused without a partial
write. `updateContent` writes the rows, applies the values to the live content objects, bumps the
tuning revision and records the before/after in `audit_log`.

`POST /api/admin/content/:kind/:id/reset` removes every override on one entry and restores the
authored snapshot. A second reset is a no-op. At boot, `applyContentTuning()` runs **before**
`assertContentValid()` and before world bosses are materialised, so a restart cannot serve a mixed
state.

### Admin UI

The **Admin** panel (visible only to admins) provides:

- kind filters and name/id/archetype search across 129 entries;
- an entry list marking tuned entries and an editor with authored values, effective values, ranges
  and a tuned highlight;
- Save and Reset to authored, with the content revision and tuned-field count;
- the recent audit feed with actor and field names.

No dead controls: every field shown is accepted by the server, and reset is disabled when the entry
has no override.

### Audit

`audit_log` gains `content_update` and `content_reset` rows containing kind, content id, changed
fields, old/new values and revision. `GET /api/admin/audit?limit=` returns a bounded feed. The acting
character is joined by name for display; the actor column remains nullable for CLI/system events.

## 2. Files

- `migrations/0010_content_management.sql` — role, `content_tuning`, index, reversible down.
- `server/game/contentadmin.ts` — field catalog, base snapshots, boot application, update/reset,
  revision, audit read.
- `server/auth.ts`, `server/routes.ts`, `server/index.ts` — role in sessions, admin routes, boot order.
- `scripts/admin.mjs`, `package.json` — secure out-of-band role CLI.
- `web/src/panels/Admin.tsx`, `web/src/screens/GameShell.tsx`, `web/src/types.ts`,
  `web/src/game-types.ts`, `web/src/useGame.ts`, `web/src/styles.css` — role-gated studio and live
  refresh event.
- `tests/admin.test.ts`, `tests/admin-cli.test.ts`, `tests/schema.test.ts` — end-to-end, CLI and schema coverage.
- `README.md`, `docs/03`, `docs/04`, `docs/05`, `docs/06`, this report and the plan.

## 3. Verification

| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run lint` | pass |
| `npm run format:check` | pass |
| `npm test` | **131 pass / 0 fail** |
| `npm run build` | pass |
| Admin CLI automation | `tests/admin-cli.test.ts`: list, grant, idempotent grant, last-admin refusal, revoke and audit rows |

`tests/admin.test.ts` drives a real server and two real accounts:

- player list, read, update and reset are refused with `403 admin_required`;
- a CLI-granted admin sees the overview, including per-field authored values;
- unknown field, out-of-range and fractional wrong-type patches are refused with no writes;
- a patch mixing a valid health value with an invalid attack leaves the health unchanged, adds no
  override row and does not bump the revision;
- enemy level, item tier, ability power/cooldown and a raid threshold change the public codex/state
  immediately;
- the tuned enemy health is used by a real `/api/combat/start` encounter at the Duel Ring: the
  combat view reports level 9 and `4321 / 4321` health, not the authored values;
- four changes produce four audit rows with the acting character and before/after values;
- a restart reapplies the overlay and preserves revision and role;
- reset restores the authored ability numbers, writes the fifth audit row, and a repeat reset does
  nothing.

`tests/admin-cli.test.ts` runs `scripts/admin.mjs` itself against a throwaway database with two real
accounts: list, grant, idempotent grant (one audit row), last-admin revoke refusal (role intact),
grant a second admin, revoke the first, and a final list showing the role change.

`tests/schema.test.ts` covers schema version 10, the role default/CHECK, one override per field,
JSON/kind CHECKs, actor-link clearing and full rollback of `0010`.

### Visual check

The Admin panel was exercised in the cloud browser at the preview origin: the rail item appeared for
the granted admin, the studio loaded 129 entries, a health change saved and marked the field as
tuned, the revision moved from `r0` to `r1`, the audit feed named the actor and field, and Reset
returned the value to `120` with a `reset` audit row. The desktop layout was inspected at
1280×900: two-column list/editor, no overlap, scrollable entry list, and the audit panel below.
Phone-width stacking was checked at the browser's 540 px viewport; no horizontal overflow appeared
inside the studio.

## 4. Deviations and limitations

- **Numeric overlay, not a second content database.** The studio tunes balance fields on the
  existing content packs. Creating or retiring a whole enemy, item, ability or raid, editing names
  and lore, or changing structural references (an enemy's ability list, a raid's boss) remains a
  code-reviewed content change. M24 docs describe this as read/list/update/reset, not full CRUD.
- **Raid mechanic prose is authored copy.** Changing a trigger or effect value does not rewrite the
  sentence describing it; the editor states this explicitly.
- **Admin role is out-of-band only.** There is no HTTP grant route or in-game promotion flow by
  design. An operator with database access can still edit `users.role`; the CLI is the supported
  path and records an audit event.
- **Audit is read-only in the UI.** It can be queried through `/api/admin/audit` and inspected in the
  panel; there is no export, retention job or rollback-from-audit control.
- **No bulk editing or presets.** Changes are one field patch at a time. A production operator would
  want named balance presets and a diff/apply workflow; that is beyond M24.
- **Current world-boss rows are snapshots.** Enemy tuning applies immediately to content used by
  combat and raid views; an already-spawned world boss keeps the health it spawned with until its
  next spawn. The same is true of item instances already generated.
- **Content revision is not a cache key for clients.** The revision is returned to the studio and
  broadcast as a `content` event; other panels refresh state, while a panel that has already fetched
  its own read-only copy (such as the open Codex page) needs a reload to refetch it.

## 5. Next

M25 — Postgres migration: repository swap, connection pooling and read replicas. The SQLite schema
is at version 10 and every migration still has a working down section.
