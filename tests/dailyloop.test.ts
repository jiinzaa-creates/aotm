/**
 * The daily loop tells the truth: reset boundaries, grace-day wording, the
 * daily claim label, welcome-bundle amounts, pass cap wording, bounty level-ups,
 * arena season payout ranks and the stated UTC reset times.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { run } from '../server/db.ts';
import {
  DAY_MS,
  claimDaily,
  dailyDay,
  dailyFor,
  rewardForStreak,
} from '../server/game/daily.ts';
import { passFor } from '../server/game/pass.ts';
import {
  BOUNTY_DAY_ANCHOR,
  BOUNTY_WEEK_ANCHOR,
  bountyDayEnd,
  bountySlatesAt,
  bountyWeekEnd,
} from '../server/content/bounties.ts';
import { claimBounty, recordBountyKill } from '../server/game/bounties.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { xpToNext } from '../server/game/formulas.ts';
import { arenaView } from '../server/game/arena.ts';
import {
  ARENA_ANTI_FARM,
  ARENA_RATING,
  ARENA_REWARDS,
  ARENA_SEASON,
  previousSeasonId,
  seasonIdFor,
  seasonWindow,
} from '../server/content/arena.ts';
import { RAID_PERIOD_ANCHOR, raidResetAt } from '../server/content/raids.ts';
import { FACTION_WAR, warWindow } from '../server/content/war.ts';

const NOW = Date.UTC(2026, 11, 16, 12); // Wednesday 16 December 2026, 12:00 UTC
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(level = 1, xp = 0, gold = 0): { userId: string; id: string } {
  seq += 1;
  const userId = `u-loop-${RUN}-${seq}`;
  const id = `c-loop-${RUN}-${seq}`;
  const name = `Loop ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    userId,
    userId.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    userId,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET level = ?, xp = ?, gold = ? WHERE id = ?', level, xp, gold, id);
  return { userId, id };
}

test('the daily claim names the exact rung the server pays, including a paused grace claim', () => {
  const { id } = seedCharacter();
  const today = dailyDay(NOW);
  run(
    `INSERT INTO character_daily
       (character_id, last_day, streak, updated_at, grace_used_day, freezes, banked, welcome_bundle_day)
     VALUES (?, ?, 6, ?, -1, 0, 0, -1)`,
    id,
    today - 2,
    NOW,
  );
  const view = dailyFor(loadCharacterOrThrow(id), NOW);
  assert.equal(view.nextResetAt, Date.UTC(2026, 11, 17), 'the boundary is the next UTC midnight');
  assert.equal(view.streak, 6);
  assert.equal(view.today.day, 6, 'a grace claim pays the rung the run holds, not the next one');
  assert.equal(view.today.day, rewardForStreak(6).day);
  assert.equal(view.today.day, view.ladder.find((rung) => rung.upcoming)!.day);
  assert.equal(view.bankedDays, 0, 'the grace day is not also banked');

  const claimed = claimDaily(id, NOW);
  assert.equal(claimed.reward.gold, rewardForStreak(6).gold, 'the paid gold matches the named rung');
  assert.equal(claimed.reward.xp, rewardForStreak(6).xp, 'the paid XP matches the named rung');
  assert.equal(claimed.view.streak, 6, 'the run pauses instead of advancing');

  const daily = readFileSync('web/src/panels/Daily.tsx', 'utf8');
  assert.match(daily, /Claim day \{view\.today\.day\}/, 'the button uses the server rung');
  assert.doesNotMatch(daily, /Claim day \{Math\.min\(view\.streak \+ 1/, 'the button no longer guesses from streak');
  assert.match(daily, /claim the same rung again/, 'the copy says a grace claim pauses at the same rung');
  assert.match(daily, /grace day does not bank/i, 'the copy says the grace day is not also banked');
  assert.match(daily, /formatCount\(view\.welcome\.bundle\.gold\)\} gold \+\{' '\}/, 'the welcome button shows gold');
  assert.match(daily, /formatCount\(view\.welcome\.bundle\.xp\)\} XP/, 'the welcome button shows XP');
  assert.match(daily, /three daily rewards at the rung you hold/, 'the welcome bundle says what it pays');
});

test('the pass cap states its UTC boundary and that excess play is not banked', () => {
  const { id } = seedCharacter();
  const view = passFor(loadCharacterOrThrow(id), NOW);
  assert.equal(view.nextResetAt, Date.UTC(2026, 11, 17), 'the cap refills at the next UTC midnight');

  const pass = readFileSync('web/src/panels/Pass.tsx', 'utf8');
  assert.doesNotMatch(pass, /More play counts again tomorrow, at/, 'the copy no longer prepends tomorrow to a local time');
  assert.match(pass, /Today \(UTC\):/, 'the cap day is named as a UTC day');
  assert.match(pass, /cap refills at midnight UTC/, 'the reset boundary is named in UTC');
  assert.match(pass, /More play counts again at midnight UTC/, 'the reached-cap line names the UTC boundary');
  assert.match(pass, /Points past the daily cap are not banked for tomorrow/, 'overflow forfeiture is stated');
});

test('a bounty claim announces any level reached and the points it earned', () => {
  const threshold = xpToNext(1);
  const { id } = seedCharacter(1, threshold - 1, 0);
  const bounty = bountySlatesAt(NOW).daily[0]!;
  for (let index = 0; index < bounty.count; index += 1) {
    recordBountyKill(loadCharacterOrThrow(id), bounty.enemyId, bounty.worldId, NOW);
  }
  const result = claimBounty(loadCharacterOrThrow(id), bounty.id, NOW);
  assert.ok(result.xp >= 1);
  assert.ok(result.levelUps >= 1, 'the claim records the level gained');
  assert.equal(result.level, 2);
  assert.match(result.message, /Level 2 reached/);
  assert.match(result.message, /attribute point/);
  assert.match(result.message, /skill point/);
  assert.match(result.message, new RegExp(`${bounty.gold} gold and ${bounty.xp} experience`));

  const bounties = readFileSync('web/src/panels/Bounties.tsx', 'utf8');
  assert.match(bounties, /daily board turns over at midnight UTC/);
  assert.match(bounties, /weekly board turns over Monday at midnight UTC/);
});

test('bounty, raid and war reset boundaries match the stated UTC days', () => {
  // Bounty daily and weekly anchors.
  assert.equal(bountyDayEnd(NOW), Date.UTC(2026, 11, 17), 'daily board ends at the next UTC midnight');
  assert.equal(bountyWeekEnd(NOW), Date.UTC(2026, 11, 21), 'weekly board ends Monday 00:00 UTC');
  assert.equal((Date.UTC(2026, 11, 17) - BOUNTY_DAY_ANCHOR) % DAY_MS, 0);
  assert.equal((Date.UTC(2026, 11, 21) - BOUNTY_WEEK_ANCHOR) % (7 * DAY_MS), 0);

  // Raids unlock Monday 00:00 UTC.
  assert.equal(raidResetAt(NOW), Date.UTC(2026, 11, 21), 'raid reset is Monday 00:00 UTC');
  assert.equal((Date.UTC(2026, 11, 21) - RAID_PERIOD_ANCHOR) % (7 * DAY_MS), 0);
  assert.match(readFileSync('web/src/panels/Raids.tsx', 'utf8'), /next Monday 00:00 UTC reset/);

  // Faction war window is 00:00 to 06:00 UTC each day.
  const closedAtTen = warWindow(Date.UTC(2026, 11, 16, 10));
  assert.equal(closedAtTen.startsAt, Date.UTC(2026, 11, 16, 0));
  assert.equal(closedAtTen.endsAt, Date.UTC(2026, 11, 16, 6));
  assert.ok(closedAtTen.endsAt < Date.UTC(2026, 11, 16, 10), 'the window is closed at 10:00 UTC');
  assert.equal(
    closedAtTen.startsAt + FACTION_WAR.cycleHours * 60 * 60 * 1000,
    Date.UTC(2026, 11, 17, 0),
    'the next window opens at the next UTC midnight',
  );
  assert.match(readFileSync('web/src/panels/Factions.tsx', 'utf8'), /00:00 to 06:00 UTC/);
});

test('arena season payouts rank only rated fighters and the reset rules match the copy', () => {
  // A far-future season keeps this test isolated from rating rows other test
  // files leave behind in the shared test database.
  const now = Date.UTC(2035, 5, 15, 12);
  const season = seasonIdFor(now);
  const previous = previousSeasonId(season);
  assert.ok(seasonWindow(previous).end <= now, 'the previous season has ended');

  const hero = seedCharacter(10, 0, 0);
  const insertRating = (charId: string, rating: number, ratedMatches: number) =>
    run(
      `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?)`,
      charId,
      previous,
      rating,
      rating,
      ratedMatches,
      now,
    );
  // The hero played six rated bouts and finished below the 1000 start line.
  insertRating(hero.id, 900, 6);
  // Ten characters opened the Arena but never played a rated bout.
  for (let i = 0; i < 10; i += 1) insertRating(seedCharacter().id, 1000, 0);

  const view = arenaView(loadCharacterOrThrow(hero.id), now);
  assert.equal(view.seasonPayout?.season, previous);
  assert.equal(view.seasonPayout?.rank, 1, 'unplayed rows do not pad the payout rank');
  assert.equal(view.seasonPayout?.gold, ARENA_REWARDS.seasonPayouts[0]!.gold);
  assert.equal(
    view.rating,
    Math.round(ARENA_RATING.start + (900 - ARENA_RATING.start) * ARENA_SEASON.softResetFactor),
    'the new season rating is 1000 plus 25% of the distance above 1000',
  );
  assert.equal(view.wins, 0);
  assert.equal(view.losses, 0);
  assert.equal(view.ratedMatches, 0);

  const constants = [
    ARENA_RATING.start === 1000,
    ARENA_RATING.floor === 100,
    ARENA_SEASON.softResetFactor === 0.25,
    ARENA_SEASON.minMatchesForPayout === 5,
    ARENA_SEASON.payoutPercent === 0.2,
    ARENA_REWARDS.seasonPayouts.map((entry) => entry.gold).join(',') === '2500,1200,600,300',
  ];
  assert.ok(constants.every(Boolean), 'server constants still match the copy');
  const arena = readFileSync('web/src/panels/Arena.tsx', 'utf8');
  assert.match(arena, /1000 plus 25% of how far\s+above 1000/);
  assert.match(arena, /at least\s+5 rated bouts/);
  assert.match(arena, /top 20% of that season's ranked ladder/);
  assert.match(arena, /paid gold automatically/);
  assert.match(arena, /Rated defenses this UTC day/);
  assert.match(arena, /resets at\s+midnight UTC/);
  assert.equal(ARENA_ANTI_FARM.windowMs, 24 * 60 * 60 * 1000);
  assert.equal(ARENA_ANTI_FARM.fullValueMatches, 2);
  assert.equal(ARENA_ANTI_FARM.partialValueMatches, 4);
  assert.equal(ARENA_ANTI_FARM.partialMultiplier, 0.25);
  assert.equal(ARENA_ANTI_FARM.guildmateRewardMultiplier, 0.5);
  assert.equal(ARENA_ANTI_FARM.guildmateRatingMultiplier, 0.75);
  assert.match(
    arena,
    /first two rated bouts in a rolling 24 hours pay full rating and rewards,\s+the next two pay 25% of each/,
    'the arena names the full-value and partial-value repeat limits',
  );
  assert.match(arena, /later bouts pay nothing and move no rating until the pair's window\s+clears/);
  assert.match(arena, /guildmate halves base match gold and experience and moves rating 75% as far/);
});
