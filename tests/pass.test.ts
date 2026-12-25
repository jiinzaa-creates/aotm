/**
 * Seasonal pass: season math, the telemetry ledger, the reward bundles and the
 * claim rules.
 *
 * These run against the throwaway database supplied by `scripts/test.mjs`. The
 * point is the accounting: a telemetry row is worth its weight once, only inside
 * the season window, and a claim needs the tier reached, happens once, and
 * grants the whole bundle — cosmetic, item, attribute point and title — with no
 * gold moving.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import {
  PASS_ATTRIBUTE_TOTAL,
  PASS_DAILY_CAP,
  PASS_ONLY_ITEM_IDS,
  PASS_POINTS,
  PASS_SEASON,
  PASS_TIERS,
  passRewardErrors,
  passSeasonDaysLeft,
  passSeasonId,
  passSeasonName,
  passSeasonWindow,
  passTierFor,
} from '../server/content/pass.ts';
import { ARENA_SEASON, seasonIdFor, seasonWindow } from '../server/content/arena.ts';
import { COSMETIC_BY_ID } from '../server/content/cosmetics.ts';
import { ITEM_BY_ID } from '../server/content/items.ts';
import { validateContent } from '../server/content/index.ts';
import { claimPassTier, passFor } from '../server/game/pass.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { listOnMarket, salvage, sell } from '../server/game/inventory.ts';
import { HttpError } from '../server/errors.ts';

/** A day inside season 1 of the new calendar. */
const NOW = Date.UTC(2026, 11, 11, 12);
const DAY = 86_400_000;
let seq = 0;

function seedCharacter(gold = 0, userId?: string): { userId: string; charId: string } {
  seq += 1;
  const user = userId ?? `u-pass-${seq}`;
  const charId = `c-pass-${seq}`;
  const name = `Pass Tester ${seq}`;
  if (!userId) {
    run(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      user,
      name,
      name.toLowerCase(),
      'scrypt$test',
      NOW,
    );
  }
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', gold, charId);
  return { userId: user, charId };
}

function event(userId: string, name: string, at: number, charId: string | null = null): void {
  run(
    'INSERT INTO telemetry_event (at, name, char_ref, user_ref, props_json) VALUES (?, ?, ?, ?, ?)',
    at,
    name,
    charId,
    userId,
    '{}',
  );
}

/** Puts points straight into the ledger, the way a long season would. */
function grantPoints(userId: string, points: number, season = 's1'): void {
  run(
    `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
     VALUES (?, ?, ?, 0, 0, 0, ?)
     ON CONFLICT(user_id, season_id) DO UPDATE SET points = excluded.points`,
    userId,
    season,
    points,
    NOW,
  );
}

function inventoryIds(charId: string): string[] {
  return all<{ id: string }>('SELECT id FROM inventory WHERE char_id = ?', charId).map((row) => row.id);
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
  return 'no_error';
}

test('season 1 starts on 7 December 2026 and both systems agree on it', () => {
  assert.equal(PASS_SEASON.epoch, Date.UTC(2026, 11, 7));
  assert.equal(ARENA_SEASON.epoch, PASS_SEASON.epoch, 'the arena and the pass share one epoch');
  assert.equal(passSeasonId(NOW), 's1');
  assert.equal(passSeasonName('s1'), 'Season of the Ember Archive');
  assert.equal(seasonIdFor(NOW), 's1', 'the arena calls this day the same season');
  assert.equal(passSeasonId(PASS_SEASON.epoch + 27 * DAY), 's1');
  assert.equal(passSeasonId(PASS_SEASON.epoch + 28 * DAY), 's2');
  assert.equal(passSeasonName('s2'), 'Season 2');

  const window = passSeasonWindow('s1');
  assert.equal(window.start, PASS_SEASON.epoch);
  assert.equal(window.end, Date.UTC(2027, 0, 4));
  assert.deepEqual(seasonWindow('s1'), window, 'the arena window is the same twenty-eight days');
  assert.equal(passSeasonDaysLeft('s1', window.start), 28);
  assert.equal(passSeasonDaysLeft('s1', window.end), 0);
});

