-- Batch 57: character rename. Postgres mirror of the SQLite file.
--
-- The same two tables and the same rules: a vacated name is reserved, the
-- player cooldown is one stamp, and the former-name switch is off by default.
-- Timestamps are bigint milliseconds.
--
-- +migrate up

CREATE TABLE character_name_history (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  name_lower TEXT NOT NULL CHECK (length(name_lower) BETWEEN 1 AND 64),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 3 AND 32),
  renamed_at BIGINT NOT NULL CHECK (renamed_at >= 0),
  source TEXT NOT NULL CHECK (source IN ('player', 'admin')),
  PRIMARY KEY (char_id, name_lower)
);
CREATE INDEX idx_character_name_history_name ON character_name_history(name_lower);

CREATE TABLE character_rename_state (
  char_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  last_renamed_at BIGINT,
  show_former_name INTEGER NOT NULL DEFAULT 0 CHECK (show_former_name IN (0, 1)),
  updated_at BIGINT NOT NULL CHECK (updated_at >= 0)
);

UPDATE meta SET value = '45' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS character_rename_state;
DROP INDEX IF EXISTS idx_character_name_history_name;
DROP TABLE IF EXISTS character_name_history;

UPDATE meta SET value = '44' WHERE key = 'schema_version';
