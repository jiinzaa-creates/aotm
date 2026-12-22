-- Repair & durability: equipped gear carries a 0-100 durability percent.
-- Existing rows start at 100; consumables and stacked items never wear.
-- At 0 an item is broken (its stats stop applying) but is never destroyed.
--
-- Rollback: yes. Drops the column; existing rows return without durability.
-- Depends on application code: character.ts/inventory.ts read and write it.

-- +migrate up

ALTER TABLE inventory ADD COLUMN durability INTEGER NOT NULL DEFAULT 100 CHECK (durability >= 0 AND durability <= 100);

UPDATE meta SET value = '56' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE inventory DROP COLUMN durability;

UPDATE meta SET value = '55' WHERE key = 'schema_version';
