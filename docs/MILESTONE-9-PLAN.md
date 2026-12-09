# Milestone 9 Plan — Content Management Tools

**Roadmap:** M24 · **Theme:** operators can tune live balance without a deploy, and every change is attributable.

## Goal

Add a small, safe administration layer over the existing content packs:

- an explicit `admin` account role, granted out-of-band;
- an admin-only content studio for numeric balance fields;
- immediate application to the live server;
- reset to the authored value;
- a durable audit trail with before/after values;
- restart persistence and boot-time application before content validation.

## Scope

| Kind | Editable fields |
|---|---|
| Enemies and bosses | level, health, attack, defense, agility, XP, gold |
| Item templates | tier, power, defense, minimum level |
| Abilities | power, coefficient, cooldown, energy cost, stamina cost |
| Raids | minimum level, minimum power, each mechanic's trigger HP and effect value |

Structural content remains authored TypeScript. Creating or retiring a whole content entity is not in
this milestone; the studio manages a read/list/update/reset overlay, not a second content database.
M24 therefore does **not** claim full entity CRUD.

## Data model

- `users.role` (`player` default, `admin` checked) in `0010_content_management.sql`.
- `content_tuning(kind, content_id, field, value_json, updated_by, updated_at)` with a composite
  primary key, valid-JSON and kind checks, and an actor foreign key that clears on account deletion.
- `audit_log` already exists and receives `content_update` / `content_reset` rows.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/admin/content` | Entries, effective/authored values, revision, recent audit |
| GET | `/api/admin/content/:kind/:id` | One entry with effective/authored values |
| GET | `/api/admin/audit?limit=` | Bounded audit feed |
| POST | `/api/admin/content/:kind/:id` | Validated field patch, applied live |
| POST | `/api/admin/content/:kind/:id/reset` | Remove every override on one entry |

Every route checks the session role against the database on each request. No HTTP route can grant
admin; `scripts/admin.mjs` is the only path, and it refuses to revoke the last administrator.

## UX

An **Admin** rail item appears only for admins. It offers kind filters, search, an entry list, an
effective-value editor with authored values and range hints, save/reset actions, and the audit feed.
The content revision and tuned-field count are visible.

## Acceptance

1. A player receives `403 admin_required` for list, read, update and reset.
2. An admin can change enemy, item, ability and raid numbers; Codex and raid state reflect them
   without a restart, and a real encounter uses the tuned enemy health.
3. Unknown fields, out-of-range values and fractional integers are refused without writes; a patch
   mixing valid and invalid fields writes neither.
4. Reset restores the authored values.
5. Each change writes an audit row naming the actor and before/after values.
6. The real admin CLI grants, revokes and refuses to remove the last administrator.
7. Overrides and the role survive a restart; overrides are active before content validation.
8. `typecheck`, `lint`, `format:check`, the full test suite and `build` pass.

## Next

M25 — Postgres migration: repository swap, connection pooling and read replicas.
