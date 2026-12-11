-- Age attestation on the account row.
--
-- Registration now asks one question with a checkbox: are you 13 or older, or do
-- you have parental consent? The answer is stored as a timestamp, not as a date
-- of birth — the game still collects no date of birth and no email address, so
-- this column is the whole of it.
--
-- Existing accounts keep NULL, which means "not confirmed". They are asked once
-- on their next sign-in and the row is filled then. Nothing else changes: this
-- migration only adds one nullable column to `users`.
--
-- +migrate up

ALTER TABLE users ADD COLUMN age_confirmed_at INTEGER NULL;

UPDATE meta SET value = '28' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE users DROP COLUMN age_confirmed_at;

UPDATE meta SET value = '27' WHERE key = 'schema_version';
