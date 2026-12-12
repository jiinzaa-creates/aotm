-- Batch 37: gear loadouts remember an arrangement, never an item.
--
-- Four rows per character, one per position 0-3. A row stores only the
-- inventory row id and the remembered name for each equipment slot. It never
-- copies an item, stores stats, gold, experience, storage or appearance. A
-- missing row therefore stays missing: the name is printed as memory and is
-- never turned into an item.
--
-- +migrate up

CREATE TABLE character_loadouts (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 3),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  slots_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(slots_json) AND json_type(slots_json) = 'object'),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at)
);

CREATE UNIQUE INDEX idx_character_loadouts_position ON character_loadouts(char_id, position);
CREATE INDEX idx_character_loadouts_char ON character_loadouts(char_id);

UPDATE meta SET value = '40' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS character_loadouts;

UPDATE meta SET value = '39' WHERE key = 'schema_version';
