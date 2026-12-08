-- +migrate up
-- Faction wars: timed windows per faction world, contribution from kills and
-- supplied gold, and the territory that changes hands when a window settles.
-- The war rows are per world and cycle so a settlement can never be applied
-- twice, and the ledger keeps every point auditable.

CREATE TABLE faction_wars (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL CHECK (length(world_id) BETWEEN 1 AND 64),
  cycle INTEGER NOT NULL CHECK (cycle >= 0),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'active', 'settled')),
  winner_faction_id TEXT CHECK (winner_faction_id IS NULL OR length(winner_faction_id) BETWEEN 1 AND 64),
  settled_at INTEGER,
  created_at INTEGER NOT NULL,
  CHECK (ends_at > starts_at),
  -- A settled war always records when it settled; an open one never pretends it did.
  CHECK ((status = 'settled') = (settled_at IS NOT NULL)),
  -- Only a settled war may name a winner.
  CHECK (winner_faction_id IS NULL OR status = 'settled')
);
CREATE UNIQUE INDEX idx_faction_wars_cycle ON faction_wars(world_id, cycle);
CREATE INDEX idx_faction_wars_due ON faction_wars(status, ends_at);

CREATE TABLE faction_territories (
  world_id TEXT PRIMARY KEY,
  faction_id TEXT NOT NULL CHECK (length(faction_id) BETWEEN 1 AND 64),
  control_since INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE faction_war_contributions (
  war_id TEXT NOT NULL REFERENCES faction_wars(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  faction_id TEXT NOT NULL CHECK (length(faction_id) BETWEEN 1 AND 64),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (war_id, char_id)
);
CREATE INDEX idx_faction_war_standings ON faction_war_contributions(war_id, faction_id, points DESC);
CREATE INDEX idx_faction_war_by_faction ON faction_war_contributions(faction_id, updated_at DESC);

CREATE TABLE faction_war_ledger (
  id TEXT PRIMARY KEY,
  war_id TEXT NOT NULL REFERENCES faction_wars(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  faction_id TEXT NOT NULL CHECK (length(faction_id) BETWEEN 1 AND 64),
  source TEXT NOT NULL CHECK (source IN ('kill', 'supply')),
  points INTEGER NOT NULL CHECK (points > 0),
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  at INTEGER NOT NULL,
  -- Only supplied gold carries a gold amount.
  CHECK (source = 'supply' OR gold = 0)
);
CREATE INDEX idx_faction_war_ledger_char ON faction_war_ledger(char_id, at DESC);
CREATE INDEX idx_faction_war_ledger_war ON faction_war_ledger(war_id, at DESC);

UPDATE meta SET value = '8' WHERE key = 'schema_version';

-- +migrate down
DROP INDEX IF EXISTS idx_faction_war_ledger_war;
DROP INDEX IF EXISTS idx_faction_war_ledger_char;
DROP TABLE IF EXISTS faction_war_ledger;
DROP INDEX IF EXISTS idx_faction_war_by_faction;
DROP INDEX IF EXISTS idx_faction_war_standings;
DROP TABLE IF EXISTS faction_war_contributions;
DROP TABLE IF EXISTS faction_territories;
DROP INDEX IF EXISTS idx_faction_wars_due;
DROP INDEX IF EXISTS idx_faction_wars_cycle;
DROP TABLE IF EXISTS faction_wars;

UPDATE meta SET value = '7' WHERE key = 'schema_version';
