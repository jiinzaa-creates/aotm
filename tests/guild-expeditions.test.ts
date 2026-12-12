/**
 * Guild shared expeditions: the weekly bar every member feeds by playing.
 *
 * These tests drive the module directly against the throwaway database from
 * `scripts/test.mjs`, plus one structural check of the route table. They cover
 * the promises the feature makes: one row per guild per week, a target that is
 * fixed when it is set, points the server resolves and a client can never send,
 * the daily cap with its overflow, stages that bank 40/75/100 percent, a
 * settlement that pays once, a floor for anyone at ten points, a rounding
 * remainder that stays with the guild, items that go to a bag or the vault and
 * never to nobody, and a leaver who keeps the share already earned.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { validateContent } from '../server/content/index.ts';
import {
  EXPEDITIONS,
  EXPEDITION_BY_KEY,
  EXPEDITION_DAILY_CAP,
  EXPEDITION_STAGE_THRESHOLDS,
  expeditionBankedGold,
  expeditionDefForPeriod,
  expeditionPointsFor,
  expeditionTargetFor,
  expeditionPeriodStart,
} from '../server/content/expeditions.ts';
import { routes } from '../server/routes.ts';
import { generateItem } from '../server/game/loot.ts';
import { INVENTORY_CAPACITY } from '../server/game/playermanagement.ts';
import {
  ensureExpedition,
  expeditionView,
  recordExpeditionContribution,
  settleExpedition,
  settleForDisband,
} from '../server/game/expeditions.ts';

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const WEEK = 7 * 24 * 60 * 60 * 1000;
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

/* ------------------------------------------------------------------ seed -- */

function seedCharacter(): string {
  seq += 1;
  const user = `u-exp-${RUN}-${seq}`;
  const charId = `c-exp-${RUN}-${seq}`;
  const name = `Expedition ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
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
  return charId;
}

function seedGuild(members: string[]): string {
  // The roster cap is checked by a trigger, so the seeded guild must allow the
  // size its test asks for.
  const limit = Math.max(20, members.length);
  seq += 1;
  const guildId = `g-exp-${RUN}-${seq}`;
  run(
    `INSERT INTO guilds
       (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, ?, ?, ?)`,
    guildId,
    `Expedition guild ${guildId.slice(-6)}`,
    `expedition guild ${guildId.slice(-6)}`.toLowerCase(),
    `E${seq}${RUN.slice(0, 2)}`,
    `e${seq}${RUN.slice(0, 2)}`.toLowerCase(),
    members[0]!,
    limit,
    NOW,
    NOW,
  );
  for (const member of members) {
    run(
      "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)",
      guildId,
      member,
      NOW,
    );
  }
  return guildId;
}

function guildOf(n: number): { guildId: string; members: string[] } {
  const members = Array.from({ length: n }, () => seedCharacter());
  return { guildId: seedGuild(members), members };
}

function goldOf(charId: string): number {
  return one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', charId)!.gold;
}

function expeditionRow(id: string) {
  return one<{
    id: string;
    target: number;
    progress: number;
    stage: number;
    status: string;
    period_start: number;
    expedition_key: string;
  }>('SELECT * FROM guild_expeditions WHERE id = ?', id)!;
}

/** An old week that never settled, with the contributions and stage a test needs. */
function backdate(
  guildId: string,
  options: { points: number[]; stage: number; key?: string; weeksAgo?: number },
): string {
  const key = options.key ?? EXPEDITIONS[0]!.key;
  const def = EXPEDITION_BY_KEY.get(key)!;
  const id = `ge-old-${RUN}-${seq}-${Math.random().toString(36).slice(2, 6)}`;
  const periodStart = expeditionPeriodStart(Date.now()) - WEEK * (options.weeksAgo ?? 1);
  const target = def.baseTarget;
  run(
    `INSERT INTO guild_expeditions
       (id, guild_id, expedition_key, period_start, target, progress, stage, status, settled_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?)`,
    id,
    guildId,
    key,
    periodStart,
    target,
    target,
    options.stage,
    NOW,
  );
  const roster = all<{ char_id: string }>('SELECT char_id FROM guild_members WHERE guild_id = ?', guildId);
  options.points.forEach((points, index) => {
    const member = roster[index % roster.length]!;
    run(
      `INSERT INTO guild_expedition_contributions (expedition_id, char_id, points, overflow_points, first_at, last_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
      id,
      member.char_id,
      points,
      NOW,
      NOW,
    );
  });
  return id;
}

