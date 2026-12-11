-- Ambition board. Mirrors the SQLite 0026 migration with bigint timestamps.
-- The goal definitions live in code; this table only records what was pinned and
-- when it was finished.
--
-- +migrate up

CREATE TABLE character_goals (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  goal_key TEXT NOT NULL CHECK (length(goal_key) BETWEEN 1 AND 64),
  kind TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  completed_at BIGINT NULL,
  PRIMARY KEY (character_id, goal_key)
);

CREATE INDEX idx_character_goals_char ON character_goals (character_id, created_at DESC);

UPDATE meta SET value = '26' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_character_goals_char;
DROP TABLE IF EXISTS character_goals;

UPDATE meta SET value = '25' WHERE key = 'schema_version';
