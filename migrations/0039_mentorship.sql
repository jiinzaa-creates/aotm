-- Batch 35: a hand on the road.
--
-- One row per request or pair. The snapshot columns are taken when the pair is
-- accepted, so a level, quest count or trade tier that was already true before
-- the pairing pays nothing. The claimed ledger is the only new counter; every
-- milestone is otherwise read from the tables the game already keeps.
--
-- The partial unique indexes are the real guard: a mentee can have only one
-- pending or active pair, and one mentor/mentee pair can be open only once.
-- Ended and graduated rows stay for history and for the claimed ledger.
--
-- +migrate up

CREATE TABLE mentorships (
  id TEXT PRIMARY KEY,
  mentor_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  mentee_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'ended', 'graduated', 'expired')),
  snapshot_level INTEGER NOT NULL DEFAULT 0 CHECK (snapshot_level >= 0),
  snapshot_quests INTEGER NOT NULL DEFAULT 0 CHECK (snapshot_quests >= 0),
  snapshot_tier INTEGER NOT NULL DEFAULT 0 CHECK (snapshot_tier >= 0),
  milestones_claimed_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(milestones_claimed_json)),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  accepted_at INTEGER,
  closed_at INTEGER,
  -- Who ended the pair. A mentor who ends a pair cannot take a new one until
  -- the next UTC day; a mentee who ends one may ask again at once.
  ended_by_char_id TEXT,
  -- Who sent the request. The other party is the one who may answer it.
  requested_by_char_id TEXT NOT NULL,
  CHECK (mentor_char_id <> mentee_char_id)
);

CREATE UNIQUE INDEX idx_mentorships_mentee_open
  ON mentorships(mentee_char_id)
  WHERE status IN ('pending', 'active');
CREATE UNIQUE INDEX idx_mentorships_pair_open
  ON mentorships(mentor_char_id, mentee_char_id)
  WHERE status IN ('pending', 'active');
CREATE INDEX idx_mentorships_mentor_status ON mentorships(mentor_char_id, status);
CREATE INDEX idx_mentorships_mentee_status ON mentorships(mentee_char_id, status);

ALTER TABLE characters ADD COLUMN mentor_points INTEGER NOT NULL DEFAULT 0 CHECK (mentor_points >= 0);
ALTER TABLE characters ADD COLUMN mentorship_graduated INTEGER NOT NULL DEFAULT 0 CHECK (mentorship_graduated IN (0, 1));

UPDATE meta SET value = '39' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE characters DROP COLUMN mentorship_graduated;
ALTER TABLE characters DROP COLUMN mentor_points;

DROP TABLE IF EXISTS mentorships;

UPDATE meta SET value = '38' WHERE key = 'schema_version';
