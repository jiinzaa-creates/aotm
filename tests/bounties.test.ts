/**
 * The bounty board.
 *
 * Real modules and a real database. The slate is proved deterministic over a
 * simulated year; progress is proved to need the named enemy in the named world,
 * to stop at the count and to reach every party member; a claim is proved once,
 * exact and refused after the board turns over; and the gold ceiling is checked
 * against the ordinary loot of the required kills for every hunt in a year.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import {
  BOUNTY_DAY_ANCHOR,
  BOUNTY_DAY_MS,
  BOUNTY_GOLD_MARGIN,
  bountyDayStart,
  bountySlateForPeriod,
  bountySlatesAt,
  bountyTierForLevel,
  bountyWeekStart,
  type BountyDef,
} from '../server/content/bounties.ts';
import { ENEMY_BY_ID } from '../server/content/enemies.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { bountyBoard, claimBounty, pruneBountyProgress, recordBountyKill } from '../server/game/bounties.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(level = 10, gold = 0): { id: string; name: string } {
  seq += 1;
  const user = `u-bounty-${RUN}-${seq}`;
  const id = `c-bounty-${RUN}-${seq}`;
  const name = `Hunter ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name.toLowerCase(),
    name.toLowerCase(),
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
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET level = ?, xp = 0, gold = ? WHERE id = ?', level, gold, id);
  return { id, name };
}

function errorOf(fn: () => unknown): { status: number; code?: string; message: string } {
  try {
    fn();
  } catch (error) {
    return error as { status: number; code?: string; message: string };
  }
  assert.fail('expected a refusal');
}

function rowsFor(charId: string): { bounty_id: string; progress: number; period_start: number }[] {
  return all<{ bounty_id: string; progress: number; period_start: number }>(
    'SELECT bounty_id, progress, period_start FROM bounty_progress WHERE char_id = ?',
    charId,
  );
}

function ledgerFor(
  bounty: BountyDef,
  charId: string,
): { amount: number; balance_after: number; kind: string; ref_id: string; currency: string }[] {
  return all<{ amount: number; balance_after: number; kind: string; ref_id: string; currency: string }>(
    'SELECT amount, balance_after, kind, ref_id, currency FROM player_transactions WHERE ref_type = ? AND ref_id = ? AND char_id = ?',
    'bounty',
    `${bounty.id}:${bounty.periodStart}`,
    charId,
  );
}

/* ------------------------------------------------------------------ slate -- */

test('the slate is the same for every call and stable across a simulated year', () => {
  const first = bountySlatesAt(NOW);
  const laterSameDay = bountySlatesAt(NOW + 6 * 3_600_000);
  assert.deepEqual(
    first.daily.map((bounty) => bounty.id),
    laterSameDay.daily.map((bounty) => bounty.id),
    'the same day shows the same board',
  );
  assert.deepEqual(
    first.weekly.map((bounty) => bounty.id),
    laterSameDay.weekly.map((bounty) => bounty.id),
  );
  assert.equal(bountySlatesAt(NOW).daily.length, first.daily.length);

  let smallestDaily = Infinity;
  let smallestWeekly = Infinity;
  let shrinkDays = 0;
  let shrinkWeeks = 0;
  for (let day = 0; day < 365; day += 1) {
    const now = BOUNTY_DAY_ANCHOR + day * BOUNTY_DAY_MS + 12 * 3_600_000;
    const slates = bountySlatesAt(now);
    smallestDaily = Math.min(smallestDaily, slates.daily.length);
    smallestWeekly = Math.min(smallestWeekly, slates.weekly.length);
    if (slates.daily.length < 5) shrinkDays += 1;
    if (slates.weekly.length < 2) shrinkWeeks += 1;

    for (const slate of [slates.daily, slates.weekly]) {
      const worlds = new Set<string>();
      for (const bounty of slate) {
        assert.equal(worlds.has(bounty.worldId), false, `${bounty.id} repeats a world in its slate`);
        worlds.add(bounty.worldId);
        assert.equal(bountyTierForLevel(bounty.level), bounty.tier, `${bounty.id} has a mismatched tier`);
        const enemy = ENEMY_BY_ID.get(bounty.enemyId);
        assert.ok(enemy, `${bounty.id} names a real enemy`);
        assert.equal(enemy.level, bounty.level);
        assert.ok(bounty.count >= 1, `${bounty.id} needs a kill count`);
        assert.ok(bounty.gold >= 1 && bounty.xp >= 1, `${bounty.id} needs a reward`);
        assert.ok(bounty.title.length >= 3 && bounty.flavour.length >= 10, `${bounty.id} needs its own words`);
      }
    }
    assert.ok(
      slates.daily.some((bounty) => bounty.level <= 2),
      `day ${day} has no hunt a new character can reach`,
    );
  }

  assert.equal(smallestDaily, 5, 'the pool fills every daily slate');
  assert.equal(smallestWeekly, 2, 'the pool fills every weekly slate');
  assert.equal(shrinkDays, 0, 'no daily slate shrank in the simulated year');
  assert.equal(shrinkWeeks, 0, 'no weekly slate shrank in the simulated year');

  // Two periods cannot share a bounty id, because the id carries its period.
  const ids = new Set<string>();
  for (let day = 0; day < 60; day += 1) {
    for (const bounty of bountySlatesAt(BOUNTY_DAY_ANCHOR + day * BOUNTY_DAY_MS + 1).daily) {
      assert.equal(ids.has(bounty.id), false, `${bounty.id} is posted twice`);
      ids.add(bounty.id);
    }
  }
});

