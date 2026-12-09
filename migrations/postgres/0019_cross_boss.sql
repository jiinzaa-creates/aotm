-- Cross-server bosses. Mirrors the SQLite 0019 migration.
--
-- +migrate up

ALTER TABLE boss_damage ADD COLUMN world_id TEXT NOT NULL DEFAULT '';

CREATE INDEX idx_boss_damage_world ON boss_damage (boss_instance, world_id);

UPDATE meta SET value = '19' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_boss_damage_world;
ALTER TABLE boss_damage DROP COLUMN world_id;

UPDATE meta SET value = '18' WHERE key = 'schema_version';
