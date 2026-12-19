-- Batch 261: guard saved character state at write time. Postgres mirror.
--
-- Rollback: yes. Drops the guard trigger and function; no data is lost.
-- Depends on application code: none.

-- +migrate up

CREATE OR REPLACE FUNCTION aotm_characters_state_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.gold < 0 OR NEW.xp < 0 OR NEW.level < 1
     OR NEW.skill_points < 0 OR NEW.attribute_points < 0
     OR NEW.hp < 0 OR NEW.energy < 0 OR NEW.stamina < 0 THEN
    RAISE EXCEPTION 'CHECK constraint failed: characters state out of range' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_characters_state_guard ON characters;
CREATE TRIGGER trg_characters_state_guard
BEFORE INSERT OR UPDATE ON characters
FOR EACH ROW EXECUTE FUNCTION aotm_characters_state_guard();

UPDATE meta SET value = '54' WHERE key = 'schema_version';

-- +migrate down

DROP TRIGGER IF EXISTS trg_characters_state_guard ON characters;
DROP FUNCTION IF EXISTS aotm_characters_state_guard();

UPDATE meta SET value = '53' WHERE key = 'schema_version';
