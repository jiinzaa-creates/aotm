-- Batch 59: in-game patch notes. What changed while you were gone.
--
-- The notes themselves are content (`server/content/notes.ts`), not rows: they
-- ship in the same commit as the change they describe. This table holds only the
-- one thing that belongs to an account: how far that account has read.
--
-- `seen_entry_id` names the newest entry the account has seen. Unread entries
-- are the ones above it in the feed, computed on the server so a second device
-- agrees. NULL means "nothing seen yet" and is only a defensive state: the
-- migration seeds every existing account and account creation seeds every new
-- one.
--
-- Existing accounts are seeded to the second-newest entry, so a veteran sees one
-- entry marked new ("what changed lately") instead of the whole backfill.
--
-- +migrate up

CREATE TABLE account_notes_seen (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seen_entry_id TEXT,
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);

INSERT INTO account_notes_seen (user_id, seen_entry_id, updated_at)
SELECT id, '2026-12-character-rename', 1797206400000 FROM users;

UPDATE meta SET value = '47' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS account_notes_seen;

UPDATE meta SET value = '46' WHERE key = 'schema_version';
