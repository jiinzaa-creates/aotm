-- Batch 261: guard saved character state at write time. Gold, experience,
-- level, points and the three pools can never be stored below their floors.
-- The columns were created without CHECK constraints in 0001; these triggers
-- add the guard without rebuilding tables that other rows reference.
--
-- Rollback: yes. Drops only the guard triggers; no data is lost.
-- Depends on application code: none.

-- +migrate up

CREATE TRIGGER trg_characters_state_guard_insert
BEFORE INSERT ON characters
WHEN NEW.gold < 0 OR NEW.xp < 0 OR NEW.level < 1
  OR NEW.skill_points < 0 OR NEW.attribute_points < 0
  OR NEW.hp < 0 OR NEW.energy < 0 OR NEW.stamina < 0
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: characters state out of range');
END;

CREATE TRIGGER trg_characters_state_guard_update
BEFORE UPDATE OF gold, xp, level, skill_points, attribute_points, hp, energy, stamina ON characters
WHEN NEW.gold < 0 OR NEW.xp < 0 OR NEW.level < 1
  OR NEW.skill_points < 0 OR NEW.attribute_points < 0
  OR NEW.hp < 0 OR NEW.energy < 0 OR NEW.stamina < 0
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: characters state out of range');
END;

UPDATE meta SET value = '54' WHERE key = 'schema_version';

-- +migrate down

DROP TRIGGER IF EXISTS trg_characters_state_guard_insert;
DROP TRIGGER IF EXISTS trg_characters_state_guard_update;

UPDATE meta SET value = '53' WHERE key = 'schema_version';
