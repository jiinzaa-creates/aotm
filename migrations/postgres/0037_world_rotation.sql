-- Batch 33: the published world rotation. Postgres mirror of the SQLite file.
--
-- +migrate up

ALTER TABLE live_events ADD COLUMN source TEXT NOT NULL DEFAULT 'operator';
ALTER TABLE live_events ADD COLUMN dedupe_key TEXT;

CREATE UNIQUE INDEX idx_live_events_dedupe
  ON live_events(dedupe_key)
  WHERE dedupe_key IS NOT NULL;

UPDATE meta SET value = '37' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_live_events_dedupe;
ALTER TABLE live_events DROP COLUMN dedupe_key;
ALTER TABLE live_events DROP COLUMN source;

UPDATE meta SET value = '36' WHERE key = 'schema_version';