/* --------------------------------------------------------------- content -- */

test('expedition content validates and rotates on the raid week', () => {
  assert.deepEqual(validateContent(), [], 'content validates');
  const tickets = new Set<string>();
  for (const def of EXPEDITIONS) {
    tickets.add(def.key);
    assert.ok(EXPEDITIONS.filter((other) => other.key === def.key).length === 1, 'unique key');
    assert.ok(def.loot.length >= 2, `${def.key} names loot`);
    assert.ok(def.guildXp <= 400, `${def.key} stays within the weekly guild experience cap`);
    assert.ok(def.itemCount >= 3 && def.itemCount <= 6, `${def.key} pays 3 to 6 items`);
    assert.deepEqual(def.stages, [0.4, 0.75, 1], `${def.key} uses the stage shares`);
  }
  assert.equal(tickets.size, EXPEDITIONS.length);
  // The same week picks the same expedition for every guild, and the next week
  // picks the next definition in the list.
  const monday = expeditionPeriodStart(Date.UTC(2026, 5, 15));
  const sunday = expeditionPeriodStart(Date.UTC(2026, 5, 21, 23, 59));
  assert.equal(monday, sunday, 'the whole week is one period');
  const next = expeditionPeriodStart(monday + WEEK);
  const current = EXPEDITIONS.findIndex((def) => def.key === expeditionDefForPeriod(monday).key);
  const following = EXPEDITIONS.findIndex((def) => def.key === expeditionDefForPeriod(next).key);
  assert.equal(following, (current + 1) % EXPEDITIONS.length, 'the theme rotates week by week');
});

test('the target scales with the roster at period start and stops at twelve', () => {
  const def = EXPEDITIONS[0]!;
  assert.equal(expeditionTargetFor(def, 1), 400);
  assert.equal(expeditionTargetFor(def, 4), 1600);
  assert.equal(expeditionTargetFor(def, 12), 4800);
  assert.equal(expeditionTargetFor(def, 30), 4800, 'thirty members get the same bar as twelve');
  assert.equal(expeditionTargetFor(def, 0), 400, 'an empty roster still gets a solo bar');
  assert.equal(expeditionTargetFor(def, 6), 2400);

  const solo = guildOf(1);
  assert.equal(ensureExpedition(solo.guildId).target, 400);
  const four = guildOf(4);
  assert.equal(ensureExpedition(four.guildId).target, 1600);
  const twelve = guildOf(12);
  assert.equal(ensureExpedition(twelve.guildId).target, 4800);
  const thirty = guildOf(30);
  assert.equal(ensureExpedition(thirty.guildId).target, 4800);
});

/* -------------------------------------------------------------- lifecycle -- */

test('one expedition per guild per week, created on first read', () => {
  const { guildId, members } = guildOf(2);
  const first = ensureExpedition(guildId);
  const second = ensureExpedition(guildId);
  assert.equal(first.id, second.id, 'the second read reuses the row');
  assert.equal(all('SELECT id FROM guild_expeditions WHERE guild_id = ?', guildId).length, 1);
  assert.throws(
    () =>
      run(
        `INSERT INTO guild_expeditions (id, guild_id, expedition_key, period_start, target, progress, stage, status, settled_at, created_at)
         VALUES ('dupe', ?, 'ember-road', ?, 400, 0, 0, 'active', NULL, ?)`,
        guildId,
        first.period_start,
        NOW,
      ),
    /UNIQUE constraint failed/,
    'the database itself refuses a second row for the week',
  );
  assert.ok(members.length === 2);
  // The view answers for a member, and refuses for anyone outside the guild.
  const view = expeditionView(members[0]!)!;
  assert.equal(view.key, first.expedition_key);
  assert.equal(view.target, 800, 'a roster of two at period start is a two-person bar');
  assert.equal(view.you.cap, EXPEDITION_DAILY_CAP);
  assert.equal(expeditionView(seedCharacter()), null, 'an unguilded player has no expedition');
});

test('a new week settles the old one and starts a fresh bar', () => {
  const { guildId, members } = guildOf(3);
  const old = backdate(guildId, { points: [40, 20, 10], stage: 1 });
  const view = expeditionView(members[0]!)!;
  assert.equal(expeditionRow(old).status, 'settled', 'last week is closed by the read');
  assert.notEqual(view.periodStart, expeditionRow(old).period_start);
  assert.equal(view.stage, 0);
  assert.equal(view.progress, 0);
  assert.equal(view.history.length, 1);
  assert.equal(view.history[0]!.stage, 1);
  assert.equal(view.you.points, 0, 'the new bar starts empty for everyone');
});

