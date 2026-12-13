-- Batch 53: account security.
--
-- Recovery codes are the only way back into an account without the password:
-- there is no email on file, so there is nothing to send a link to. A row is a
-- user id, the SHA-256 of one code, when the set was made and when that code
-- was spent. The code itself is never stored, so a leak of this table cannot be
-- used to sign in.
--
-- A set is replaced as a whole: new codes delete the old rows in the same
-- transaction. A used code keeps its row with `used_at` set, so a replay is
-- refused and the operator can see that the code was spent.
--
-- +migrate up

CREATE TABLE recovery_codes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  used_at INTEGER NULL CHECK (used_at IS NULL OR used_at >= created_at),
  PRIMARY KEY (user_id, code_hash)
);

CREATE INDEX idx_recovery_codes_user ON recovery_codes(user_id);

UPDATE meta SET value = '42' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS recovery_codes;

UPDATE meta SET value = '41' WHERE key = 'schema_version';
