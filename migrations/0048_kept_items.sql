-- Batch 64: "Kept, On Purpose". A player-set, server-enforced keep flag on
-- inventory rows. Grants nothing: it only refuses the destructive paths
-- (sell, salvage, market listing, material consumption, trade offers) until
-- the player unmarks the item.
--
-- +migrate up

ALTER TABLE inventory ADD COLUMN kept INTEGER NOT NULL DEFAULT 0;

UPDATE meta SET value = '48' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE inventory DROP COLUMN kept;

UPDATE meta SET value = '47' WHERE key = 'schema_version';