-- Cosmetics store: account-wide ownership, per-character equipped slots.
--
-- A cosmetic is appearance only. The catalog lives in
-- `server/content/cosmetics.ts` and is validated at boot; these tables record
-- what an account bought and what a character wears. There is no stat column on
-- purpose: a cosmetic that changed a number would be a pay-to-win item, and the
-- store sells none.
--
-- Ownership is per account (`user_id`), so every character on the account can
-- wear a bought cosmetic. Equipping is per character and one per slot, enforced
-- by the primary key. `price_paid` is a snapshot: a later price change must not
-- rewrite what a player actually spent.
--
-- +migrate up

CREATE TABLE cosmetic_owned (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cosmetic_id TEXT NOT NULL CHECK (length(cosmetic_id) BETWEEN 1 AND 48),
  acquired_at INTEGER NOT NULL,
  price_paid INTEGER NOT NULL CHECK (price_paid >= 0),
  PRIMARY KEY (user_id, cosmetic_id)
);
CREATE INDEX idx_cosmetic_owned_user ON cosmetic_owned(user_id, acquired_at DESC);

CREATE TABLE cosmetic_equipped (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (slot IN ('outfit', 'mount', 'vfx', 'frame')),
  cosmetic_id TEXT NOT NULL CHECK (length(cosmetic_id) BETWEEN 1 AND 48),
  equipped_at INTEGER NOT NULL,
  PRIMARY KEY (character_id, slot)
);

UPDATE meta SET value = '15' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS cosmetic_equipped;
DROP TABLE IF EXISTS cosmetic_owned;

UPDATE meta SET value = '14' WHERE key = 'schema_version';
