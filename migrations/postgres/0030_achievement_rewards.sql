-- Achievement rewards that are not gold. Mirrors the SQLite 0030 migration with
-- bigint timestamps. Both tables are new; nothing existing is altered.
--
-- +migrate up

CREATE TABLE character_reward_grant (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  reward_key TEXT NOT NULL CHECK (length(reward_key) BETWEEN 1 AND 96),
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 32),
  amount INTEGER NOT NULL DEFAULT 0,
  granted_at BIGINT NOT NULL,
  PRIMARY KEY (character_id, reward_key)
);

CREATE TABLE character_access (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  access_id TEXT NOT NULL CHECK (length(access_id) BETWEEN 1 AND 48),
  granted_at BIGINT NOT NULL,
  used_at BIGINT NULL,
  PRIMARY KEY (character_id, access_id)
);

CREATE INDEX idx_character_access_char ON character_access (character_id, access_id);

UPDATE meta SET value = '30' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_character_access_char;
DROP TABLE IF EXISTS character_access;
DROP TABLE IF EXISTS character_reward_grant;

UPDATE meta SET value = '29' WHERE key = 'schema_version';
