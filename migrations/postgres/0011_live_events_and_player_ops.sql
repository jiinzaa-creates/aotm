-- Operator tools, part two: player management and live events. Mirrors the
-- SQLite 0011 migration with the Postgres timestamp and numeric types.
--
-- +migrate up

ALTER TABLE users ADD COLUMN banned_at BIGINT;
ALTER TABLE users ADD COLUMN banned_until BIGINT;
ALTER TABLE users ADD COLUMN ban_reason TEXT;
ALTER TABLE users ADD COLUMN banned_by TEXT REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE live_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('xp', 'gold', 'drops')),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 3 AND 60),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  multiplier DOUBLE PRECISION NOT NULL CHECK (multiplier >= 1.1 AND multiplier <= 10),
  world_id TEXT,
  starts_at BIGINT NOT NULL,
  ends_at BIGINT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  ended_at BIGINT,
  ended_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  CHECK (ends_at > starts_at)
);

CREATE INDEX idx_live_events_window ON live_events(starts_at, ends_at);
CREATE INDEX idx_live_events_open ON live_events(ended_at, ends_at);

UPDATE meta SET value = '11' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_live_events_open;
DROP INDEX IF EXISTS idx_live_events_window;
DROP TABLE IF EXISTS live_events;
ALTER TABLE users DROP COLUMN banned_by;
ALTER TABLE users DROP COLUMN ban_reason;
ALTER TABLE users DROP COLUMN banned_until;
ALTER TABLE users DROP COLUMN banned_at;
UPDATE meta SET value = '10' WHERE key = 'schema_version';
