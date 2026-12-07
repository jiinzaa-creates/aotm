-- Player mail and the currency/item ledger.
--
-- Ownership rules:
--   * Mail belongs to its recipient: deleting the character deletes their inbox,
--     so no unread reward can be handed to a character that no longer exists.
--   * Mail from a deleted sender survives. The sender column is nullable and set
--     to NULL, while `sender_name` keeps the display snapshot, so system mail and
--     mail from retired characters still render correctly.
--   * Ledger rows belong to the character whose balance they explain. They are
--     removed only when that character is deleted (a support action) and cannot be
--     rewritten: an UPDATE trigger aborts the statement. DELETE is left available
--     because SQLite cannot tell an application delete from the cascade that runs
--     when a character is removed; application code must never delete them.

-- +migrate up

CREATE TABLE mail (
  id TEXT PRIMARY KEY,
  sender_char_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL CHECK (length(sender_name) BETWEEN 1 AND 32),
  recipient_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 80),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  -- Attachments are always an array of {templateId, qty} objects, never a bare object.
  items_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items_json) AND json_type(items_json) = 'array'),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  read_at INTEGER,
  claimed_at INTEGER,
  CHECK (expires_at > created_at),
  CHECK (read_at IS NULL OR read_at >= created_at),
  CHECK (claimed_at IS NULL OR claimed_at >= created_at)
);
CREATE INDEX idx_mail_recipient ON mail(recipient_char_id, created_at DESC);
CREATE INDEX idx_mail_unread ON mail(recipient_char_id) WHERE read_at IS NULL;
CREATE INDEX idx_mail_unclaimed ON mail(expires_at) WHERE claimed_at IS NULL;
CREATE INDEX idx_mail_sender ON mail(sender_char_id);

-- Every change to a character's gold, XP or item count is written here with the
-- resulting balance, so the current value can always be audited against history.
-- `amount` is signed for gold/xp and a positive quantity for items.
CREATE TABLE player_transactions (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (
    kind IN ('combat', 'quest', 'shop', 'market', 'mail', 'guild', 'repair', 'enhance', 'salvage', 'admin', 'transfer', 'reward')
  ),
  currency TEXT NOT NULL DEFAULT 'gold' CHECK (currency IN ('gold', 'xp', 'item')),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  item_template_id TEXT,
  ref_type TEXT,
  ref_id TEXT,
  counterparty_char_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  at INTEGER NOT NULL,
  -- Items always name their template and move in positive quantities.
  CHECK (currency <> 'item' OR (item_template_id IS NOT NULL AND amount > 0)),
  -- Currency rows never carry an item template.
  CHECK (currency = 'item' OR item_template_id IS NULL),
  -- A character cannot be their own counterparty (no self-trades).
  CHECK (counterparty_char_id IS NULL OR counterparty_char_id <> char_id)
);
CREATE INDEX idx_player_transactions_char ON player_transactions(char_id, at DESC);
CREATE INDEX idx_player_transactions_ref ON player_transactions(ref_type, ref_id);
CREATE INDEX idx_player_transactions_kind ON player_transactions(kind, at DESC);

CREATE TRIGGER trg_player_transactions_append_only
BEFORE UPDATE ON player_transactions
BEGIN
  SELECT RAISE(ABORT, 'player_transactions is append-only');
END;

UPDATE meta SET value = '3' WHERE key = 'schema_version';

-- +migrate down

DROP TRIGGER IF EXISTS trg_player_transactions_append_only;
DROP TABLE IF EXISTS player_transactions;
DROP TABLE IF EXISTS mail;

UPDATE meta SET value = '2' WHERE key = 'schema_version';