test('tierForPoints returns the highest reached tier', () => {
  assert.equal(passTierFor(0), 0);
  assert.equal(passTierFor(99), 0);
  assert.equal(passTierFor(100), 1);
  assert.equal(passTierFor(249), 1);
  assert.equal(passTierFor(250), 2);
  assert.equal(passTierFor(2200), 6);
  assert.equal(passTierFor(99_999), 6);
});

test('the six bundles are valid and inside the season budget', () => {
  assert.deepEqual(validateContent(), []);
  assert.deepEqual(passRewardErrors(), []);
  assert.equal(PASS_TIERS.length, 6);

  let attributePoints = 0;
  let items = 0;
  let titles = 0;
  for (const tier of PASS_TIERS) {
    const cosmetic = COSMETIC_BY_ID.get(tier.cosmeticId);
    assert.ok(cosmetic, `${tier.cosmeticId} exists`);
    assert.equal(cosmetic!.source, 'pass');
    assert.equal(cosmetic!.price, 0);
    attributePoints += tier.attributePoints ?? 0;
    if (tier.itemId) {
      items += 1;
      const template = ITEM_BY_ID.get(tier.itemId);
      assert.ok(template, `${tier.itemId} exists`);
      assert.ok(PASS_ONLY_ITEM_IDS.has(tier.itemId), `${tier.itemId} is pass-only`);
      assert.equal(template!.minLevel >= 10, true, 'a season item is not a starting item');
    }
    if (tier.title) titles += 1;
  }

  assert.equal(attributePoints, 6, 'a season pays six attribute points');
  assert.equal(PASS_ATTRIBUTE_TOTAL, 6);
  assert.equal(items, 4, 'four unique items');
  assert.equal(titles, 1, 'one title');
  assert.equal(PASS_POINTS.combat_victory, 15);
  assert.equal(PASS_POINTS.combat_defeat, undefined);
  assert.equal(PASS_DAILY_CAP, 400);
});

test('a fresh account starts at zero with the first tier next', () => {
  const { charId } = seedCharacter();
  const view = passFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.season.id, 's1');
  assert.equal(view.season.name, 'Season of the Ember Archive');
  assert.equal(view.points, 0);
  assert.deepEqual(view.cap, { limit: 400, usedToday: 0 });
  assert.equal(view.tier, 0);
  assert.deepEqual(view.next, { tier: 1, points: 100, remaining: 100 });
  assert.equal(
    view.tiers.every((tier) => !tier.reached && !tier.claimed),
    true,
  );
});

test('the panel sees every part of each bundle before it is claimed', () => {
  const { charId } = seedCharacter();
  const view = passFor(loadCharacterOrThrow(charId), NOW);
  const third = view.tiers.find((tier) => tier.tier === 3)!;
  assert.equal(third.item?.id, 'ember-archive-blade');
  assert.equal(third.item?.power, 30);
  assert.equal(third.item?.defense, 0);
  assert.equal(third.item?.minLevel, 10);
  assert.equal(third.item?.rarity, 'unique');
  assert.equal(third.attributePoints, 0);

  const fifth = view.tiers.find((tier) => tier.tier === 5)!;
  assert.equal(fifth.item?.id, 'solar-eclipse-signet');
  assert.equal(fifth.attributePoints, 2);
  assert.equal(fifth.item?.setBonus, '+4% crit');

  const sixth = view.tiers.find((tier) => tier.tier === 6)!;
  assert.equal(sixth.item?.id, 'archivists-oath');
  assert.equal(sixth.attributePoints, 2);
  assert.equal(sixth.title, 'Ember Sovereign');
  assert.equal(sixth.reward.id, 'solar-eclipse-aura');
});

