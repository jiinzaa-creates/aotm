-- Wardrobe override. Mirrors the SQLite 0031 migration with bigint timestamps.
-- One new table; nothing existing is altered.
--
-- +migrate up

CREATE TABLE wardrobe_override (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (length(slot) BETWEEN 1 AND 16),
  source TEXT NOT NULL CHECK (source IN ('item', 'cosmetic')),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 64),
  set_at BIGINT NOT NULL,
  PRIMARY KEY (character_id, slot)
);

UPDATE meta SET value = '31' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS wardrobe_override;

UPDATE meta SET value = '30' WHERE key = 'schema_version';
