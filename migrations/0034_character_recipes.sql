-- Character recipes: the recipes a character has discovered.
--
-- A row exists only for a recipe that had to be discovered: one learned by
-- reaching a profession tier, or by gathering or salvaging something specific.
-- The four recipes that always shipped are known from the first day and carry no
-- row, so an existing character needs no backfill and no row is rewritten.
--
-- One new table. Nothing existing is altered: profession_json keeps the counters
-- it always kept, and dropping this table only forgets which recipes were found.
--
-- +migrate up

CREATE TABLE character_recipes (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  recipe_id TEXT NOT NULL,
  learned_at INTEGER NOT NULL CHECK (learned_at >= 0),
  source TEXT NOT NULL CHECK (source IN ('tier', 'gather', 'salvage')),
  PRIMARY KEY (char_id, recipe_id)
);
CREATE INDEX idx_character_recipes_char ON character_recipes(char_id);

UPDATE meta SET value = '34' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_character_recipes_char;
DROP TABLE IF EXISTS character_recipes;

UPDATE meta SET value = '33' WHERE key = 'schema_version';
