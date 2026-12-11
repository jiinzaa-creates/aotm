-- Ambition board.
--
-- `character_goals` records only what the player pinned and when it was finished.
-- The goal definitions (name, description, horizon, gold, what it reads) live in
-- `server/content/goals.ts` and are validated at boot, so changing a description
-- or a reward never rewrites a player's history and a completed goal is never
-- paid twice.
--
-- Both timestamps are unix milliseconds, like every other time column here.
--
-- +migrate up

CREATE TABLE character_goals (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  goal_key TEXT NOT NULL CHECK (length(goal_key) BETWEEN 1 AND 64),
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  completed_at INTEGER NULL,
  PRIMARY KEY (character_id, goal_key)
);

CREATE INDEX idx_character_goals_char ON character_goals (character_id, created_at DESC);

UPDATE meta SET value = '26' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_character_goals_char;
DROP TABLE IF EXISTS character_goals;

UPDATE meta SET value = '25' WHERE key = 'schema_version';
