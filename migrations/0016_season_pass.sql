-- Seasonal cosmetic pass: the points ledger and the claimed tiers.
--
-- `season_progress` is a ledger, not a cache. It stores the season points already
-- counted and the highest telemetry row id that was counted, so a read adds only
-- new rows and the same event is never worth points twice. That keeps working
-- after telemetry retention prunes old rows: counted points stay here.
--
-- `season_claim` is keyed by account, season and tier, so a tier is claimed once.
-- A claim inserts into `cosmetic_owned` with `price_paid = 0`; a pass reward is
-- then just another owned cosmetic and the wardrobe rules apply unchanged.
--
-- +migrate up

CREATE TABLE season_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL CHECK (length(season_id) BETWEEN 1 AND 8),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  last_event_id INTEGER NOT NULL DEFAULT 0 CHECK (last_event_id >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, season_id)
);

CREATE TABLE season_claim (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL CHECK (length(season_id) BETWEEN 1 AND 8),
  tier INTEGER NOT NULL CHECK (tier >= 1),
  cosmetic_id TEXT NOT NULL CHECK (length(cosmetic_id) BETWEEN 1 AND 48),
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, season_id, tier)
);

UPDATE meta SET value = '16' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS season_claim;
DROP TABLE IF EXISTS season_progress;

UPDATE meta SET value = '15' WHERE key = 'schema_version';
