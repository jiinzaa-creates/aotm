-- Character customization: how a player's character looks.
--
-- One row per character, holding the option ids they picked. A character with
-- no row is not missing anything: the server resolves the species default look,
-- so no existing player changes appearance and no character row is rewritten.
-- The json is appearance only; no stat, power, gold or experience is derived
-- from it, and deleting the row restores the species default.
--
-- One new table. Nothing existing is altered.
--
-- +migrate up

CREATE TABLE character_customization (
  character_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  customization_json TEXT NOT NULL CHECK (length(customization_json) BETWEEN 2 AND 512),
  updated_at INTEGER NOT NULL
);

UPDATE meta SET value = '32' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS character_customization;

UPDATE meta SET value = '31' WHERE key = 'schema_version';
