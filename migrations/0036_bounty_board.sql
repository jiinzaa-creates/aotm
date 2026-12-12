-- The bounty board: one row per character, period and hunt.
--
-- The hunt definitions are content, not rows. This table stores only what a
-- character did: progress and the moment a completed hunt was claimed. A new
-- period has a new bounty id, so old progress cannot carry into it.
--
-- +migrate up

CREATE TABLE bounty_progress (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  period_start INTEGER NOT NULL CHECK (period_start >= 0),
  bounty_id TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  claimed_at INTEGER,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  UNIQUE (char_id, period_start, bounty_id)
);
CREATE INDEX idx_bounty_progress_board ON bounty_progress(char_id, period_start);

UPDATE meta SET value = '36' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_bounty_progress_board;
DROP TABLE IF EXISTS bounty_progress;

UPDATE meta SET value = '35' WHERE key = 'schema_version';
