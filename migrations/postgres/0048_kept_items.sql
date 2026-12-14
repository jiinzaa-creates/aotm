-- Batch 64: "Kept, On Purpose". Postgres mirror of the SQLite migration.
--
-- +migrate up

ALTER TABLE inventory ADD COLUMN kept BIGINT NOT NULL DEFAULT 0;

UPDATE meta SET value = '48' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE inventory DROP COLUMN kept;

UPDATE meta SET value = '47' WHERE key = 'schema_version';