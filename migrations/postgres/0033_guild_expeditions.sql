-- Guild expeditions. Mirrors the SQLite 0033 migration with bigint timestamps.
-- Four new tables; nothing existing is altered.
--
-- +migrate up

CREATE TABLE guild_expeditions (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  expedition_key TEXT NOT NULL,
  period_start BIGINT NOT NULL CHECK (period_start >= 0),
  target INTEGER NOT NULL CHECK (target > 0),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  stage INTEGER NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 3),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled')),
  settled_at BIGINT,
  created_at BIGINT NOT NULL,
  CHECK (status <> 'settled' OR settled_at IS NOT NULL),
  UNIQUE (guild_id, period_start)
);
CREATE INDEX idx_guild_expeditions_guild ON guild_expeditions(guild_id, period_start DESC);

CREATE TABLE guild_expedition_contributions (
  expedition_id TEXT NOT NULL REFERENCES guild_expeditions(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  overflow_points INTEGER NOT NULL DEFAULT 0 CHECK (overflow_points >= 0),
  first_at BIGINT NOT NULL,
  last_at BIGINT NOT NULL,
  PRIMARY KEY (expedition_id, char_id)
);

CREATE TABLE guild_expedition_payouts (
  expedition_id TEXT NOT NULL REFERENCES guild_expeditions(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL,
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  items_json TEXT NOT NULL DEFAULT '[]',
  paid_at BIGINT NOT NULL,
  PRIMARY KEY (expedition_id, char_id)
);

CREATE TABLE guild_expedition_daily (
  expedition_id TEXT NOT NULL REFERENCES guild_expeditions(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL,
  day TEXT NOT NULL CHECK (length(day) = 10),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  PRIMARY KEY (expedition_id, char_id, day)
);

UPDATE meta SET value = '33' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS guild_expedition_daily;
DROP TABLE IF EXISTS guild_expedition_payouts;
DROP TABLE IF EXISTS guild_expedition_contributions;
DROP TABLE IF EXISTS guild_expeditions;

UPDATE meta SET value = '32' WHERE key = 'schema_version';
