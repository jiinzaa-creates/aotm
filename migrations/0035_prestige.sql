-- The Second Journey: one permanent keepsake per prestige, an optional vow, and
-- a journey stamp on every quest.
--
-- Existing characters are on journey 0 and see no behaviour change: the columns
-- default to "no vow", the keepsake table is empty, and a quest claimed before
-- this migration records claimed_journey = 0 so achievements still count it.
--
-- +migrate up

CREATE TABLE character_keepsakes (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  keepsake_id TEXT NOT NULL CHECK (keepsake_id IN ('attribute', 'skill', 'xp', 'profession', 'title')),
  detail TEXT,
  journey INTEGER NOT NULL CHECK (journey >= 1),
  chosen_at INTEGER NOT NULL CHECK (chosen_at >= 0),
  PRIMARY KEY (char_id, journey)
);

ALTER TABLE characters ADD COLUMN prestige_constraint TEXT;
ALTER TABLE characters ADD COLUMN constraint_broken INTEGER NOT NULL DEFAULT 0;

ALTER TABLE quests ADD COLUMN journey INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quests ADD COLUMN claimed_journey INTEGER;
UPDATE quests SET claimed_journey = 0 WHERE status = 'claimed';

UPDATE meta SET value = '35' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE quests DROP COLUMN claimed_journey;
ALTER TABLE quests DROP COLUMN journey;

ALTER TABLE characters DROP COLUMN constraint_broken;
ALTER TABLE characters DROP COLUMN prestige_constraint;

DROP TABLE IF EXISTS character_keepsakes;

UPDATE meta SET value = '34' WHERE key = 'schema_version';
