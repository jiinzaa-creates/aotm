-- Quality-of-life state: one free attribute respec per character.
--
-- `respec_used` records that the free respec has been spent. After that a
-- respec costs gold (50 × level), and points are always returned to the pool.
-- Nothing else on the character changes, so level and gear are untouched.
--
-- +migrate up

ALTER TABLE characters ADD COLUMN respec_used INTEGER NOT NULL DEFAULT 0;

UPDATE meta SET value = '23' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE characters DROP COLUMN respec_used;

UPDATE meta SET value = '22' WHERE key = 'schema_version';
