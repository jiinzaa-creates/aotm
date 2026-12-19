-- Batch 264: the guild ledger also records membership changes. Postgres mirror
-- of the SQLite file.
--
-- Rollback: yes, but membership entries cannot fit the old action list, so the
-- down section removes those extra rows before restoring the old CHECK.

-- +migrate up

ALTER TABLE guild_bank_log DROP CONSTRAINT IF EXISTS guild_bank_log_action_check;
ALTER TABLE guild_bank_log
  ADD CONSTRAINT guild_bank_log_action_check CHECK (action IN (
    'deposit', 'withdraw', 'gold_deposit', 'gold_spend',
    'founded', 'member_join', 'member_leave', 'member_kick', 'member_rank', 'member_transfer'
  ));

UPDATE meta SET value = '55' WHERE key = 'schema_version';

-- +migrate down

DELETE FROM guild_bank_log WHERE action NOT IN ('deposit', 'withdraw', 'gold_deposit', 'gold_spend');
ALTER TABLE guild_bank_log DROP CONSTRAINT IF EXISTS guild_bank_log_action_check;
ALTER TABLE guild_bank_log
  ADD CONSTRAINT guild_bank_log_action_check CHECK (action IN ('deposit', 'withdraw', 'gold_deposit', 'gold_spend'));

UPDATE meta SET value = '54' WHERE key = 'schema_version';