test('every hunt in a year stays under the ordinary-gold ceiling', () => {
  let checked = 0;
  let highestShare = 0;
  for (let day = 0; day < 365; day += 1) {
    const now = BOUNTY_DAY_ANCHOR + day * BOUNTY_DAY_MS + 12 * 3_600_000;
    for (const bounty of [...bountySlatesAt(now).daily, ...bountySlatesAt(now).weekly]) {
      const enemy = ENEMY_BY_ID.get(bounty.enemyId)!;
      const ordinary = enemy.gold * bounty.count;
      const ceiling = Math.ceil(ordinary * (1 + BOUNTY_GOLD_MARGIN));
      assert.ok(bounty.gold <= ceiling, `${bounty.id} pays ${bounty.gold}, over the ${ordinary} ordinary + margin`);
      highestShare = Math.max(highestShare, bounty.gold / ordinary);
      checked += 1;
    }
  }
  assert.ok(checked > 300, 'the year exercised the whole pool');
  assert.ok(highestShare <= 1 + BOUNTY_GOLD_MARGIN);
  // The design pays 10, 15 or 20 percent over ordinary kills.
  assert.ok(Math.abs(highestShare - 1.2) < 0.01, `highest share ${highestShare}`);
});

/* --------------------------------------------------------------- progress -- */

test('only the named enemy in the named world counts, and the count stops at the cap', () => {
  const hunter = seed();
  const slate = bountySlatesAt(NOW);
  const bounty = slate.daily[1]!;

  recordBountyKill(loadCharacterOrThrow(hunter.id), bounty.enemyId, 'throne-eternity', NOW);
  assert.equal(rowsFor(hunter.id).length, 0, 'a kill in the wrong world does not count');

  const otherEnemy = bounty.enemyId === 'training-construct' ? 'hedge-stalker' : 'training-construct';
  recordBountyKill(loadCharacterOrThrow(hunter.id), otherEnemy, bounty.worldId, NOW);
  assert.equal(rowsFor(hunter.id).length, 0, 'a kill of another enemy does not count');

  for (let index = 0; index < bounty.count + 2; index += 1) {
    recordBountyKill(loadCharacterOrThrow(hunter.id), bounty.enemyId, bounty.worldId, NOW);
  }
  const row = rowsFor(hunter.id).find((entry) => entry.bounty_id === bounty.id)!;
  assert.equal(row.progress, bounty.count, 'overkill does not bank above the count');

  const board = bountyBoard(loadCharacterOrThrow(hunter.id), NOW);
  const shown = [...board.daily, ...board.weekly].find((entry) => entry.id === bounty.id)!;
  assert.equal(shown.progress, bounty.count);
  assert.equal(shown.claimable, true);
  assert.equal(shown.gold, bounty.gold);
  assert.equal(shown.xp, bounty.xp);
});

