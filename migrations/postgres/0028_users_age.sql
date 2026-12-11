-- Age attestation on the account row. Mirrors the SQLite 0028 migration with a
-- bigint timestamp. Only `users` is altered; no date of birth and no email are
-- collected anywhere.
--
-- +migrate up

ALTER TABLE users ADD COLUMN age_confirmed_at BIGINT NULL;

UPDATE meta SET value = '28' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE users DROP COLUMN age_confirmed_at;

UPDATE meta SET value = '27' WHERE key = 'schema_version';
