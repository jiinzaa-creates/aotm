-- Batch 66: The Encounter Ledger. Per-character faced/felled counts for the
-- Codex bestiary, written only from settlement paths. Starts now; no backfill.
--
-- +migrate up

CREATE TABLE encounter_ledger (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  enemy_id TEXT NOT NULL,
  faced INTEGER NOT NULL DEFAULT 0 CHECK (faced >= 0),
  felled INTEGER NOT NULL DEFAULT 0 CHECK (felled >= 0),
  first_faced_at INTEGER NOT NULL CHECK (first_faced_at >= 0),
  last_faced_at INTEGER NOT NULL CHECK (last_faced_at >= 0),
  first_felled_at INTEGER CHECK (first_felled_at IS NULL OR first_felled_at >= 0),
  PRIMARY KEY (char_id, enemy_id)
);
CREATE INDEX idx_encounter_ledger_char ON encounter_ledger(char_id);

UPDATE meta SET value = '49' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_encounter_ledger_char;
DROP TABLE IF EXISTS encounter_ledger;

UPDATE meta SET value = '48' WHERE key = 'schema_version';
