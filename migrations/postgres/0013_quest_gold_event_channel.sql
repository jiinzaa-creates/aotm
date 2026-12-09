-- Live events gain a fifth channel: quest gold. Postgres replaces the named
-- CHECK in place, mirroring the SQLite 0013 rebuild.
--
-- +migrate up

ALTER TABLE live_events DROP CONSTRAINT IF EXISTS live_events_kind_check;
ALTER TABLE live_events ADD CONSTRAINT live_events_kind_check CHECK (kind IN ('xp', 'gold', 'drops', 'war', 'quest'));

UPDATE meta SET value = '13' WHERE key = 'schema_version';

-- +migrate down

DELETE FROM live_events WHERE kind = 'quest';
ALTER TABLE live_events DROP CONSTRAINT IF EXISTS live_events_kind_check;
ALTER TABLE live_events ADD CONSTRAINT live_events_kind_check CHECK (kind IN ('xp', 'gold', 'drops', 'war'));

UPDATE meta SET value = '12' WHERE key = 'schema_version';
