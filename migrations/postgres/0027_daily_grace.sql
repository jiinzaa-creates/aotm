-- Streak grace, freeze and overflow reserve for the daily reward. Mirrors the
-- SQLite 0027 migration with bigint day columns. Only `character_daily` changes.
--
-- +migrate up

ALTER TABLE character_daily ADD COLUMN grace_used_day BIGINT NOT NULL DEFAULT -1;
ALTER TABLE character_daily ADD COLUMN freezes INTEGER NOT NULL DEFAULT 0 CHECK (freezes BETWEEN 0 AND 2);
ALTER TABLE character_daily ADD COLUMN banked INTEGER NOT NULL DEFAULT 0 CHECK (banked BETWEEN 0 AND 3);
ALTER TABLE character_daily ADD COLUMN welcome_bundle_day BIGINT NOT NULL DEFAULT -1;

UPDATE meta SET value = '27' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE character_daily DROP COLUMN welcome_bundle_day;
ALTER TABLE character_daily DROP COLUMN banked;
ALTER TABLE character_daily DROP COLUMN freezes;
ALTER TABLE character_daily DROP COLUMN grace_used_day;

UPDATE meta SET value = '26' WHERE key = 'schema_version';
