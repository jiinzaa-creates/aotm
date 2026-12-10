-- Quality-of-life state: one free attribute respec per character.
-- Mirrors the SQLite 0023 migration.
--
-- +migrate up

ALTER TABLE characters ADD COLUMN IF NOT EXISTS respec_used INTEGER NOT NULL DEFAULT 0;

UPDATE meta SET value = '23' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE characters DROP COLUMN IF EXISTS respec_used;

UPDATE meta SET value = '22' WHERE key = 'schema_version';
