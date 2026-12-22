-- Dungeon runs: persisted room sequences for the twelve dungeon locations.
-- A run is owned by one character (solo) or one party (shared). Participants
-- carry an active flag so the partial unique index guarantees at most one
-- active run per character without losing the history of finished runs.
--
-- Rollback: yes. Drops the three run tables; existing characters and locations
-- are untouched.

-- +migrate up

CREATE TABLE dungeon_runs (
  id TEXT PRIMARY KEY,
  dungeon_id TEXT NOT NULL,
  world_id TEXT NOT NULL,
  party_id TEXT,
  leader_char_id TEXT NOT NULL,
  rooms_json TEXT NOT NULL,
  room_index INTEGER NOT NULL DEFAULT 0 CHECK (room_index >= 0),
  rooms_cleared INTEGER NOT NULL DEFAULT 0 CHECK (rooms_cleared >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cleared', 'abandoned', 'defeated')),
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER,
  cleared_at INTEGER
);

CREATE INDEX idx_dungeon_runs_status ON dungeon_runs (status);

CREATE TABLE dungeon_run_participants (
  run_id TEXT NOT NULL REFERENCES dungeon_runs(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, char_id)
);

CREATE INDEX idx_dungeon_run_participants_char ON dungeon_run_participants (char_id);
CREATE UNIQUE INDEX idx_dungeon_run_participants_active ON dungeon_run_participants (char_id) WHERE active = 1;

CREATE TABLE dungeon_run_claims (
  run_id TEXT NOT NULL REFERENCES dungeon_runs(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL,
  gold INTEGER NOT NULL CHECK (gold >= 0),
  xp INTEGER NOT NULL CHECK (xp >= 0),
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, char_id)
);

UPDATE meta SET value = '57' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE dungeon_run_claims;
DROP TABLE dungeon_run_participants;
DROP TABLE dungeon_runs;

UPDATE meta SET value = '56' WHERE key = 'schema_version';