test('telemetry rows add weighted points once, only inside the season window', () => {
  const { userId, charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  const { start } = passSeasonWindow('s1');

  event(userId, 'combat_victory', NOW, charId); // 15
  event(userId, 'combat_victory', NOW, charId); // 15
  event(userId, 'quest_claimed', NOW, charId); // 30
  event(userId, 'level_up', NOW, charId); // 60
  event(userId, 'world_entered', NOW, charId); // 10
  event(userId, 'combat_defeat', NOW, charId); // 0
  event(userId, 'combat_victory', start - 1, charId); // before the season, ignored

  const view = passFor(char, NOW);
  assert.equal(view.points, 130);
  assert.equal(view.tier, 1);
  assert.equal(view.tiers[0]!.reached, true);
  assert.deepEqual(view.next, { tier: 2, points: 250, remaining: 120 });

  const again = passFor(char, NOW);
  assert.equal(again.points, 130, 'a second read counts nothing twice');
});

test('the daily cap stops points at 400 in one UTC day', () => {
  const { userId, charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  for (let i = 0; i < 30; i++) event(userId, 'combat_victory', NOW, charId); // 450 raw points
  const first = passFor(char, NOW);
  assert.equal(first.points, 400, 'the cap counts 400 of 450');
  assert.equal(first.cap.usedToday, 400);
  assert.equal(first.tier, 2, '400 points reaches tier 2');

  event(userId, 'combat_victory', NOW + 3_600_000, charId);
  assert.equal(passFor(char, NOW + 3_600_000).points, 400, 'no more points today');

  event(userId, 'combat_victory', NOW + DAY, charId);
  const next = passFor(char, NOW + DAY);
  assert.equal(next.points, 415, 'the next UTC day opens a fresh cap');
  assert.equal(next.cap.usedToday, 15);
});

test('points stay in the ledger after telemetry retention deletes the rows', () => {
  const { userId, charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  event(userId, 'level_up', NOW, charId);
  assert.equal(passFor(char, NOW).points, 60);

  run('DELETE FROM telemetry_event WHERE user_ref = ?', userId);
  assert.equal(passFor(char, NOW).points, 60);
});

test('a locked tier cannot be claimed', () => {
  const { charId } = seedCharacter();
  assert.equal(
    codeOf(() => claimPassTier(charId, 1, NOW)),
    'tier_locked',
  );
  assert.equal(
    codeOf(() => claimPassTier(charId, 99, NOW)),
    'no_tier',
  );
});

test('tier one pays its cosmetic for free and refuses a second claim', () => {
  const { userId, charId } = seedCharacter(5_000);
  const gold = loadCharacterOrThrow(charId).gold;
  // 100 points: three claimed quests (90) and one new world (10).
  event(userId, 'quest_claimed', NOW, charId);
  event(userId, 'quest_claimed', NOW, charId);
  event(userId, 'quest_claimed', NOW, charId);
  event(userId, 'world_entered', NOW, charId);
  assert.equal(passFor(loadCharacterOrThrow(charId), NOW).points, 100);

  const result = claimPassTier(charId, 1, NOW);
  const reward = COSMETIC_BY_ID.get('ember-initiate')!;
  assert.equal(result.message, `Claimed ${reward.name} and +10 Aether Shards.`);
  const owned = one<{ price_paid: number }>(
    'SELECT price_paid FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
    userId,
    reward.id,
  );
  assert.equal(owned?.price_paid, 0);
  assert.equal(loadCharacterOrThrow(charId).gold, gold, 'no gold moves');

  const claimed = result.view.tiers.find((tier) => tier.tier === 1)!;
  assert.equal(claimed.claimed, true);
  assert.equal(
    codeOf(() => claimPassTier(charId, 1, NOW)),
    'already_claimed',
  );

  const audited = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'pass.claim'",
    charId,
  );
  assert.ok(audited);
  assert.equal(JSON.parse(audited!.detail_json).cosmeticId, reward.id);
});

test('tier two pays a cosmetic and one attribute point, once', () => {
  const { userId, charId } = seedCharacter();
  grantPoints(userId, 250);

  const start = loadCharacterOrThrow(charId);
  const before = start.attributePoints;
  const skillBefore = start.skillPoints;
  const result = claimPassTier(charId, 2, NOW);
  const cosmetic = COSMETIC_BY_ID.get('archive-sparks')!;
  assert.equal(result.message, `Claimed ${cosmetic.name}, +1 attribute point and +10 Aether Shards.`);

  const after = loadCharacterOrThrow(charId);
  assert.equal(after.attributePoints, before + 1, 'the point lands in the spendable pool');
  assert.equal(after.skillPoints, skillBefore, 'a pass tier does not pay skill points');

  assert.equal(
    codeOf(() => claimPassTier(charId, 2, NOW)),
    'already_claimed',
    'a second claim pays nothing',
  );
  assert.equal(loadCharacterOrThrow(charId).attributePoints, before + 1);
});

test('the unique item is granted at the template numbers, with no affixes', () => {
  const { userId, charId } = seedCharacter();
  grantPoints(userId, 500);

  const result = claimPassTier(charId, 3, NOW);
  const cosmetic = COSMETIC_BY_ID.get('cinder-fox')!;
  const template = ITEM_BY_ID.get('ember-archive-blade')!;
  assert.equal(result.message, `Claimed ${cosmetic.name}, ${template.name} and +10 Aether Shards.`);

  const row = one<{ item_json: string }>(
    'SELECT item_json FROM inventory WHERE char_id = ? AND template_id = ?',
    charId,
    template.id,
  );
  assert.ok(row, 'the item is in the bag');
  const instance = JSON.parse(row!.item_json) as {
    power: number;
    defense: number;
    rarity: string;
    affixes: unknown[];
    element?: string;
  };
  assert.equal(instance.power, template.power, 'no rarity multiplier');
  assert.equal(instance.defense, template.defense);
  assert.equal(instance.rarity, 'unique');
  assert.deepEqual(instance.affixes, [], 'predetermined stats, no rolled affixes');
  assert.equal(instance.element, 'fire');

  const again = claimPassTier(charId, 1, NOW);
  assert.ok(again.view, 'other tiers are unaffected');
});

test('the season item cannot be sold, salvaged or listed', () => {
  const { userId, charId } = seedCharacter();
  grantPoints(userId, 500);
  claimPassTier(charId, 3, NOW);
  const row = one<{ id: string }>(
    'SELECT id FROM inventory WHERE char_id = ? AND template_id = ?',
    charId,
    'ember-archive-blade',
  )!;

  assert.equal(
    codeOf(() => sell(charId, row.id)),
    'not_sellable',
  );
  assert.equal(
    codeOf(() => salvage(charId, row.id)),
    'not_sellable',
  );
  assert.equal(
    codeOf(() => listOnMarket(charId, row.id, 500)),
    'not_sellable',
  );
  assert.equal(loadCharacterOrThrow(charId).gold, 0, 'no gold came from any of them');
  assert.equal(inventoryIds(charId).includes(row.id), true, 'the item is still there');
});

test('tier five pays the crit ring and fires the Seasoned achievement', () => {
  const { userId, charId } = seedCharacter();
  grantPoints(userId, 1500);

  const result = claimPassTier(charId, 5, NOW);
  const signet = ITEM_BY_ID.get('solar-eclipse-signet')!;
  const cosmetic = COSMETIC_BY_ID.get('archivist-regalia')!;
  assert.equal(result.message, `Claimed ${cosmetic.name}, ${signet.name}, +2 attribute points and +10 Aether Shards.`);
  assert.equal(loadCharacterOrThrow(charId).attributePoints, 2);

  const seasoned = one<{ achievement_id: string }>(
    'SELECT achievement_id FROM character_achievements WHERE character_id = ? AND achievement_id = ?',
    charId,
    'seasoned',
  );
  assert.ok(seasoned, 'Seasoned unlocks at tier five, on the claim');
});

test('tier six pays the relic and the season title', () => {
  const { userId, charId } = seedCharacter();
  grantPoints(userId, 2200);

  const result = claimPassTier(charId, 6, NOW);
  const relic = ITEM_BY_ID.get('archivists-oath')!;
  const cosmetic = COSMETIC_BY_ID.get('solar-eclipse-aura')!;
  assert.equal(
    result.message,
    `Claimed ${cosmetic.name}, ${relic.name}, +2 attribute points, the title Ember Sovereign and +10 Aether Shards.`,
  );

  const char = loadCharacterOrThrow(charId);
  assert.equal(char.titles.includes('Ember Sovereign'), true);
  assert.equal(char.attributePoints, 2);
  assert.equal(inventoryIds(charId).length > 0, true);
});

test('the whole season pays six attribute points, four items and one title', () => {
  const { userId, charId } = seedCharacter();
  grantPoints(userId, 2200);
  for (const tier of PASS_TIERS) claimPassTier(charId, tier.tier, NOW);

  const char = loadCharacterOrThrow(charId);
  assert.equal(char.attributePoints, 6);
  assert.equal(char.titles.filter((title) => title === 'Ember Sovereign').length, 1);
  const items = all<{ template_id: string }>('SELECT template_id FROM inventory WHERE char_id = ?', charId).filter(
    (row) => PASS_ONLY_ITEM_IDS.has(row.template_id),
  );
  assert.equal(items.length, 4, 'each season item is granted once');
  const claims = all<{ tier: number }>(
    'SELECT tier FROM season_claim WHERE user_id = ? AND season_id = ?',
    userId,
    's1',
  );
  assert.equal(claims.length, 6);
});

test('season rollover starts points and claims at zero and does not carry an unclaimed tier', () => {
  const { userId, charId } = seedCharacter();
  const epoch = PASS_SEASON.epoch;
  const seasonOne = epoch + 2 * DAY + 12 * 3_600_000;
  const seasonTwo = epoch + 28 * DAY + 12 * 3_600_000;
  assert.equal(passSeasonId(seasonOne), 's1');
  assert.equal(passSeasonId(seasonTwo), 's2');
  grantPoints(userId, 1500, 's1');
  claimPassTier(charId, 1, seasonOne);

  const rolled = passFor(loadCharacterOrThrow(charId), seasonTwo);
  assert.equal(rolled.season.id, 's2');
  assert.equal(rolled.points, 0, 'season one points do not carry into season two');
  assert.equal(rolled.tiers[0]!.claimed, false, 'a season one claim is history, not a season two claim');
  assert.equal(rolled.tiers[0]!.reached, false, 'the tier must be earned again in season two');
  assert.equal(
    codeOf(() => claimPassTier(charId, 1, seasonTwo)),
    'tier_locked',
    'an unclaimed or past-season tier pays nothing in the new season until earned again',
  );
});

test('progress and claims are account-wide', () => {
  const first = seedCharacter();
  const second = seedCharacter(0, first.userId);
  event(first.userId, 'level_up', NOW, first.charId);
  event(first.userId, 'level_up', NOW, first.charId);
  event(first.userId, 'quest_claimed', NOW, first.charId); // 150 points

  assert.equal(passFor(loadCharacterOrThrow(first.charId), NOW).points, 150);
  const other = passFor(loadCharacterOrThrow(second.charId), NOW);
  assert.equal(other.points, 150, 'the second character sees the account total');
  assert.equal(other.tiers[0]!.reached, true);

  claimPassTier(first.charId, 1, NOW);
  const after = passFor(loadCharacterOrThrow(second.charId), NOW);
  assert.equal(after.tiers[0]!.claimed, true, 'the claim is visible on the account');
  assert.equal(
    codeOf(() => claimPassTier(second.charId, 1, NOW)),
    'already_claimed',
  );
});

test('an old season claim does not grant anything in season one', () => {
  const { userId, charId } = seedCharacter();
  // The shape the migration leaves behind: history under a legacy key, a fresh
  // s1 ledger row at zero points.
  run(
    `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
     VALUES (?, 'o13', 900, 0, 0, 0, ?)`,
    userId,
    NOW,
  );
  run(
    `INSERT INTO season_claim (user_id, season_id, tier, cosmetic_id, claimed_at)
     VALUES (?, 'o13', 1, 'ember-initiate', ?)`,
    userId,
    NOW,
  );
  grantPoints(userId, 0, 's1');

  const view = passFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.points, 0, 'the archived season is not counted again');
  assert.equal(view.tiers[0]!.claimed, false, 'a legacy claim is history, not a free tier');
  assert.equal(
    codeOf(() => claimPassTier(charId, 1, NOW)),
    'tier_locked',
    'nothing is granted without earning it in this season',
  );
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM season_claim WHERE user_id = ?', userId)!.n, 1);
});