test('settlement pays once, in one transaction, and a second call changes nothing', () => {
  const { guildId, members } = guildOf(2);
  const id = backdate(guildId, { points: [60, 40], stage: 3 });
  const before = members.map(goldOf);
  assert.equal(settleExpedition(id, NOW), true);
  const after = members.map(goldOf);
  const treasury = one<{ treasury: number }>('SELECT treasury FROM guilds WHERE id = ?', guildId)!.treasury;
  assert.equal(settleExpedition(id, NOW), false, 'the guard refuses a second settlement');
  assert.deepEqual(members.map(goldOf), after, 'gold is not paid twice');
  assert.equal(
    one<{ treasury: number }>('SELECT treasury FROM guilds WHERE id = ?', guildId)!.treasury,
    treasury,
    'the treasury is not credited twice',
  );
  assert.notDeepEqual(after, before);
  assert.equal(all('SELECT * FROM guild_expedition_payouts WHERE expedition_id = ?', id).length, 2);
});

test('disbanding settles the banked stages before the guild disappears', () => {
  const { guildId, members } = guildOf(2);
  const id = backdate(guildId, { points: [50, 30], stage: 2 });
  const before = goldOf(members[0]!);
  settleForDisband(guildId, NOW);
  assert.equal(expeditionRow(id).status, 'settled');
  const paid = goldOf(members[0]!) - before;
  assert.ok(paid > 0, 'the leader was paid before the row went away');
  run('DELETE FROM guilds WHERE id = ?', guildId);
  assert.equal(goldOf(members[0]!), before + paid, 'the gold stays with the member after the disband');
  assert.equal(settleForDisband(guildId, NOW), undefined, 'a disband with no guild is a no-op');
});

/* ----------------------------------------------------------- contribution -- */

test('points come from the server: level, world and boss, and nothing else', () => {
  assert.equal(expeditionPointsFor({ enemyLevel: 5, boss: false, inExpeditionWorld: false }), 3);
  assert.equal(expeditionPointsFor({ enemyLevel: 9, boss: false, inExpeditionWorld: false }), 3);
  assert.equal(expeditionPointsFor({ enemyLevel: 10, boss: false, inExpeditionWorld: false }), 4);
  assert.equal(
    expeditionPointsFor({ enemyLevel: 9, boss: false, inExpeditionWorld: true }),
    6,
    'the theme world doubles',
  );
  assert.equal(expeditionPointsFor({ enemyLevel: 50, boss: true, inExpeditionWorld: false }), 37, 'a boss adds 25');
  assert.equal(expeditionPointsFor({ enemyLevel: 50, boss: true, inExpeditionWorld: true }), 74);

  const { guildId, members } = guildOf(1);
  const def = EXPEDITION_BY_KEY.get(ensureExpedition(guildId).expedition_key)!;
  const charId = members[0]!;
  // The theme world doubles the same kill.
  recordExpeditionContribution(charId, { enemyLevel: 10, boss: false, worldId: def.worldId });
  const doubled = one<{ points: number }>(
    'SELECT points FROM guild_expedition_contributions WHERE char_id = ?',
    charId,
  )!.points;
  assert.equal(doubled, 8, 'level 10 in the theme world is eight points');
  recordExpeditionContribution(charId, { enemyLevel: 10, boss: true, worldId: 'crossroads' });
  const withBoss = one<{ points: number }>(
    'SELECT points FROM guild_expedition_contributions WHERE char_id = ?',
    charId,
  )!.points;
  assert.equal(withBoss, 8 + (4 + 25), 'the boss kill adds 25 before the caps');

  // The route table has one entry for the path, and it is a GET: a client has no
  // way to post points or progress.
  const entries = routes.filter((route) => route.path === '/api/guild/expedition');
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.method, 'GET');
});

