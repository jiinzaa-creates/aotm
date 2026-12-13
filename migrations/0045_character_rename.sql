-- Batch 57: character rename. A new name, same legend.
--
-- A rename is free and needs no item or token. The name a character leaves
-- behind is remembered here, so it stays reserved: nobody else can take it and
-- speak with a reputation that is not theirs. The player who left it may return
-- to it, subject to the same 30-day rhythm as any other change.
--
-- Every row keeps only the character id, the vacated name and the moment. The
-- history cascades with the character, and account deletion writes the vacated
-- names into `name_tombstones` before the character goes, so a deleted legend's
-- current and former names both stay retired.
--
-- `character_rename_state` is one row per character that has renamed or set the
-- former-name switch. `last_renamed_at` is the player cooldown stamp; an
-- operator rename writes history but does not touch it. `show_former_name` is
-- the opt-in "formerly ..." line on the public profile, off by default.
--
-- +migrate up

CREATE TABLE character_name_history (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  name_lower TEXT NOT NULL CHECK (length(name_lower) BETWEEN 1 AND 64),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 3 AND 32),
  renamed_at INTEGER NOT NULL CHECK (renamed_at >= 0),
  source TEXT NOT NULL CHECK (source IN ('player', 'admin')),
  PRIMARY KEY (char_id, name_lower)
);
CREATE INDEX idx_character_name_history_name ON character_name_history(name_lower);

CREATE TABLE character_rename_state (
  char_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  last_renamed_at INTEGER,
  show_former_name INTEGER NOT NULL DEFAULT 0 CHECK (show_former_name IN (0, 1)),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);

UPDATE meta SET value = '45' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS character_rename_state;
DROP INDEX IF EXISTS idx_character_name_history_name;
DROP TABLE IF EXISTS character_name_history;

UPDATE meta SET value = '44' WHERE key = 'schema_version';
