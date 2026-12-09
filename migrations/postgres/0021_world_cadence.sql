-- The world cadence. Mirrors the SQLite 0021 migration.
--
-- +migrate up

CREATE TABLE world_windows (
  world_id TEXT PRIMARY KEY,
  opens_at BIGINT NOT NULL,
  scheduled_at BIGINT NOT NULL,
  changed_at BIGINT NOT NULL DEFAULT 0,
  changed_by TEXT,
  reason TEXT NOT NULL DEFAULT '' CHECK (length(reason) <= 80)
);

CREATE INDEX idx_world_windows_opens ON world_windows (opens_at);

UPDATE meta SET value = '21' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_world_windows_opens;
DROP TABLE IF EXISTS world_windows;

UPDATE meta SET value = '20' WHERE key = 'schema_version';
