-- Season 1: the pass and the arena both start on Monday 7 December 2026.
--
-- The season key is part of every row's identity, so re-anchoring the calendar
-- would make the new 's1' collide with the 's1' rows written back in January.
-- This migration keeps that history and moves it out of the way.
--
--   * Every season older than the window running today becomes 'oNN'
--     ('o01' ... 'o12'). The key sorts before 's', so a legacy season can never
--     match the live season, and zero padding keeps 'o09' before 'o13' for the
--     arena soft-reset lookup, which orders by season DESC.
--   * The pass archives the window that is live today (old 's13', 7 December to
--     4 January) and starts a fresh 's1': each account that had an 's13' ledger
--     row gets an 's1' row with 0 points and the same last_event_id, so the
--     milestones already counted are not counted a second time and a tier
--     already claimed in the old season is not granted again.
--   * The arena keeps the ladder it is already fighting in. Old 's13' rows
--     become 's1' because they are the same twenty-eight days, so the current
--     ratings, defense teams, pair history and matches carry over unchanged
--     instead of being wiped four days into a season.
--
-- Only data moves. No table and no column changes.
--
-- +migrate up

UPDATE season_progress SET season_id = 'o' || substr('00' || substr(season_id, 2), -2) WHERE season_id LIKE 's%' AND season_id <> 's13';
UPDATE season_claim SET season_id = 'o' || substr('00' || substr(season_id, 2), -2) WHERE season_id LIKE 's%' AND season_id <> 's13';
UPDATE pvp_ratings SET season = 'o' || substr('00' || substr(season, 2), -2) WHERE season LIKE 's%' AND season <> 's13';
UPDATE pvp_defense_teams SET season = 'o' || substr('00' || substr(season, 2), -2) WHERE season LIKE 's%' AND season <> 's13';
UPDATE pvp_matches SET season = 'o' || substr('00' || substr(season, 2), -2) WHERE season LIKE 's%' AND season <> 's13';
UPDATE pvp_pair_history SET season = 'o' || substr('00' || substr(season, 2), -2) WHERE season LIKE 's%' AND season <> 's13';

-- The live window is archived under a legacy key, then the pass opens at zero.
UPDATE season_progress SET season_id = 'o13' WHERE season_id = 's13';
UPDATE season_claim SET season_id = 'o13' WHERE season_id = 's13';

INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
SELECT user_id, 's1', 0, last_event_id, 0, 0, updated_at FROM season_progress WHERE season_id = 'o13';

-- The arena continues the season it is already playing, under its new name.
UPDATE pvp_ratings SET season = 's1' WHERE season = 's13';
UPDATE pvp_defense_teams SET season = 's1' WHERE season = 's13';
UPDATE pvp_matches SET season = 's1' WHERE season = 's13';
UPDATE pvp_pair_history SET season = 's1' WHERE season = 's13';

UPDATE meta SET value = '29' WHERE key = 'schema_version';

-- +migrate down

-- This is a one-way data migration: reversing the rename would collide with the
-- seasons played since, and a claim or a rating is not something to guess at.
-- Rolling back moves the schema version only; the history keeps its legacy keys.
UPDATE meta SET value = '28' WHERE key = 'schema_version';
