-- Character customization. Mirrors the SQLite 0032 migration with bigint timestamps.
-- One new table; nothing existing is altered.
--
-- +migrate up

CREATE TABLE character_customization (
  character_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  customization_json TEXT NOT NULL CHECK (length(customization_json) BETWEEN 2 AND 512),
  updated_at BIGINT NOT NULL
);

UPDATE meta SET value = '32' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS character_customization;

UPDATE meta SET value = '31' WHERE key = 'schema_version';
