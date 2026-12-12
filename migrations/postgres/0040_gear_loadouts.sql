-- Batch 37: gear loadouts. Postgres mirror of the SQLite file.
--
-- Four positions, ids and remembered names only. No item copy, stat, storage,
-- gold, experience or appearance column exists here. Timestamps are bigint.
--
-- +migrate up

CREATE TABLE character_loadouts (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 3),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  slots_json TEXT NOT NULL DEFAULT '{}',
  created_at BIGINT NOT NULL CHECK (created_at >= 0),
  updated_at BIGINT NOT NULL CHECK (updated_at >= created_at)
);

CREATE UNIQUE INDEX idx_character_loadouts_position ON character_loadouts(char_id, position);
CREATE INDEX idx_character_loadouts_char ON character_loadouts(char_id);

UPDATE meta SET value = '40' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS character_loadouts;

UPDATE meta SET value = '39' WHERE key = 'schema_version';
