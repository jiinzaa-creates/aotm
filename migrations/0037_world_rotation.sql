-- Batch 33: the published world rotation.
--
-- Every row now records where it came from. Operator events keep the default,
-- so old rows need no backfill. Rotation rows carry a stable dedupe key and a
-- partial unique index makes double boot, restart and clock skew harmless: the
-- day and slot can be materialised once, and an ended row keeps its key.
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
