-- Four-player raids: shared raid encounters, scripted mechanic state and
-- weekly per-character lockouts.
--
-- A raid reuses `party_encounters` for its authoritative health, statuses and
-- log; `raid_id` marks the row as a raid and `mechanics_json` records which
-- health-threshold scripts have already fired. Lockouts are keyed by character,
-- raid and the Monday 00:00 UTC period, so a clear can only be recorded once per
-- character per week and a new week starts with no row.

-- +migrate up

ALTER TABLE party_encounters ADD COLUMN raid_id TEXT;
ALTER TABLE party_encounters ADD COLUMN mechanics_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(mechanics_json) AND json_type(mechanics_json) = 'array');
CREATE INDEX idx_party_encounters_raid ON party_encounters(raid_id) WHERE raid_id IS NOT NULL;

CREATE TABLE raid_lockouts (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  raid_id TEXT NOT NULL CHECK (length(raid_id) BETWEEN 1 AND 64),
  boss_id TEXT NOT NULL CHECK (length(boss_id) BETWEEN 1 AND 64),
  period_start INTEGER NOT NULL CHECK (period_start >= 0),
  cleared_at INTEGER NOT NULL,
  PRIMARY KEY (char_id, raid_id, period_start),
  CHECK (cleared_at >= period_start)
);
CREATE INDEX idx_raid_lockouts_period ON raid_lockouts(raid_id, period_start);
CREATE INDEX idx_raid_lockouts_char ON raid_lockouts(char_id, cleared_at DESC);

UPDATE meta SET value = '9' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_raid_lockouts_char;
DROP INDEX IF EXISTS idx_raid_lockouts_period;
DROP TABLE IF EXISTS raid_lockouts;
DROP INDEX IF EXISTS idx_party_encounters_raid;
ALTER TABLE party_encounters DROP COLUMN mechanics_json;
ALTER TABLE party_encounters DROP COLUMN raid_id;

UPDATE meta SET value = '8' WHERE key = 'schema_version';
