-- Daily rewards and achievements. Mirrors the SQLite 0025 migration with bigint
-- timestamps. Both tables are new; nothing existing is altered.
--
-- +migrate up

CREATE TABLE character_daily (
  character_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  last_day BIGINT NOT NULL DEFAULT -1,
  streak INTEGER NOT NULL DEFAULT 0 CHECK (streak >= 0),
  updated_at BIGINT NOT NULL
);

CREATE TABLE character_achievements (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL CHECK (length(achievement_id) BETWEEN 1 AND 64),
  unlocked_at BIGINT NOT NULL,
  PRIMARY KEY (character_id, achievement_id)
);

CREATE INDEX idx_character_achievements_char ON character_achievements (character_id, unlocked_at DESC);

UPDATE meta SET value = '25' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_character_achievements_char;
DROP TABLE IF EXISTS character_achievements;
DROP TABLE IF EXISTS character_daily;

UPDATE meta SET value = '24' WHERE key = 'schema_version';