test('every party member at the kill is credited, like the faction war', () => {
  const members = [seed(), seed(), seed()];
  const bounty = bountySlatesAt(NOW).daily[2]!;
  for (const member of members) {
    recordBountyKill(loadCharacterOrThrow(member.id), bounty.enemyId, bounty.worldId, NOW);
  }
  for (const member of members) {
    const row = rowsFor(member.id).find((entry) => entry.bounty_id === bounty.id)!;
    assert.equal(row.progress, 1, `${member.name} holds the bounty credit`);
  }
});

test('a new period starts at zero: progress never carries over and old rows prune', () => {
  const hunter = seed();
  const bounty = bountySlatesAt(NOW).daily[0]!;
  for (let index = 0; index < bounty.count; index += 1) {
    recordBountyKill(loadCharacterOrThrow(hunter.id), bounty.enemyId, bounty.worldId, NOW);
  }
  const nextDay = NOW + BOUNTY_DAY_MS;
  const fresh = bountyBoard(loadCharacterOrThrow(hunter.id), nextDay);
  const nextDef = bountySlateForPeriod('daily', bountyDayStart(nextDay)).find(
    (entry) => entry.enemyId === bounty.enemyId && entry.worldId === bounty.worldId,
  );
  if (nextDef) {
    const shown = fresh.daily.find((entry) => entry.id === nextDef.id);
    assert.equal(shown?.progress ?? 0, 0, 'the next period does not inherit progress');
  }
  assert.equal(
    rowsFor(hunter.id).some((entry) => entry.progress > 0 && entry.period_start === bountyDayStart(nextDay)),
    false,
  );

  run(
    `INSERT INTO bounty_progress (id, char_id, period_start, bounty_id, progress, claimed_at, created_at, updated_at)
     VALUES (?, ?, ?, 'old-hunt', 2, NULL, ?, ?)`,
    `bp-${RUN}-old`,
    hunter.id,
    NOW - 90 * BOUNTY_DAY_MS,
    NOW,
    NOW,
  );
  assert.equal(pruneBountyProgress(hunter.id, NOW), 1, 'the old row is removed');
  assert.equal(pruneBountyProgress(hunter.id, NOW), 0, 'a second prune removes nothing');
});

/* ------------------------------------------------------------------ claim -- */

test('a claim needs the whole count, pays exactly once and writes the ledger', () => {
  const hunter = seed(10, 0);
  const bounty = bountySlatesAt(NOW).daily[0]!;

  const early = errorOf(() => claimBounty(loadCharacterOrThrow(hunter.id), bounty.id, NOW));
  assert.equal(early.status, 409);
  assert.equal(early.code, 'bounty_incomplete');
  assert.equal(loadCharacterOrThrow(hunter.id).gold, 0, 'an incomplete hunt pays nothing');

  for (let index = 0; index < bounty.count; index += 1) {
    recordBountyKill(loadCharacterOrThrow(hunter.id), bounty.enemyId, bounty.worldId, NOW);
  }
  const beforeXp = loadCharacterOrThrow(hunter.id).xp;
  const result = claimBounty(loadCharacterOrThrow(hunter.id), bounty.id, NOW);
  assert.equal(result.gold, bounty.gold);
  assert.equal(result.xp, bounty.xp);
  const after = loadCharacterOrThrow(hunter.id);
  assert.equal(after.gold, bounty.gold, 'the exact gold arrived once');
  assert.equal(after.xp, beforeXp + bounty.xp, 'the exact experience arrived once');

  const ledger = ledgerFor(bounty, hunter.id);
  assert.equal(ledger.length, 2, 'one ledger row for gold and one for experience');
  const goldRow = ledger.find((row) => row.currency === 'gold')!;
  assert.equal(goldRow.kind, 'reward');
  assert.equal(goldRow.amount, bounty.gold);
  assert.equal(goldRow.balance_after, bounty.gold);
  const xpRow = ledger.find((row) => row.currency === 'xp')!;
  assert.equal(xpRow.kind, 'reward');
  assert.equal(xpRow.amount, bounty.xp);
  assert.equal(xpRow.balance_after, after.xp);
  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bounty.claim' AND detail_json LIKE '%' || ? || '%'",
      bounty.id,
    )?.n,
    1,
  );

  const again = errorOf(() => claimBounty(loadCharacterOrThrow(hunter.id), bounty.id, NOW));
  assert.equal(again.status, 409);
  assert.equal(again.code, 'bounty_claimed');
  assert.equal(loadCharacterOrThrow(hunter.id).gold, bounty.gold, 'a second claim pays nothing');
  assert.equal(ledgerFor(bounty, hunter.id).length, 2);
});

