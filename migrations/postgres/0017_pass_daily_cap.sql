-- Seasonal pass: the daily point cap. Mirrors the SQLite 0017 migration with
-- bigint day boundaries.
--
-- +migrate up

ALTER TABLE season_progress ADD COLUMN day_start BIGINT NOT NULL DEFAULT 0;
ALTER TABLE season_progress ADD COLUMN day_points INTEGER NOT NULL DEFAULT 0;

UPDATE meta SET value = '17' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE season_progress DROP COLUMN day_points;
ALTER TABLE season_progress DROP COLUMN day_start;

UPDATE meta SET value = '16' WHERE key = 'schema_version';