test('the daily cap counts points and records the overflow without moving the bar', () => {
  const { guildId, members } = guildOf(1);
  const charId = members[0]!;
  const id = ensureExpedition(guildId).id;
  // Level 140 is thirty points a kill: five kills reach the cap of 120.
  for (let kill = 0; kill < 5; kill += 1) {
    recordExpeditionContribution(charId, { enemyLevel: 140, boss: false, worldId: 'crossroads' });
  }
  assert.equal(expeditionRow(id).progress, EXPEDITION_DAILY_CAP);
  assert.equal(
    one<{ points: number }>(
      'SELECT points FROM guild_expedition_daily WHERE expedition_id = ? AND char_id = ?',
      id,
      charId,
    )!.points,
    EXPEDITION_DAILY_CAP,
  );
  // Two more kills are worth sixty points: all of it is overflow.
  recordExpeditionContribution(charId, { enemyLevel: 140, boss: false, worldId: 'crossroads' });
  recordExpeditionContribution(charId, { enemyLevel: 140, boss: false, worldId: 'crossroads' });
  const contribution = one<{ points: number; overflow_points: number }>(
    'SELECT * FROM guild_expedition_contributions WHERE expedition_id = ? AND char_id = ?',
    id,
    charId,
  )!;
  assert.equal(contribution.points, EXPEDITION_DAILY_CAP);
  assert.equal(contribution.overflow_points, 90, 'the points past the cap are written down');
  assert.equal(expeditionRow(id).progress, EXPEDITION_DAILY_CAP, 'the bar did not move');
  assert.equal(expeditionRow(id).stage, 0, 'and no stage banked');
});

test('a non-member grants nothing and a recruit earns like anyone else', () => {
  const outsider = seedCharacter();
  recordExpeditionContribution(outsider, { enemyLevel: 200, boss: true, worldId: 'crossroads' });
  assert.equal(
    all('SELECT * FROM guild_expedition_contributions WHERE char_id = ?', outsider).length,
    0,
    'a player without a guild writes nothing',
  );

  const { guildId, members } = guildOf(2);
  run("UPDATE guild_members SET rank = 'recruit' WHERE guild_id = ? AND char_id = ?", guildId, members[1]!);
  recordExpeditionContribution(members[1]!, { enemyLevel: 100, boss: false, worldId: 'crossroads' });
  const view = expeditionView(members[1]!)!;
  assert.equal(view.you.points, 2 + 20, 'a recruit feeds the same bar');
  assert.equal(view.contributors[0]!.you, true);
});

test('a mid-week joiner accrues immediately and a leaver keeps the share already earned', () => {
  const { guildId, members } = guildOf(1);
  ensureExpedition(guildId);
  const joiner = seedCharacter();
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)",
    guildId,
    joiner,
    Date.now(),
  );
  recordExpeditionContribution(joiner, { enemyLevel: 50, boss: false, worldId: 'crossroads' });
  const joined = expeditionView(joiner)!;
  assert.equal(joined.you.points, 12, 'no catch-up penalty, no waiting');
  assert.equal(joined.target, 400, 'the bar did not move because the roster grew');
  assert.ok(members.length === 1);

  // Finish a week for one member, then delete the membership before settlement
  // as a leaver would; the payout still reaches them.
  const id = backdate(guildId, { points: [80], stage: 1 });
  const leaver = all<{ char_id: string }>('SELECT char_id FROM guild_members WHERE guild_id = ?', guildId)[0]!.char_id;
  run('DELETE FROM guild_members WHERE guild_id = ? AND char_id = ?', guildId, leaver);
  const before = goldOf(leaver);
  assert.equal(settleExpedition(id, NOW), true);
  assert.ok(goldOf(leaver) > before, 'the leaver is paid the banked share');
  const payout = one<{ gold: number }>(
    'SELECT gold FROM guild_expedition_payouts WHERE expedition_id = ? AND char_id = ?',
    id,
    leaver,
  )!;
  assert.ok(payout.gold > 0);
});

/* -------------------------------------------------------------- rewards -- */

