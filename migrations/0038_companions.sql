-- Batch 34: companions walk beside a character.
--
-- One row per claimed companion. Bond points, the two UTC-day counters and the
-- chosen name live here; the tier, its rewards and the next threshold are
-- derived on the server from bond_points, never stored and never sent by the
-- client. The active companion is a single nullable pointer on the character, so
-- switching is instant, free and has no cooldown.
--
-- Nothing here is purchasable and nothing here feeds a combat formula: the table
-- has no stat, gold, experience or drop column.
--
-- +migrate up

CREATE TABLE character_companions (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  companion_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  bond_points INTEGER NOT NULL DEFAULT 0 CHECK (bond_points >= 0),
  -- Kill points over the thirty-a-day cap. Recorded, never counted.
  overflow_points INTEGER NOT NULL DEFAULT 0 CHECK (overflow_points >= 0),
  claimed_at INTEGER NOT NULL CHECK (claimed_at >= 0),
  -- The last UTC day a meal counted, and how many counted that day.
  last_fed_day TEXT,
  feeds_today INTEGER NOT NULL DEFAULT 0 CHECK (feeds_today >= 0),
  -- The last UTC day a kill counted, and how many counted that day.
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
