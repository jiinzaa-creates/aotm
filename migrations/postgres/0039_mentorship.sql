-- Batch 35: a hand on the road. Postgres mirror of the SQLite file.
--
-- The snapshot columns are taken at acceptance; the claimed ledger is the only
-- new counter. Partial unique indexes keep one open pair per mentee and one open
-- row per mentor/mentee pair. Timestamps are bigint.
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
  milestones_claimed_json TEXT NOT NULL DEFAULT '[]',
  created_at BIGINT NOT NULL CHECK (created_at >= 0),
  accepted_at BIGINT,
  closed_at BIGINT,
  ended_by_char_id TEXT,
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