test('stage shares bank 40, 75 and 100 percent of the pool', () => {
  assert.equal(expeditionBankedGold(EXPEDITIONS[0]!, 0), 0);
  assert.equal(expeditionBankedGold(EXPEDITIONS[0]!, 1), Math.floor(EXPEDITIONS[0]!.gold * 0.4));
  assert.equal(expeditionBankedGold(EXPEDITIONS[0]!, 2), Math.floor(EXPEDITIONS[0]!.gold * 0.75));
  assert.equal(expeditionBankedGold(EXPEDITIONS[0]!, 3), EXPEDITIONS[0]!.gold);

  const { guildId, members } = guildOf(1);
  const charId = members[0]!;
  const id = ensureExpedition(guildId).id;
  const target = expeditionRow(id).target;
  const thresholds = EXPEDITION_STAGE_THRESHOLDS.map((share) => Math.ceil(target * share));
  // A boss in the theme world is 134 points a kill, more than the daily cap, so
  // the loop clears the day row between kills the way the next UTC day would.
  const def = EXPEDITION_BY_KEY.get(expeditionRow(id).expedition_key)!;
  const want = [thresholds[0]!, thresholds[1]!, target];
  let banked = 0;
  for (const mark of want) {
    let guard = 0;
    while (expeditionRow(id).progress < mark && guard < 50) {
      guard += 1;
      const before = expeditionRow(id).progress;
      recordExpeditionContribution(charId, { enemyLevel: 200, boss: true, worldId: def.worldId });
      if (expeditionRow(id).progress === before) {
        // The cap stopped the day; the next day starts clean.
        run('DELETE FROM guild_expedition_daily WHERE expedition_id = ? AND char_id = ?', id, charId);
      }
    }
    banked += 1;
    assert.equal(expeditionRow(id).stage, banked, `stage ${banked} banked`);
  }
  assert.equal(expeditionRow(id).progress, target, 'the bar stops at the target');
  const guild = one<{ xp: number }>('SELECT xp FROM guilds WHERE id = ?', guildId)!;
  assert.equal(guild.xp, def.guildXp, 'the three stages paid the whole weekly guild experience');
  assert.ok(guild.xp <= 400);
});

test('gold pays a floor to anyone at ten points, then shares the rest, rounding to the guild', () => {
  const { guildId, members } = guildOf(3);
  const id = backdate(guildId, {
    points: [10, 100, 5],
    stage: 1,
    key: 'ember-road',
  });
  const def = EXPEDITION_BY_KEY.get('ember-road')!;
  const pool = expeditionBankedGold(def, 1);
  const before = members.map(goldOf);
  assert.equal(settleExpedition(id, NOW), true);
  const paid = members.map((member, index) => goldOf(member) - before[index]!);
  const qualified = 2;
  const floorEach = Math.floor((pool * 0.25) / qualified);
  const rest = pool - floorEach * qualified;
  assert.equal(paid[0], floorEach + Math.floor((rest * 10) / 115), 'ten points still clears the floor');
  assert.equal(paid[1], floorEach + Math.floor((rest * 100) / 115));
  // Below the floor a contributor still gets their proportional sliver, but no
  // guaranteed minimum.
  assert.equal(paid[2], Math.floor((rest * 5) / 115));
  assert.ok(paid[2]! < floorEach, 'five points does not reach the floor');
  const treasury = one<{ treasury: number }>('SELECT treasury FROM guilds WHERE id = ?', guildId)!.treasury;
  assert.equal(
    paid.reduce((sum, gold) => sum + gold, 0) + treasury,
    pool,
    'every gold piece is paid or stays with the guild',
  );
  assert.ok(treasury < 3, 'the rounding remainder is small and stays the guilds');
});

test('items are drawn at completion, at most two each, and a full bag sends them to the vault', () => {
  const { guildId, members } = guildOf(2);
  const id = backdate(guildId, { points: [400, 200], stage: 3, key: 'iron-spearhead' });
  const def = EXPEDITION_BY_KEY.get('iron-spearhead')!;
  // The first member's bag is full: everything they win must go to the vault.
  const full = members[0]!;
  // Rows, not stacks: a bag full of sixty separate things is what the cap counts.
  for (let index = 0; index < INVENTORY_CAPACITY; index += 1) {
    const item = generateItem('greater-potion', 'common');
    run(
      'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, 1, 0, ?)',
      `${item.id}-${index}`,
      full,
      JSON.stringify(item),
      item.templateId,
      NOW,
    );
  }
  const bagBefore = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', full)!.n;
  assert.equal(settleExpedition(id, NOW), true);
  const bagAfter = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', full)!.n;
  assert.equal(bagAfter, bagBefore, 'a full bag is never overfilled');
  const payouts = all<{ char_id: string; items_json: string }>(
    'SELECT * FROM guild_expedition_payouts WHERE expedition_id = ?',
    id,
  );
  const delivered = payouts.reduce((sum, payout) => sum + (JSON.parse(payout.items_json) as string[]).length, 0);
  const vault = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE guild_id = ?', guildId)!.n;
  assert.equal(delivered + vault, def.itemCount, 'every item in the pool went somewhere');
  assert.ok(vault > 0, 'the full bag put its share in the vault');
  for (const payout of payouts) {
    assert.ok((JSON.parse(payout.items_json) as string[]).length <= 2, 'at most two items a member');
  }
});
