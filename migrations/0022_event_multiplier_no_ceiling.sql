-- Live events lose the multiplier ceiling.
--
-- `multiplier` was CHECK-constrained to 1.1–10. Operators can now set any
-- multiplier at or above the 1.1 floor, so the only remaining check is that
-- floor. SQLite cannot alter a CHECK in place, so the table is rebuilt with the
-- new constraint, every row copied across and both schedule indexes recreated.
-- Rolling back deletes events above 10 (they cannot satisfy the old CHECK) and
-- restores the old table.
--
-- +migrate up

CREATE TABLE live_events_rebuilt (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('xp', 'gold', 'drops', 'war', 'quest')),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 3 AND 60),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  multiplier REAL NOT NULL CHECK (multiplier >= 1.1),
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

UPDATE meta SET value = '22' WHERE key = 'schema_version';

-- +migrate down

DELETE FROM live_events WHERE multiplier > 10;

CREATE TABLE live_events_rebuilt (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('xp', 'gold', 'drops', 'war', 'quest')),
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

UPDATE meta SET value = '21' WHERE key = 'schema_version';
