-- Batch 34: companions walk beside a character. Postgres mirror of the SQLite file.
--
-- Bond, the two UTC-day counters and the chosen name live here. The tier and its
-- rewards are derived on the server; the active pointer is one nullable column,
-- so a switch is instant and free. No column here touches combat or reward math.
--
-- +migrate up

CREATE TABLE character_companions (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  companion_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  bond_points INTEGER NOT NULL DEFAULT 0 CHECK (bond_points >= 0),
  overflow_points INTEGER NOT NULL DEFAULT 0 CHECK (overflow_points >= 0),
  claimed_at BIGINT NOT NULL CHECK (claimed_at >= 0),
  last_fed_day TEXT,
  feeds_today INTEGER NOT NULL DEFAULT 0 CHECK (feeds_today >= 0),
  last_kill_day TEXT,
  kills_today INTEGER NOT NULL DEFAULT 0 CHECK (kills_today >= 0),
  PRIMARY KEY (char_id, companion_id)
);

ALTER TABLE characters ADD COLUMN active_companion_id TEXT;

UPDATE meta SET value = '38' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE characters DROP COLUMN active_companion_id;

DROP TABLE IF EXISTS character_companions;

UPDATE meta SET value = '37' WHERE key = 'schema_version';
