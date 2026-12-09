-- Live events gain a fourth channel: war contribution. Postgres can replace a
-- named CHECK in place, so this mirrors the SQLite 0012 rebuild with a
-- constraint swap instead of a table copy.
--
-- +migrate up

ALTER TABLE live_events DROP CONSTRAINT IF EXISTS live_events_kind_check;
ALTER TABLE live_events ADD CONSTRAINT live_events_kind_check CHECK (kind IN ('xp', 'gold', 'drops', 'war'));

UPDATE meta SET value = '12' WHERE key = 'schema_version';

-- +migrate down

DELETE FROM live_events WHERE kind = 'war';
ALTER TABLE live_events DROP CONSTRAINT IF EXISTS live_events_kind_check;
ALTER TABLE live_events ADD CONSTRAINT live_events_kind_check CHECK (kind IN ('xp', 'gold', 'drops'));

UPDATE meta SET value = '11' WHERE key = 'schema_version';
