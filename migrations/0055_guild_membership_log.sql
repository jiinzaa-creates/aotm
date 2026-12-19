-- Batch 264: the guild ledger also records membership changes. The same table
-- and visibility now carry who founded, joined, left, was removed, changed
-- rank or received leadership, not only vault and treasury movements.
--
-- A monotonic `seq` column now orders the ledger. Timestamps alone are not
-- enough: several movements can land in the same millisecond, and random ids
-- do not reflect insertion order, so the page would shuffle equal-timestamp
-- rows and could skip or repeat one at a page boundary.
--
-- Rollback: yes, but membership entries cannot fit the old action list, so the
-- down section removes those extra rows before restoring the old CHECK.
-- Depends on application code: guild.ts writes the new action values.

-- +migrate up

CREATE TABLE guild_bank_log_new (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  char_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  char_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'deposit', 'withdraw', 'gold_deposit', 'gold_spend',
    'founded', 'member_join', 'member_leave', 'member_kick', 'member_rank', 'member_transfer'
  )),
  detail TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  at INTEGER NOT NULL
);
INSERT INTO guild_bank_log_new (id, guild_id, char_id, char_name, action, detail, amount, at)
  SELECT id, guild_id, char_id, char_name, action, detail, amount, at FROM guild_bank_log ORDER BY at, id;
DROP TABLE guild_bank_log;
ALTER TABLE guild_bank_log_new RENAME TO guild_bank_log;
CREATE INDEX idx_guild_bank_log_guild ON guild_bank_log(guild_id, seq DESC);

UPDATE meta SET value = '55' WHERE key = 'schema_version';

-- +migrate down

DELETE FROM guild_bank_log WHERE action NOT IN ('deposit', 'withdraw', 'gold_deposit', 'gold_spend');

CREATE TABLE guild_bank_log_old (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  char_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  char_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('deposit', 'withdraw', 'gold_deposit', 'gold_spend')),
  detail TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  at INTEGER NOT NULL
);
INSERT INTO guild_bank_log_old (id, guild_id, char_id, char_name, action, detail, amount, at)
  SELECT id, guild_id, char_id, char_name, action, detail, amount, at FROM guild_bank_log ORDER BY seq;
DROP TABLE guild_bank_log;
ALTER TABLE guild_bank_log_old RENAME TO guild_bank_log;
CREATE INDEX idx_guild_bank_log_guild ON guild_bank_log(guild_id, at DESC);

UPDATE meta SET value = '54' WHERE key = 'schema_version';
