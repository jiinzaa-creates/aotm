-- Daily rewards and achievements.
--
-- `character_daily` keeps one row per character: the last UTC day the reward was
-- claimed and the streak that counted it. The reward itself is never stored —
-- the server recomputes it from the stored day and the fixed ladder — so a
-- client cannot claim a bigger day than the streak it actually holds.
--
-- `character_achievements` is a ledger, one row per unlocked achievement. The
-- definitions live in `server/content/achievements.ts` and are validated at
-- boot; a row here only says that character earned it at that time, so a later
-- definition change never rewrites history.
--
-- Both tables are new. Nothing existing is altered.
--
-- +migrate up

CREATE TABLE character_daily (
  character_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  last_day INTEGER NOT NULL DEFAULT -1,
  streak INTEGER NOT NULL DEFAULT 0 CHECK (streak >= 0),
  updated_at INTEGER NOT NULL
);

CREATE TABLE character_achievements (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL CHECK (length(achievement_id) BETWEEN 1 AND 64),
  unlocked_at INTEGER NOT NULL,
  PRIMARY KEY (character_id, achievement_id)
);

CREATE INDEX idx_character_achievements_char ON character_achievements (character_id, unlocked_at DESC);

UPDATE meta SET value = '25' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_character_achievements_char;
DROP TABLE IF EXISTS character_achievements;
DROP TABLE IF EXISTS character_daily;

UPDATE meta SET value = '24' WHERE key = 'schema_version';
