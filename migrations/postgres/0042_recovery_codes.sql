-- Batch 53: account security. Postgres mirror of the SQLite file.
--
-- The same four columns and the same rule: a code is kept as its SHA-256 only,
-- a used code keeps `used_at`, and a new set deletes the old rows in one
-- transaction. Timestamps are bigint milliseconds.
--
-- +migrate up

CREATE TABLE recovery_codes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  created_at BIGINT NOT NULL CHECK (created_at >= 0),
  used_at BIGINT NULL CHECK (used_at IS NULL OR used_at >= created_at),
  PRIMARY KEY (user_id, code_hash)
);

CREATE INDEX idx_recovery_codes_user ON recovery_codes(user_id);

UPDATE meta SET value = '42' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS recovery_codes;

UPDATE meta SET value = '41' WHERE key = 'schema_version';
