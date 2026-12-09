-- Cross-server bosses: one instance is reachable from several worlds, so each
-- contribution records the world where it was struck. A character's first blow
-- fixes their world for that instance; later damage from another world adds to
-- the same row and cannot move damage another world already earned.
--
-- +migrate up

ALTER TABLE boss_damage ADD COLUMN world_id TEXT NOT NULL DEFAULT '';

CREATE INDEX idx_boss_damage_world ON boss_damage (boss_instance, world_id);

UPDATE meta SET value = '19' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_boss_damage_world;
ALTER TABLE boss_damage DROP COLUMN world_id;

UPDATE meta SET value = '18' WHERE key = 'schema_version';
