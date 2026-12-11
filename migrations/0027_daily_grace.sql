-- Streak grace, freeze and overflow reserve for the daily reward.
--
-- Four columns are added to `character_daily`; no other table changes.
--
--   grace_used_day     the UTC day index the one-day grace was last spent on
--                      (-1 means never). The grace comes back after seven days,
--                      so the column is stored rather than derived from the
--                      claim dates: a claim is only a day index, and a derived
--                      value could not tell two absences apart.
--   freezes            streak freezes held, 0 to 2. One is earned each time a
--                      seven-day run completes and spent automatically on the
--                      day that would have broken the run.
--   banked             unclaimed days held in the overflow reserve, 0 to 3. It
--                      is rewritten as the reserve grows and cleared on a claim.
--   welcome_bundle_day the UTC day index the welcome-back bundle was last
--                      claimed on (-1 means never), so the bundle pays once per
--                      return.
--
-- Every column has a default, so an existing row keeps working and a character
-- that never claimed a daily reward is unaffected.
--
-- +migrate up

ALTER TABLE character_daily ADD COLUMN grace_used_day INTEGER NOT NULL DEFAULT -1;
ALTER TABLE character_daily ADD COLUMN freezes INTEGER NOT NULL DEFAULT 0 CHECK (freezes BETWEEN 0 AND 2);
ALTER TABLE character_daily ADD COLUMN banked INTEGER NOT NULL DEFAULT 0 CHECK (banked BETWEEN 0 AND 3);
ALTER TABLE character_daily ADD COLUMN welcome_bundle_day INTEGER NOT NULL DEFAULT -1;

UPDATE meta SET value = '27' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE character_daily DROP COLUMN welcome_bundle_day;
ALTER TABLE character_daily DROP COLUMN banked;
ALTER TABLE character_daily DROP COLUMN freezes;
ALTER TABLE character_daily DROP COLUMN grace_used_day;

UPDATE meta SET value = '26' WHERE key = 'schema_version';
