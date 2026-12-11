-- Wardrobe override: the look a player chooses, held apart from the gear.
--
-- One row per character per equipment slot. `source` says where the look comes
-- from: an owned inventory item (`item`, whose template must carry avatar art)
-- or an owned outfit cosmetic (`cosmetic`, whose colours stand in). The row is
-- read-only decoration: no stat, no power and no gold is derived from it, and
-- clearing the row restores the true equipped look.
--
-- One new table. Nothing existing is altered.
--
-- +migrate up

CREATE TABLE wardrobe_override (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (length(slot) BETWEEN 1 AND 16),
  source TEXT NOT NULL CHECK (source IN ('item', 'cosmetic')),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 64),
  set_at INTEGER NOT NULL,
  PRIMARY KEY (character_id, slot)
);

UPDATE meta SET value = '31' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS wardrobe_override;

UPDATE meta SET value = '30' WHERE key = 'schema_version';
