-- Guild expeditions: one shared weekly job per guild.
--
-- A guild always has exactly one expedition row for the current week. The row
-- is created lazily on first read or contribution, so there is no cron and no
-- leader action. Progress, the stage reached and the target live here; the
-- target is written once and never moves again.
--
-- Four new tables. Nothing existing is altered: a guild's missions, bank and
-- roster keep working exactly as before, and dropping these tables only loses
-- expedition history.
--
-- +migrate up

CREATE TABLE guild_expeditions (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  expedition_key TEXT NOT NULL,
  -- Monday 00:00 UTC, the same anchor the raid lockout uses.
  period_start INTEGER NOT NULL CHECK (period_start >= 0),
  target INTEGER NOT NULL CHECK (target > 0),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  -- 0 to 3: how many of the three thresholds have been banked.
  stage INTEGER NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 3),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled')),
  settled_at INTEGER,
  created_at INTEGER NOT NULL,
  CHECK (status <> 'settled' OR settled_at IS NOT NULL),
  -- One expedition per guild per week, which is what makes creation idempotent.
  UNIQUE (guild_id, period_start)
);
CREATE INDEX idx_guild_expeditions_guild ON guild_expeditions(guild_id, period_start DESC);

-- One row per member per expedition. char_id is deliberately not a foreign key:
-- a member who leaves keeps the share they already earned.
CREATE TABLE guild_expedition_contributions (
  expedition_id TEXT NOT NULL REFERENCES guild_expeditions(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  overflow_points INTEGER NOT NULL DEFAULT 0 CHECK (overflow_points >= 0),
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (expedition_id, char_id)
);

-- The settlement receipt: what one member was paid, in the same transaction as
-- the grant. The primary key makes a second settlement write nothing.
CREATE TABLE guild_expedition_payouts (
  expedition_id TEXT NOT NULL REFERENCES guild_expeditions(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL,
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  items_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items_json)),
  paid_at INTEGER NOT NULL,
  PRIMARY KEY (expedition_id, char_id)
);

-- The daily cap, per member per UTC day. Kept rather than derived so a cap
-- change never rewrites a past day.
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
