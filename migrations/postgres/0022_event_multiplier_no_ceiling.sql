-- Live events lose the multiplier ceiling. Mirrors the SQLite 0022 migration.
--
-- +migrate up

ALTER TABLE live_events DROP CONSTRAINT IF EXISTS live_events_multiplier_check;
ALTER TABLE live_events ADD CONSTRAINT live_events_multiplier_check CHECK (multiplier >= 1.1);

UPDATE meta SET value = '22' WHERE key = 'schema_version';

-- +migrate down

DELETE FROM live_events WHERE multiplier > 10;
ALTER TABLE live_events DROP CONSTRAINT IF EXISTS live_events_multiplier_check;
ALTER TABLE live_events ADD CONSTRAINT live_events_multiplier_check CHECK (multiplier >= 1.1 AND multiplier <= 10);

UPDATE meta SET value = '21' WHERE key = 'schema_version';
