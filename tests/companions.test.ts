/**
 * Someone walks with you.
 *
 * These tests drive the real companion services against the throwaway database.
 * They prove every unlock comes from a server fact, a claim is idempotent, the
 * kill cap records overflow without counting it, a favourite pays +5 unless a
 * trader sells it, a refused feed consumes nothing, the tier boundaries are the
 * printed ones, a rename follows the character-name rules, and the six
 * specialty bonuses scale by tier, apply only while active, swap without
 * residue, and never push an experience event past its cap.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { one, run } from '../server/db.ts';
import { uid, type ItemInstance } from '../server/core.ts';
import { validateContent } from '../server/content/index.ts';
import {
  BOND_BONUS_MAX_PCT,
  BOND_BONUS_PER_TIER,
  BOND_FEED_FAVOURITE,
  BOND_FEED_ORDINARY,
  BOND_KILL_DAILY_CAP,
  BOND_MAX_TIER,
  BOND_THRESHOLDS,
  COMPANIONS,
  COMPANION_BY_ID,
  bondTier,
  bondTitlesReached,
  companionBonusPct,
  companionContentErrors,
  feedValue,
} from '../server/content/companions.ts';
import {
  activateCompanion,
  claimCompanion,
  companionRoster,
  feedCompanion,
  recordCompanionKill,
  renameCompanion,
  validateCompanionName,
} from '../server/game/companions.ts';
import { addItem, derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import { activeCompanionBonus } from '../server/game/companionbonus.ts';
import { EVENT_MULTIPLIER_CAP } from '../server/game/events.ts';
import { eventXpFactor, grantXp } from '../server/game/progression.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

interface SeedOptions {
  level?: number;
  prestige?: number;
  profession?: Record<string, number>;
  quests?: string[];
  guildStage?: number;
}

function seed(options: SeedOptions = {}): string {
  seq += 1;
  const user = `u-companion-${RUN}-${seq}`;
  const id = `c-companion-${RUN}-${seq}`;
  const name = `Walker ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  const attrs = { str: 12, dex: 10, agi: 8, vit: 15, int: 12, wis: 9, per: 7, cha: 6, wil: 5, end: 11 };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', ?,
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    JSON.stringify(attrs),
    NOW,
    NOW,
  );
  run(
    `UPDATE characters SET level = ?, prestige = ?, profession_json = ? WHERE id = ?`,
    options.level ?? 5,
    options.prestige ?? 0,
    JSON.stringify(options.profession ?? { gathering: 0, smithing: 0, alchemy: 0 }),
    id,
  );
  for (const questId of options.quests ?? []) {
    run(
      `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey)
       VALUES (?, ?, ?, 'claimed', '{}', ?, ?, 0, 0)`,
      `${id}:${questId}`,
      id,
      questId,
      NOW,
      NOW,
    );
  }
  if (options.guildStage !== undefined) {
    const guildId = `g-companion-${RUN}-${seq}`;
    run(
      `INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
       VALUES (?, ?, ?, 'WALK', 'walk', '', ?, 0, 0, 20, ?, ?)`,
      guildId,
      `Walkers ${RUN} ${seq}`,
      `walkers ${RUN} ${seq}`,
      id,
      NOW,
      NOW,
    );
    run(
      "INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, 'officer', 0, 0, ?)",
      guildId,
      id,
      NOW,
    );
    run(
      `INSERT INTO guild_expeditions (id, guild_id, expedition_key, period_start, target, progress, stage, status, settled_at, created_at)
       VALUES (?, ?, 'ember-road', ?, 100, 50, ?, 'active', NULL, ?)`,
      `e-companion-${RUN}-${seq}`,
      guildId,
      NOW,
      options.guildStage,
      NOW,
    );
  }
  return id;
}

function food(templateId: string, name: string, kind: 'consumable' | 'material' = 'consumable'): ItemInstance {
  return {
    id: uid(),
    templateId,
    name,
    slot: 'none',
    kind,
    rarity: 'common',
    tier: 1,
    power: 0,
    defense: 0,
    upgrade: 0,
    affixes: [],
    minLevel: 1,
    icon: 'flask',
    desc: 'Test food.',
  };
}

function errorOf(fn: () => unknown): { code?: string; message: string; status?: number } {
  try {
    fn();
  } catch (error) {
    return error as { code?: string; message: string; status?: number };
  }
  assert.fail('expected a refusal');
}

test('the companion content is valid and covers every unlock kind', () => {
  assert.deepEqual(validateContent(), []);
  assert.deepEqual(companionContentErrors(), []);
  assert.equal(COMPANIONS.length, 6);
  const kinds = new Set(COMPANIONS.map((entry) => entry.unlock.kind));
  assert.deepEqual([...kinds].sort(), ['expedition', 'level', 'prestige', 'profession', 'quest']);
  for (const entry of COMPANIONS) {
    assert.ok(entry.art === null || entry.art.startsWith('/art/companions/'), `${entry.id} art is a sigil or a shipped companion file`);
    assert.ok(entry.lore.length >= 2 && entry.lore.length <= 3);
    assert.equal(entry.codex.length, BOND_THRESHOLDS.length);
    for (const foodId of entry.favouriteFoods) {
      assert.ok(feedValue(entry, foodId) >= BOND_FEED_ORDINARY);
    }
  }
});

test('every unlock is earned from a server fact, and a locked card prints its condition', () => {
  const low = seed({ level: 4 });
  const locked = errorOf(() => claimCompanion(low, 'tallow'));
  assert.equal(locked.status, 403);
  assert.match(locked.message, /Reach level 5/);
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM character_companions WHERE char_id = ?', low)!.n, 0);

  const level = seed({ level: 5 });
  assert.equal(claimCompanion(level, 'tallow').already, false);

  const quest = seed({ quests: ['rootmother-rite'] });
  assert.equal(claimCompanion(quest, 'bracken').already, false);

  const trade = seed({ profession: { gathering: 0, smithing: 70, alchemy: 0 } });
  assert.equal(claimCompanion(trade, 'cinder').already, false);

  const guild = seed({ level: 15, guildStage: 1 });
  assert.equal(claimCompanion(guild, 'anvil').already, false);

  const journey = seed({ level: 1, prestige: 1 });
  assert.equal(claimCompanion(journey, 'echo').already, false);

  const noGuild = seed({ level: 20 });
  const guildLocked = errorOf(() => claimCompanion(noGuild, 'anvil'));
  assert.equal(guildLocked.status, 403);
  assert.match(guildLocked.message, /expedition stage 1/);
});

test('a claim is idempotent and the first companion becomes active', () => {
  const id = seed({ level: 5 });
  const first = claimCompanion(id, 'tallow');
  assert.equal(first.already, false);
  assert.equal(first.roster.activeId, 'tallow');
  const second = claimCompanion(id, 'tallow');
  assert.equal(second.already, true);
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM character_companions WHERE char_id = ?', id)!.n, 1);
  assert.equal(second.roster.companions.find((entry) => entry.id === 'tallow')!.claimed, true);
});

test('the kill cap counts thirty and records the rest as overflow', () => {
  const id = seed({ level: 5 });
  claimCompanion(id, 'tallow');
  const char = loadCharacterOrThrow(id);
  for (let index = 0; index < BOND_KILL_DAILY_CAP + 5; index += 1) recordCompanionKill(char, NOW);
  const row = one<{ bond_points: number; overflow_points: number; kills_today: number }>(
    'SELECT bond_points, overflow_points, kills_today FROM character_companions WHERE char_id = ? AND companion_id = ?',
    id,
    'tallow',
  )!;
  assert.equal(row.bond_points, BOND_KILL_DAILY_CAP);
  assert.equal(row.kills_today, BOND_KILL_DAILY_CAP);
  assert.equal(row.overflow_points, 5);
  recordCompanionKill(char, NOW);
  const after = one<{ bond_points: number; overflow_points: number }>(
    'SELECT bond_points, overflow_points FROM character_companions WHERE char_id = ? AND companion_id = ?',
    id,
    'tallow',
  )!;
  assert.equal(after.bond_points, BOND_KILL_DAILY_CAP, 'overflow never raises the bond');
  assert.equal(after.overflow_points, 6);
});

test('a favourite pays +5, a vendor favourite pays +1, and three meals a day is the cap', () => {
  const id = seed({ level: 5 });
  claimCompanion(id, 'tallow');
  for (let index = 0; index < 4; index += 1) addItem(id, food('ember-glass', 'Ember Glass', 'material'));
  for (let index = 0; index < 3; index += 1) {
    const item = one<{ id: string }>(
      "SELECT id FROM inventory WHERE char_id = ? AND template_id = 'ember-glass' LIMIT 1",
      id,
    )!;
    const result = feedCompanion(id, 'tallow', item.id);
    assert.equal(result.fed.value, BOND_FEED_FAVOURITE);
  }
  const bond = one<{ bond_points: number; feeds_today: number }>(
    'SELECT bond_points, feeds_today FROM character_companions WHERE char_id = ? AND companion_id = ?',
    id,
    'tallow',
  )!;
  assert.equal(bond.bond_points, 15);
  assert.equal(bond.feeds_today, 3);
  const left = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM inventory WHERE char_id = ? AND template_id = 'ember-glass'",
    id,
  )!.n;
  assert.equal(left, 1, 'three of four were eaten');
  const refused = errorOf(() =>
    feedCompanion(
      id,
      'tallow',
      one<{ id: string }>("SELECT id FROM inventory WHERE char_id = ? AND template_id = 'ember-glass'", id)!.id,
    ),
  );
  assert.equal(refused.status, 429);
  assert.equal(
    one<{ n: number }>("SELECT COUNT(*) AS n FROM inventory WHERE char_id = ? AND template_id = 'ember-glass'", id)!.n,
    1,
    'a refused feed consumes nothing',
  );

  // A favourite a trader sells is an ordinary meal: no gold-to-bond loop.
  const vendor = seed({ level: 5, quests: ['rootmother-rite'] });
  claimCompanion(vendor, 'bracken');
  addItem(vendor, food('beast-hide', 'Beast Hide', 'material'));
  const hide = one<{ id: string }>(
    "SELECT id FROM inventory WHERE char_id = ? AND template_id = 'beast-hide'",
    vendor,
  )!;
  assert.equal(feedCompanion(vendor, 'bracken', hide.id).fed.value, BOND_FEED_ORDINARY);

  // An ordinary edible is +1 as well.
  const ordinary = seed({ level: 5 });
  claimCompanion(ordinary, 'tallow');
  addItem(ordinary, food('minor-potion', 'Minor Healing Draught'));
  const potion = one<{ id: string }>(
    "SELECT id FROM inventory WHERE char_id = ? AND template_id = 'minor-potion'",
    ordinary,
  )!;
  assert.equal(feedCompanion(ordinary, 'tallow', potion.id).fed.value, BOND_FEED_ORDINARY);
});

test('a refused feed writes nothing: wrong item, no item, and no companion', () => {
  const id = seed({ level: 5 });
  claimCompanion(id, 'tallow');
  addItem(id, food('iron-ore', 'Iron Ore', 'material'));
  const ore = one<{ id: string }>("SELECT id FROM inventory WHERE char_id = ? AND template_id = 'iron-ore'", id)!;
  const notFood = errorOf(() => feedCompanion(id, 'tallow', ore.id));
  assert.equal(notFood.status, 400);
  assert.equal(notFood.code, 'not_food');
  assert.equal(
    one<{ n: number }>("SELECT COUNT(*) AS n FROM inventory WHERE char_id = ? AND template_id = 'iron-ore'", id)!.n,
    1,
  );
  assert.equal(
    one<{ bond_points: number }>(
      'SELECT bond_points FROM character_companions WHERE char_id = ? AND companion_id = ?',
      id,
      'tallow',
    )!.bond_points,
    0,
  );
  const missing = errorOf(() => feedCompanion(id, 'tallow', 'not-an-item'));
  assert.equal(missing.status, 404);
  const unclaimed = errorOf(() => feedCompanion(id, 'bracken', ore.id));
  assert.equal(unclaimed.status, 409);
});

test('the top bond tier refuses meals before eating and lets kills add nothing', () => {
  const id = seed({ level: 5 });
  claimCompanion(id, 'tallow');
  addItem(id, food('ember-glass', 'Ember Glass', 'material'));
  const foodId = one<{ id: string }>(
    "SELECT id FROM inventory WHERE char_id = ? AND template_id = 'ember-glass'",
    id,
  )!.id;
  run(
    "UPDATE character_companions SET bond_points = ?, feeds_today = 0, last_fed_day = NULL, kills_today = 0, last_kill_day = NULL, overflow_points = 0 WHERE char_id = ? AND companion_id = 'tallow'",
    BOND_THRESHOLDS[BOND_MAX_TIER]!,
    id,
  );
  const card = companionRoster(id).companions.find((entry) => entry.id === 'tallow')!;
  assert.equal(card.nextThreshold, null, 'the card shows the top tier');
  assert.equal(card.feedables.length, 0, 'no food is offered at the top tier');

  const refused = errorOf(() => feedCompanion(id, 'tallow', foodId));
  assert.equal(refused.status, 409);
  assert.equal(refused.code, 'companion_bond_max');
  assert.match(refused.message, /nothing was eaten/i);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE id = ?', foodId)!.n,
    1,
    'the refused feed leaves the meal untouched',
  );
  const row = one<{ bond_points: number; overflow_points: number; kills_today: number }>(
    'SELECT bond_points, overflow_points, kills_today FROM character_companions WHERE char_id = ? AND companion_id = ?',
    id,
    'tallow',
  )!;
  const char = loadCharacterOrThrow(id);
  recordCompanionKill(char, NOW);
  recordCompanionKill(char, NOW);
  const after = one<{ bond_points: number; overflow_points: number; kills_today: number }>(
    'SELECT bond_points, overflow_points, kills_today FROM character_companions WHERE char_id = ? AND companion_id = ?',
    id,
    'tallow',
  )!;
  assert.deepEqual(after, row, 'kills at the top tier add no bond, count and no overflow');
  assert.equal(after.kills_today, 0);

  const panel = readFileSync('web/src/panels/Character.tsx', 'utf8');
  assert.match(panel, /Top bond tier reached\. Meals and kills add no more bond\./);
});

test('tier boundaries are the printed thresholds and titles arrive at 2, 4 and 5', () => {
  assert.deepEqual([...BOND_THRESHOLDS], [0, 50, 150, 350, 700, 1200]);
  assert.equal(bondTier(0), 0);
  assert.equal(bondTier(49), 0);
  assert.equal(bondTier(50), 1);
  assert.equal(bondTier(149), 1);
  assert.equal(bondTier(150), 2);
  assert.equal(bondTier(349), 2);
  assert.equal(bondTier(350), 3);
  assert.equal(bondTier(699), 3);
  assert.equal(bondTier(700), 4);
  assert.equal(bondTier(1199), 4);
  assert.equal(bondTier(1200), 5);
  const def = COMPANION_BY_ID.get('tallow')!;
  assert.deepEqual(bondTitlesReached(def, 1), []);
  assert.deepEqual(bondTitlesReached(def, 2), [def.bondTitles[2]]);
  assert.deepEqual(bondTitlesReached(def, 4), [def.bondTitles[2], def.bondTitles[4]]);
  assert.deepEqual(bondTitlesReached(def, 5), [def.bondTitles[2], def.bondTitles[4], def.bondTitles[5]]);
});

test('crossing a tier grants its title once, and tier 3 unlocks the pose', () => {
  const id = seed({ level: 5 });
  claimCompanion(id, 'tallow');
  for (let index = 0; index < 4; index += 1) addItem(id, food('ember-glass', 'Ember Glass', 'material'));
  const def = COMPANION_BY_ID.get('tallow')!;
  const steps: { from: number; to: number; title?: string; pose?: boolean }[] = [
    { from: 145, to: 150, title: def.bondTitles[2] },
    { from: 345, to: 350, pose: true },
    { from: 695, to: 700, title: def.bondTitles[4] },
    { from: 1195, to: 1200, title: def.bondTitles[5] },
  ];
  for (const step of steps) {
    run(
      "UPDATE character_companions SET bond_points = ?, feeds_today = 0, last_fed_day = NULL WHERE char_id = ? AND companion_id = 'tallow'",
      step.from,
      id,
    );
    const item = one<{ id: string }>(
      "SELECT id FROM inventory WHERE char_id = ? AND template_id = 'ember-glass' LIMIT 1",
      id,
    )!;
    const result = feedCompanion(id, 'tallow', item.id);
    assert.equal(result.fed.value, BOND_FEED_FAVOURITE);
    const entry = result.roster.companions.find((companion) => companion.id === 'tallow')!;
    assert.equal(entry.bondPoints, step.to);
    if (step.title) assert.ok(loadCharacterOrThrow(id).titles.includes(step.title), `${step.title} is granted`);
    if (step.pose) assert.equal(entry.pose.unlocked, true);
  }
  const titles = loadCharacterOrThrow(id).titles;
  for (const title of [def.bondTitles[2], def.bondTitles[4], def.bondTitles[5]]) {
    assert.equal(titles.filter((entry) => entry === title).length, 1, `${title} is granted once`);
  }
});

test('a rename follows the character-name rules and is free and unlimited', () => {
  const id = seed({ level: 5 });
  claimCompanion(id, 'tallow');
  assert.equal(renameCompanion(id, 'tallow', 'Biscuit').name, 'Biscuit');
  assert.equal(renameCompanion(id, 'tallow', 'Biscuit the Second').name, 'Biscuit the Second');
  assert.equal(validateCompanionName("O'Malley-Smith"), "O'Malley-Smith");
  for (const bad of ['', ' ', 'x'.repeat(25), 'bad!', 'admin', '9lives']) {
    const refused = errorOf(() => validateCompanionName(bad));
    assert.equal(refused.status, 400, `${JSON.stringify(bad)} is refused`);
  }
  const roster = companionRoster(id);
  assert.equal(roster.companions.find((entry) => entry.id === 'tallow')!.name, 'Biscuit the Second');
});

test('switching is instant, free and does not change gold', () => {
  const id = seed({ level: 5, quests: ['rootmother-rite'] });
  claimCompanion(id, 'tallow');
  claimCompanion(id, 'bracken');
  const before = loadCharacterOrThrow(id).gold;
  const roster = activateCompanion(id, 'bracken');
  assert.equal(roster.activeId, 'bracken');
  assert.equal(loadCharacterOrThrow(id).gold, before);
  assert.equal(roster.companions.find((entry) => entry.id === 'bracken')!.active, true);
});

function bond(charId: string, companionId: string, points: number): void {
  const def = COMPANION_BY_ID.get(companionId)!;
  run(
    `INSERT INTO character_companions
       (char_id, companion_id, name, bond_points, overflow_points, claimed_at, last_fed_day, feeds_today, last_kill_day, kills_today)
     VALUES (?, ?, ?, ?, 0, ?, NULL, 0, NULL, 0)
     ON CONFLICT(char_id, companion_id) DO UPDATE SET bond_points = excluded.bond_points`,
    charId,
    companionId,
    def.name,
    points,
    Date.now(),
  );
  run('UPDATE characters SET active_companion_id = ? WHERE id = ?', companionId, charId);
}

test('the six channels and the +1%-per-tier cap are exact', () => {
  assert.equal(COMPANIONS.length, 6);
  assert.deepEqual(
    COMPANIONS.map((entry) => entry.bonus.channel).sort(),
    ['attack', 'defense', 'health', 'speed', 'spellPower', 'xp'],
    'every companion owns a different channel',
  );
  assert.equal(BOND_BONUS_PER_TIER, 1);
  assert.equal(BOND_BONUS_MAX_PCT, 5);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(companionBonusPct), [0, 1, 2, 3, 4, 5]);
  assert.equal(companionBonusPct(-1), 0);
  assert.equal(companionBonusPct(9), BOND_BONUS_MAX_PCT);
  assert.deepEqual(
    BOND_THRESHOLDS.map((points) => bondTier(points)),
    [0, 1, 2, 3, 4, 5],
    'the printed thresholds land on the printed tiers',
  );
  assert.deepEqual(companionContentErrors(), []);
});

test('only the active companion applies, and switching leaves no residue', () => {
  const plain = seed({ level: 20 });
  const bonded = seed({ level: 20 });
  bond(bonded, 'tallow', 1200);

  const tallow = activeCompanionBonus(bonded)!;
  assert.equal(tallow.channel, 'xp');
  assert.equal(tallow.tier, BOND_MAX_TIER);
  assert.equal(tallow.pct, 5);
  assert.equal(tallow.nextTier, null);
  assert.equal(tallow.nextPct, 5);
  const plainStats = derivedFor(loadCharacterOrThrow(plain));
  assert.deepEqual(derivedFor(loadCharacterOrThrow(bonded)), plainStats, 'an XP companion changes no derived stat');

  bond(bonded, 'bracken', 350);
  activateCompanion(bonded, 'bracken');
  const bracken = activeCompanionBonus(bonded)!;
  assert.equal(bracken.channel, 'health');
  assert.equal(bracken.tier, 3);
  assert.equal(bracken.pct, 3);
  assert.equal(bracken.nextTier, 4);
  assert.equal(bracken.nextPct, 4);
  const withBracken = derivedFor(loadCharacterOrThrow(bonded));
  assert.equal(withBracken.maxHp, Math.round(plainStats.maxHp * 1.03));
  assert.equal(withBracken.attack, plainStats.attack);
  assert.equal(withBracken.defense, plainStats.defense);
  assert.equal(withBracken.spellPower, plainStats.spellPower);
  assert.equal(withBracken.speed, plainStats.speed);

  activateCompanion(bonded, 'tallow');
  assert.deepEqual(derivedFor(loadCharacterOrThrow(bonded)), plainStats, 'the old health bonus leaves with Bracken');
  const roster = companionRoster(bonded);
  const card = roster.companions.find((entry) => entry.id === 'tallow')!;
  assert.equal(card.bonus.currentPct, 5);
  assert.equal(card.bonus.nextTier, null);
  assert.equal(card.bonus.active, true);
});

test('tier 0 and no companion add nothing', () => {
  const plain = seed({ level: 20 });
  const zero = seed({ level: 20 });
  bond(zero, 'tallow', 0);
  assert.equal(activeCompanionBonus(zero)!.pct, 0);
  const card = companionRoster(zero).companions.find((entry) => entry.id === 'tallow')!;
  assert.equal(card.bonus.currentPct, 0);
  assert.equal(card.bonus.nextTier, 1);
  assert.equal(card.bonus.nextPct, 1);
  assert.equal(companionRoster(zero).caps.bonusMaxPct, 5);
  assert.deepEqual(derivedFor(loadCharacterOrThrow(zero)), derivedFor(loadCharacterOrThrow(plain)));

  const none = seed({ level: 20 });
  assert.equal(activeCompanionBonus(none), null);
  assert.deepEqual(derivedFor(loadCharacterOrThrow(none)), derivedFor(loadCharacterOrThrow(plain)));
});

test('each specialty moves only its own derived number at tier 5', () => {
  const cases: { id: string; stat: 'maxHp' | 'speed' | 'attack' | 'defense' | 'spellPower' | null }[] = [
    { id: 'tallow', stat: null },
    { id: 'bracken', stat: 'maxHp' },
    { id: 'gull', stat: 'speed' },
    { id: 'cinder', stat: 'attack' },
    { id: 'anvil', stat: 'defense' },
    { id: 'echo', stat: 'spellPower' },
  ];
  for (const entry of cases) {
    const plain = seed({ level: 20 });
    const bonded = seed({ level: 20 });
    bond(bonded, entry.id, 1200);
    const base = derivedFor(loadCharacterOrThrow(plain));
    const withCompanion = derivedFor(loadCharacterOrThrow(bonded));
    if (entry.stat === null) {
      assert.deepEqual(withCompanion, base, `${entry.id} changes no derived stat`);
      continue;
    }
    assert.ok(withCompanion[entry.stat] > base[entry.stat], `${entry.id} raises ${entry.stat}`);
    for (const key of ['maxHp', 'attack', 'spellPower', 'defense', 'speed'] as const) {
      if (key !== entry.stat) assert.equal(withCompanion[key], base[key], `${entry.id} leaves ${key} alone`);
    }
  }
});

test('the experience bonus applies only while Tallow is active and respects the event cap', () => {
  const noCompanion = seed({ level: 20 });
  assert.equal(
    grantXp(loadCharacterOrThrow(noCompanion), 100, { applyTalent: false, eventBoost: false }).xpGained,
    100,
  );

  const tallow = seed({ level: 20 });
  bond(tallow, 'tallow', 1200);
  assert.equal(
    grantXp(loadCharacterOrThrow(tallow), 100, { applyTalent: false, eventBoost: false }).xpGained,
    105,
  );

  const bracken = seed({ level: 20 });
  bond(bracken, 'bracken', 1200);
  assert.equal(
    grantXp(loadCharacterOrThrow(bracken), 100, { applyTalent: false, eventBoost: false }).xpGained,
    100,
    'a health companion does not add experience',
  );

  assert.equal(eventXpFactor(1, 5), 1.05);
  assert.equal(eventXpFactor(2.9, 5), EVENT_MULTIPLIER_CAP);
  assert.equal(eventXpFactor(EVENT_MULTIPLIER_CAP, 5), EVENT_MULTIPLIER_CAP);
  assert.equal(eventXpFactor(0, 5), 0);
});
