-- Batch 44: name tombstones. Postgres mirror of the SQLite file.
--
-- A name and a date, and nothing else. Timestamps are bigint.
--
-- The ledger's append-only trigger also guards the `ON DELETE SET NULL` cascade
-- on `counterparty_char_id`, which made any character on another player's ledger
-- undeletable: the cascade's update was refused. The function is replaced with
-- one that lets that single write through — counterparty cleared, every other
-- column unchanged — and raises on anything else.
--
-- +migrate up

CREATE TABLE name_tombstones (
  kind TEXT NOT NULL CHECK (kind IN ('username', 'character')),
  name_lower TEXT NOT NULL CHECK (length(name_lower) BETWEEN 1 AND 64),
  deleted_at BIGINT NOT NULL CHECK (deleted_at >= 0),
  PRIMARY KEY (kind, name_lower)
);

CREATE OR REPLACE FUNCTION aotm_player_transactions_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.char_id IS NOT DISTINCT FROM OLD.char_id
     AND NEW.kind IS NOT DISTINCT FROM OLD.kind
     AND NEW.currency IS NOT DISTINCT FROM OLD.currency
     AND NEW.amount IS NOT DISTINCT FROM OLD.amount
     AND NEW.balance_after IS NOT DISTINCT FROM OLD.balance_after
     AND NEW.item_template_id IS NOT DISTINCT FROM OLD.item_template_id
     AND NEW.ref_type IS NOT DISTINCT FROM OLD.ref_type
     AND NEW.ref_id IS NOT DISTINCT FROM OLD.ref_id
     AND NEW.at IS NOT DISTINCT FROM OLD.at
     AND (NEW.counterparty_char_id IS NULL OR NEW.counterparty_char_id IS NOT DISTINCT FROM OLD.counterparty_char_id)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'player_transactions is append-only';
END;
$$;

UPDATE meta SET value = '41' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS name_tombstones;

CREATE OR REPLACE FUNCTION aotm_player_transactions_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'player_transactions is append-only';
END;
$$;

UPDATE meta SET value = '40' WHERE key = 'schema_version';
