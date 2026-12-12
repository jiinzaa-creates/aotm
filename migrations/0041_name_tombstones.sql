-- Batch 44: name tombstones.
--
-- A deleted account keeps nothing about its owner. The one thing that stays is
-- the lower-cased username and the lower-cased character names, so the same name
-- cannot be claimed again by someone else and quietly stand in for a player who
-- asked to be forgotten. Nothing here names the account, the character, the
-- email or the reason: a row is a name and a date.
--
-- Deletion writes a row inside the same transaction that removes the account, so
-- a rolled-back delete leaves no tombstone behind.
--
-- The second half of this file narrows the ledger's append-only trigger. The
-- ledger's `counterparty_char_id` is `ON DELETE SET NULL`, but the trigger fired
-- on that cascade too and aborted it, so no character who ever appeared on
-- another player's ledger could be deleted at all. The trigger now allows one
-- exact shape of update — clearing the counterparty and nothing else — and still
-- refuses every other write, so history stays unrewritable.
--
-- +migrate up

CREATE TABLE name_tombstones (
  kind TEXT NOT NULL CHECK (kind IN ('username', 'character')),
  name_lower TEXT NOT NULL CHECK (length(name_lower) BETWEEN 1 AND 64),
  deleted_at INTEGER NOT NULL CHECK (deleted_at >= 0),
  PRIMARY KEY (kind, name_lower)
);

DROP TRIGGER IF EXISTS trg_player_transactions_append_only;

CREATE TRIGGER trg_player_transactions_append_only
BEFORE UPDATE ON player_transactions
WHEN NOT (
  NEW.id IS OLD.id
  AND NEW.char_id IS OLD.char_id
  AND NEW.kind IS OLD.kind
  AND NEW.currency IS OLD.currency
  AND NEW.amount IS OLD.amount
  AND NEW.balance_after IS OLD.balance_after
  AND NEW.item_template_id IS OLD.item_template_id
  AND NEW.ref_type IS OLD.ref_type
  AND NEW.ref_id IS OLD.ref_id
  AND NEW.at IS OLD.at
  AND (NEW.counterparty_char_id IS NULL OR NEW.counterparty_char_id IS OLD.counterparty_char_id)
)
BEGIN
  SELECT RAISE(ABORT, 'player_transactions is append-only');
END;

UPDATE meta SET value = '41' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS name_tombstones;

DROP TRIGGER IF EXISTS trg_player_transactions_append_only;

CREATE TRIGGER trg_player_transactions_append_only
BEFORE UPDATE ON player_transactions
BEGIN
  SELECT RAISE(ABORT, 'player_transactions is append-only');
END;

UPDATE meta SET value = '40' WHERE key = 'schema_version';
