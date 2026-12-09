-- Seasonal pass: the daily point cap.
--
-- `day_start` is the UTC day the ledger last counted (midnight in ms) and
-- `day_points` the points already granted that day. A sync resets the counter on
-- a new day and stops counting when the cap is reached; the rows it could not
-- count are still marked as counted, so the excess is forfeited, not banked.
--
-- +migrate up

ALTER TABLE season_progress ADD COLUMN day_start INTEGER NOT NULL DEFAULT 0;
ALTER TABLE season_progress ADD COLUMN day_points INTEGER NOT NULL DEFAULT 0;

UPDATE meta SET value = '17' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE season_progress DROP COLUMN day_points;
ALTER TABLE season_progress DROP COLUMN day_start;

UPDATE meta SET value = '16' WHERE key = 'schema_version';
