-- Seasonal cosmetic pass. Mirrors the SQLite 0016 migration with bigint
-- timestamps; the ledger and claim keys are identical.
--
-- +migrate up

CREATE TABLE season_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL CHECK (length(season_id) BETWEEN 1 AND 8),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  last_event_id BIGINT NOT NULL DEFAULT 0 CHECK (last_event_id >= 0),
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, season_id)
);

CREATE TABLE season_claim (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL CHECK (length(season_id) BETWEEN 1 AND 8),
  tier INTEGER NOT NULL CHECK (tier >= 1),
  cosmetic_id TEXT NOT NULL CHECK (length(cosmetic_id) BETWEEN 1 AND 48),
  claimed_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, season_id, tier)
);

UPDATE meta SET value = '16' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS season_claim;
DROP TABLE IF EXISTS season_progress;

UPDATE meta SET value = '15' WHERE key = 'schema_version';
