-- The world cadence: one window per world, six weeks apart.
--
-- `scheduled_at` is the window from content. `opens_at` is when the world really
-- opens: equal to the schedule until an operator opens it early or holds it, and
-- `changed_at` records that an operator change is in force.
--
-- +migrate up

CREATE TABLE world_windows (
  world_id TEXT PRIMARY KEY,
  opens_at INTEGER NOT NULL,
  scheduled_at INTEGER NOT NULL,
  changed_at INTEGER NOT NULL DEFAULT 0,
  changed_by TEXT,
  reason TEXT NOT NULL DEFAULT '' CHECK (length(reason) <= 80)
);

CREATE INDEX idx_world_windows_opens ON world_windows (opens_at);

UPDATE meta SET value = '21' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_world_windows_opens;
DROP TABLE IF EXISTS world_windows;

UPDATE meta SET value = '20' WHERE key = 'schema_version';
