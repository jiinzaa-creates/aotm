-- Live events gain a fourth channel: war contribution.
--
-- `live_events.kind` is a CHECK-constrained column, and SQLite cannot alter a
-- CHECK in place, so this migration rebuilds the table with the wider list. It
-- copies every row across, then recreates the two indexes the schedule queries
-- use. Rolling back removes war events first (they cannot satisfy the old
-- CHECK) and restores the three-channel table.
--
-- +migrate up

CREATE TABLE live_events_rebuilt (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('xp', 'gold', 'drops', 'war')),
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

INSERT INTO live_events_rebuilt
  (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, ended_at, ended_by)
SELECT id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, ended_at, ended_by
FROM live_events;

DROP TABLE live_events;
ALTER TABLE live_events_rebuilt RENAME TO live_events;

CREATE INDEX idx_live_events_window ON live_events(starts_at, ends_at);
CREATE INDEX idx_live_events_open ON live_events(ended_at, ends_at);

UPDATE meta SET value = '12' WHERE key = 'schema_version';

-- +migrate down

DELETE FROM live_events WHERE kind = 'war';

CREATE TABLE live_events_rebuilt (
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

INSERT INTO live_events_rebuilt
  (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, ended_at, ended_by)
SELECT id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, ended_at, ended_by
FROM live_events;

DROP TABLE live_events;
ALTER TABLE live_events_rebuilt RENAME TO live_events;

CREATE INDEX idx_live_events_window ON live_events(starts_at, ends_at);
CREATE INDEX idx_live_events_open ON live_events(ended_at, ends_at);

UPDATE meta SET value = '11' WHERE key = 'schema_version';
