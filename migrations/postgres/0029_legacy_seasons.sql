-- Season 1: the pass and the arena both start on Monday 7 December 2026.
-- Mirrors the SQLite 0029 migration. The season key is part of every row's
-- identity, so the legacy keys are renamed out of the way before the live window
-- becomes the new season 1. Only data moves; no table or column changes.
--
-- +migrate up

UPDATE season_progress SET season_id = 'o' || lpad(substr(season_id, 2), 2, '0') WHERE season_id LIKE 's%' AND season_id <> 's13';
UPDATE season_claim SET season_id = 'o' || lpad(substr(season_id, 2), 2, '0') WHERE season_id LIKE 's%' AND season_id <> 's13';
UPDATE pvp_ratings SET season = 'o' || lpad(substr(season, 2), 2, '0') WHERE season LIKE 's%' AND season <> 's13';
UPDATE pvp_defense_teams SET season = 'o' || lpad(substr(season, 2), 2, '0') WHERE season LIKE 's%' AND season <> 's13';
UPDATE pvp_matches SET season = 'o' || lpad(substr(season, 2), 2, '0') WHERE season LIKE 's%' AND season <> 's13';
UPDATE pvp_pair_history SET season = 'o' || lpad(substr(season, 2), 2, '0') WHERE season LIKE 's%' AND season <> 's13';

UPDATE season_progress SET season_id = 'o13' WHERE season_id = 's13';
UPDATE season_claim SET season_id = 'o13' WHERE season_id = 's13';

INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
SELECT user_id, 's1', 0, last_event_id, 0, 0, updated_at FROM season_progress WHERE season_id = 'o13';

UPDATE pvp_ratings SET season = 's1' WHERE season = 's13';
UPDATE pvp_defense_teams SET season = 's1' WHERE season = 's13';
UPDATE pvp_matches SET season = 's1' WHERE season = 's13';
UPDATE pvp_pair_history SET season = 's1' WHERE season = 's13';

UPDATE meta SET value = '29' WHERE key = 'schema_version';

-- +migrate down

-- One-way data migration: reversing the rename would collide with the seasons
-- played since. The down section moves the schema version only.
UPDATE meta SET value = '28' WHERE key = 'schema_version';
