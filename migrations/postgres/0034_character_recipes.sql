-- Character recipes. Mirrors the SQLite 0034 migration with bigint timestamps.
-- One new table; nothing existing is altered.
--
-- +migrate up

CREATE TABLE character_recipes (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  recipe_id TEXT NOT NULL,
  learned_at BIGINT NOT NULL CHECK (learned_at >= 0),
  source TEXT NOT NULL CHECK (source IN ('tier', 'gather', 'salvage')),
  PRIMARY KEY (char_id, recipe_id)
);
CREATE INDEX idx_character_recipes_char ON character_recipes(char_id);

UPDATE meta SET value = '34' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_character_recipes_char;
DROP TABLE IF EXISTS character_recipes;

UPDATE meta SET value = '33' WHERE key = 'schema_version';
