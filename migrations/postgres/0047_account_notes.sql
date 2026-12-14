-- Batch 59: in-game patch notes. Postgres mirror of the SQLite file.
--
-- Same table, same seed: existing accounts start at the second-newest entry and
-- see exactly one entry marked new. New accounts start at the newest.
--
-- +migrate up

CREATE TABLE account_notes_seen (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seen_entry_id TEXT,
  updated_at BIGINT NOT NULL CHECK (updated_at >= 0)
);

INSERT INTO account_notes_seen (user_id, seen_entry_id, updated_at)
SELECT id, '2026-12-character-rename', 1797206400000 FROM users;

UPDATE meta SET value = '47' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS account_notes_seen;

UPDATE meta SET value = '46' WHERE key = 'schema_version';
