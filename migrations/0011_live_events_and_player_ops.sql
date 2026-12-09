-- Operator tools, part two: player management and live events.
--
-- Bans are account-wide, so they live on `users` rather than on a character: a
-- banned account cannot sign in and its existing sessions stop resolving. A
-- ban with no `banned_until` is permanent and only an admin can lift it.
--
-- `live_events` is the operator-run event schedule. A row is scheduled, active
-- or ended by the clock (plus an optional manual `ended_at`) — never by a flag
-- the server has to remember to flip. `multiplier` is a factor, not a percent:
-- 2.0 is the "double" in double XP.
--
-- +migrate up

ALTER TABLE users ADD COLUMN banned_at INTEGER;
ALTER TABLE users ADD COLUMN banned_until INTEGER;
ALTER TABLE users ADD COLUMN ban_reason TEXT;
ALTER TABLE users ADD COLUMN banned_by TEXT REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE live_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('xp', 'gold', 'drops')),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 3 AND 60),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  multiplier REAL NOT NULL CHECK (multiplier >= 1.1 AND multiplier <= 10),
  world_id TEXT,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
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