test('after rollover the old hunt cannot be claimed and pays nothing', () => {
  const hunter = seed(10, 0);
  const bounty = bountySlatesAt(NOW).daily[0]!;
  for (let index = 0; index < bounty.count; index += 1) {
    recordBountyKill(loadCharacterOrThrow(hunter.id), bounty.enemyId, bounty.worldId, NOW);
  }
  const nextDay = bountyDayStart(NOW) + BOUNTY_DAY_MS + 60_000;
  const late = errorOf(() => claimBounty(loadCharacterOrThrow(hunter.id), bounty.id, nextDay));
  assert.equal(late.status, 404);
  assert.equal(late.code, 'no_bounty');
  assert.equal(loadCharacterOrThrow(hunter.id).gold, 0, 'the expired hunt paid nothing');
  assert.equal(ledgerFor(bounty, hunter.id).length, 0);
});

test('an unknown or foreign bounty id is the same 404', () => {
  const hunter = seed();
  const missing = errorOf(() => claimBounty(loadCharacterOrThrow(hunter.id), 'daily-0-nowhere', NOW));
  assert.equal(missing.status, 404);
  assert.equal(missing.code, 'no_bounty');

  const weekly = bountySlatesAt(NOW).weekly[0]!;
  const stale = `${weekly.id}-changed`;
  const other = errorOf(() => claimBounty(loadCharacterOrThrow(hunter.id), stale, NOW));
  assert.deepEqual(
    { status: other.status, code: other.code, message: other.message },
    { status: missing.status, code: missing.code, message: missing.message },
  );
});

/* ------------------------------------------------------------------ clock -- */

test('the bounty meter never rounds to full before the count is reached', () => {
  const panel = readFileSync(new URL('../web/src/panels/Bounties.tsx', import.meta.url), 'utf8');
  assert.match(panel, /Math\.max\(0, Math\.min\(100, \(bounty\.progress \/ Math\.max\(1, bounty\.count\)\) \* 100\)\)/);
  assert.doesNotMatch(panel, /Math\.round\(\(bounty\.progress \/ bounty\.count\) \* 100\)/);
});

test('the anchors are the UTC day and Monday UTC, and the tier bands are exact', () => {
  const wednesday = Date.UTC(2026, 6, 1, 12, 0, 0);
  const dayStart = bountyDayStart(wednesday);
  const weekStart = bountyWeekStart(wednesday);
  assert.equal(dayStart % BOUNTY_DAY_MS, 0);
  assert.equal(new Date(dayStart).toISOString(), '2026-07-01T00:00:00.000Z');
  assert.equal(new Date(weekStart).toISOString(), '2026-06-29T00:00:00.000Z');
  assert.equal(new Date(weekStart).getUTCDay(), 1, 'the week starts on Monday');

  assert.equal(bountyTierForLevel(10), 'standard');
  assert.equal(bountyTierForLevel(11), 'notable');
  assert.equal(bountyTierForLevel(25), 'notable');
  assert.equal(bountyTierForLevel(26), 'dread');
  assert.equal(bountySlateForPeriod('daily', dayStart).length, 5);
  assert.equal(bountySlateForPeriod('weekly', weekStart).length, 2);
});
