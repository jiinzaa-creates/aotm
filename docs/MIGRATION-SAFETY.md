# Migration Safety Checklist (Batch 162)

Every new migration and every batch that touches the database must answer these
questions before it ships. Future specs cite this document by name.

## 1. Before you write the migration

- Name the file `<NNNN>_<short-name>.sql` in both `migrations/` and
  `migrations/postgres/`. The next number follows the highest existing one; do
  not reuse or renumber.
- State the change in one sentence at the top of the file: what it adds,
  changes or removes and why.
- Decide whether the change is additive, modifying or destructive. Destructive
  changes (DROP, RENAME, type narrowing, NOT NULL without a default) need a
  stronger reason and a rollback note.

## 2. Additive first (expand / contract)

- Add new columns and tables in one migration; read them in code only after
  that migration has shipped.
- Drop or narrow a column only in a later migration, after no code path reads
  the old shape. Never combine an add and a drop of the same concept in one
  migration.
- Prefer `ADD COLUMN ... DEFAULT` over `NOT NULL` without a default. A NOT NULL
  column on an existing table must carry a default or a backfill in the same
  migration.
- Do not rename a column in place. Add the new name, copy data, then drop the
  old name in a separate later migration.

## 3. Backfills

- A backfill must be idempotent: running it twice must not double-count, lose
  data or change the result. Use `WHERE` guards, `ON CONFLICT` or a marker.
- Backfills that touch many rows must be batched or run in a transaction.
- State the backfill's expected row count and how to verify it.

## 4. Transactional and re-runnable

- Every migration runs inside a transaction (the runner wraps `up` and the
  ledger insert together). Do not put `BEGIN`/`COMMIT`/`VACUUM` in a
  migration.
- A migration must be safe to re-run: the runner records it once, but a
  partially applied migration must roll back cleanly. Test with a simulated
  mid-migration failure.
- A migration must not depend on application code having already changed in a
  way that a rollback would break. If it does, say so in the file's header.

## 5. Down section

- Provide a `-- +migrate down` section whenever the change can be reversed.
- An up-only migration is honest about being irreversible; the runner refuses
  to pretend it can roll it back. Say why in the header.
- The down section must restore the previous schema, including indexes,
  constraints and `meta.schema_version`.
- State plainly what data the down section deletes or loses. If it loses data,
  the operator guidance must say "restore from backup", not "roll back".

## 6. Cross-engine parity

- Write the same change for SQLite (`migrations/`) and Postgres
  (`migrations/postgres/`). Types, constraints and defaults must match in
  meaning, even when syntax differs.
- Update `meta.schema_version` in both trees.
- Run the real migration tests on both engines before shipping.

## 7. Rollback and restore notes (required in the batch report)

- Can this migration be rolled back with `npm run db:rollback`? Yes / no.
- Does rollback lose data? Yes / no, and which rows.
- If rollback is unsafe, the operator must restore from a verified backup.
  Document that in `RENDER_RELEASE.md` and `docs/PRODUCTION-RUNBOOK.md`.

## 8. Verification before shipping

- `npm run typecheck`
- `node --no-warnings scripts/test.mjs tests/infra.test.ts tests/schema.test.ts`
- Postgres suite if the change touches both engines: `npm run test:postgres`
- Migrate from empty and from a prior version; re-run must be a no-op.
- Health check `/api/health/ready` must report `ready: true` with zero pending.

## Template

```sql
-- <One sentence: what this migration changes and why.>
--
-- Rollback: <yes/no, and what data is lost if reversed.>
-- Depends on application code: <none / describe the ordering.>

-- +migrate up

-- schema change here

UPDATE meta SET value = '<NNNN>' WHERE key = 'schema_version';

-- +migrate down

-- reverse change here

UPDATE meta SET value = '<NNNN-1>' WHERE key = 'schema_version';
```

## 9. Known rollback limitation on SQLite (Batch 261, 2026-12-19)

Applied migrations `0052_guild_announcement.sql` and
`0053_displayed_titles.sql` have SQLite down sections that deliberately leave
their added columns in place (`guilds.announcement`, `guilds.announcement_by`,
`guilds.announcement_at`, `characters.displayed_titles_json`). Rolling back
0053 or 0052 removes the ledger row while the column stays, so the next
`npm run db:migrate` fails with `duplicate column name`. Do not use
`npm run db:rollback` on SQLite as a production rollback for either version.
If one was rolled back, restore the verified pre-rollback snapshot before
starting the server, or drop the listed leftover columns before running
migrate again. Editing those down sections now would change their checksums
and make already-migrated databases report a ledger mismatch; changing them is
an owner decision. Postgres drops the columns in its down sections and
re-applies cleanly.