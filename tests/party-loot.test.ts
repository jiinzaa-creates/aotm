/**
 * Loot-rule tests at the service layer.
 *
 * A kill cannot be made to drop a specific item, so the rules a kill cannot
 * exercise deterministically — leader takes all, round-robin rotation, and the
 * five-minute window — are driven directly against a real migrated database.
 * The HTTP suite covers the same service through its endpoints for the
 * need/greed votes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Character, ItemInstance } from '../server/core.ts';

const workDir = mkdtempSync(join(tmpdir(), 'aotm-loot-'));
process.env.NODE_ENV = 'test';
process.env.MULTIVERSE_DB = join(workDir, 'loot.db');

const { one, run, closeDb } = await import('../server/db.ts');
const { LOOT_ROLL_TTL_MS, enqueueRolls, lootFor, settleOverdueRolls, spoilsFor, voteOnRoll } = await import(
  '../server/game/lootroll.ts'
);
const { blockPlayer, unblockPlayer } = await import('../server/game/blocks.ts');
const { partyView } = await import('../server/game/party.ts');

const NOW = Date.now();

function seedCharacter(id: string, name: string): void {
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    `u-${id}`,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'vaelin', 'verdant-frontier', 'street-orphan', 'balance', '{}',
             100, 100, 100, 'verdant-frontier', 'hedgegate', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    `u-${id}`,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
}

function seedParty(id: string, leader: string, members: string[], lootRule = 'need_greed'): void {
  run(
    `INSERT INTO parties (id, leader_char_id, world_id, location_id, max_size, loot_rule, status, created_at, updated_at)
     VALUES (?, ?, 'verdant-frontier', 'hedgegate', 4, ?, 'open', ?, ?)`,
    id,
    leader,
    lootRule,
    NOW,
    NOW,
  );
  members.forEach((charId, index) => {
    run('INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)', id, charId, NOW + index);
  });
}

function item(name: string): ItemInstance {
  return {
    id: `item-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.round(Math.random() * 1e9)}`,
    templateId: `fixture-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    slot: 'weapon',
    kind: 'weapon',
    rarity: 'rare',
    tier: 1,
    power: 12,
    defense: 0,
    upgrade: 0,
    affixes: [],
    element: 'physical',
    minLevel: 1,
    icon: 'blade',
    desc: 'fixture',
  } as ItemInstance;
}

function inventoryRows(charId: string, name: string): number {
  return Number(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM inventory WHERE char_id = ? AND json_extract(item_json, '$.name') = ?",
      charId,
      name,
    )!.n,
  );
}

function roll(id: string): { status: string; winner: string | null; rule: string } {
  const row = one<{ status: string; winner: string | null; rule: string }>(
    'SELECT status, winner_char_id AS winner, rule FROM loot_rolls WHERE id = ?',
    id,
  )!;
  // node:sqlite rows have a null prototype; return a plain object for deepEqual.
  return { status: row.status, winner: row.winner, rule: row.rule };
}

const asChar = (id: string) => ({ id }) as Character;

test('party loot rules are decided by the server', async (t) => {
  t.after(() => {
    closeDb();
    rmSync(workDir, { recursive: true, force: true });
  });

  seedCharacter('c-a', 'Alpha');
  seedCharacter('c-b', 'Bravo');
  seedCharacter('c-c', 'Charlie');
  seedCharacter('c-d', 'Delta');
  // One party holds all three; the outsider is a fourth character with none.
  seedParty('p-one', 'c-a', ['c-a', 'c-b', 'c-c']);

  await t.test('leader takes every drop, wherever the leader stands', () => {
    const blade = item('Leader Blade');
    const [view] = enqueueRolls('p-one', null, 'leader', [blade], ['c-a', 'c-b'], 'c-a');
    assert.ok(view, 'the roll is reported back');
    assert.deepEqual(roll(view.id), { status: 'awarded', winner: 'c-a', rule: 'leader' });
    assert.equal(inventoryRows('c-a', 'Leader Blade'), 1);
    assert.equal(inventoryRows('c-b', 'Leader Blade'), 0);
  });

  await t.test('round robin rotates through the roster across kills', () => {
    const first = enqueueRolls('p-one', null, 'round_robin', [item('Turn One')], ['c-a', 'c-b', 'c-c'], 'c-a');
    const second = enqueueRolls('p-one', null, 'round_robin', [item('Turn Two')], ['c-a', 'c-b', 'c-c'], 'c-a');
    const third = enqueueRolls('p-one', null, 'round_robin', [item('Turn Three')], ['c-a', 'c-b', 'c-c'], 'c-a');
    assert.equal(roll(first[0]!.id).winner, 'c-a');
    assert.equal(roll(second[0]!.id).winner, 'c-b');
    assert.equal(roll(third[0]!.id).winner, 'c-c');
    assert.equal(inventoryRows('c-c', 'Turn Three'), 1);
  });

  await t.test('need greed waits for the roster and a need beats a greed', () => {
    const [view] = enqueueRolls('p-one', null, 'need_greed', [item('Contested Blade')], ['c-a', 'c-b'], 'c-a');
    assert.equal(roll(view!.id).status, 'open', 'a drop is not handed out before the roll resolves');
    assert.equal(inventoryRows('c-a', 'Contested Blade'), 0, 'nothing reaches an inventory while the roll is open');

    const first = voteOnRoll(asChar('c-a'), view!.id, 'greed');
    assert.equal(first.loot.length, 1, 'one vote is not enough');
    const second = voteOnRoll(asChar('c-b'), view!.id, 'need');
    assert.equal(second.loot.length, 0);
    assert.deepEqual(roll(view!.id), { status: 'awarded', winner: 'c-b', rule: 'need_greed' });
    assert.equal(inventoryRows('c-b', 'Contested Blade'), 1);
  });

  await t.test('an outsider cannot vote, and a missing roll answers the same', () => {
    const [view] = enqueueRolls('p-one', null, 'need_greed', [item('Private Blade')], ['c-a', 'c-b'], 'c-a');
    for (const [rollId, label] of [
      [view!.id, 'another party'],
      ['00000000-0000-0000-0000-000000000000', 'a missing roll'],
    ] as const) {
      assert.throws(
        () => voteOnRoll(asChar('c-d'), rollId, 'need'),
        (err: any) => err?.status === 404 && err?.code === 'no_roll',
        `${label} answers 404 no_roll`,
      );
    }
  });

  await t.test('silence settles as a pass once the window closes', () => {
    const [view] = enqueueRolls('p-one', null, 'need_greed', [item('Forgotten Blade')], ['c-a', 'c-b'], 'c-a');
    voteOnRoll(asChar('c-a'), view!.id, 'need');
    run('UPDATE loot_rolls SET created_at = ? WHERE id = ?', Date.now() - LOOT_ROLL_TTL_MS - 1, view!.id);
    assert.equal(settleOverdueRolls(), 1);
    assert.deepEqual(roll(view!.id), { status: 'awarded', winner: 'c-a', rule: 'need_greed' });

    const [abandoned] = enqueueRolls('p-one', null, 'need_greed', [item('Abandoned Blade')], ['c-a', 'c-b'], 'c-a');
    run('UPDATE loot_rolls SET created_at = ? WHERE id = ?', Date.now() - LOOT_ROLL_TTL_MS - 1, abandoned!.id);
    assert.equal(settleOverdueRolls(), 1);
    assert.equal(roll(abandoned!.id).status, 'unclaimed', 'a roll nobody wanted is not awarded to anyone');
  });

  await t.test('the spoils record keeps the choices, the server rolls and who could see it', () => {
    const [view] = enqueueRolls('p-one', null, 'need_greed', [item('Recorded Blade')], ['c-a', 'c-b', 'c-c'], 'c-a');
    voteOnRoll(asChar('c-a'), view!.id, 'need');
    voteOnRoll(asChar('c-b'), view!.id, 'need');
    voteOnRoll(asChar('c-c'), view!.id, 'pass');

    const record = spoilsFor(asChar('c-b')).find((entry) => entry.id === view!.id)!;
    assert.equal(record.item.name, 'Recorded Blade');
    assert.equal(record.status, 'awarded');
    assert.equal(record.unclaimed, false);
    assert.equal(record.eligible, 3);
    assert.equal(record.choices.need.length, 2, 'both needs are kept');
    assert.deepEqual(record.choices.pass, ['Charlie']);
    assert.deepEqual(record.choices.noAnswer, []);
    assert.equal(record.rolls.length, 2, 'one server roll per contender');
    assert.ok(record.rolls[0]!.value > record.rolls[1]!.value, 'the values are distinct and highest first');
    assert.equal(record.winner, record.rolls[0]!.name, 'the winner is the highest server roll');
    assert.equal(record.callerChoice, 'need');

    assert.deepEqual(spoilsFor(asChar('c-d')), [], 'a character who could not roll sees no record');

    const [silent] = enqueueRolls('p-one', null, 'need_greed', [item('Silent Blade')], ['c-a', 'c-b'], 'c-a');
    voteOnRoll(asChar('c-a'), silent!.id, 'greed');
    run('UPDATE loot_rolls SET created_at = ? WHERE id = ?', Date.now() - LOOT_ROLL_TTL_MS - 1, silent!.id);
    settleOverdueRolls();
    const quiet = spoilsFor(asChar('c-a')).find((entry) => entry.id === silent!.id)!;
    assert.deepEqual(quiet.choices.noAnswer, ['Bravo'], 'a missing answer is kept apart from a pass');
    assert.equal(quiet.callerChoice, 'greed');
    assert.equal(quiet.callerOutcome, 'won', 'a greed beats silence');
    assert.equal(quiet.winner, 'Alpha');

    const abandoned = spoilsFor(asChar('c-a')).find((entry) => entry.item.name === 'Abandoned Blade');
    assert.ok(abandoned, 'an unclaimed drop is still recorded');
    assert.equal(abandoned.unclaimed, true);
    assert.equal(abandoned.winner, null);
    assert.deepEqual(abandoned.rolls, [], 'an unclaimed drop has no roll values');

    // A character belongs to one party at most, so the turn test gets its own pair.
    seedCharacter('c-e', 'Echo');
    seedCharacter('c-f', 'Foxtrot');
    seedParty('p-turn', 'c-e', ['c-e', 'c-f'], 'round_robin');
    assert.equal(partyView('p-turn')!.nextSpoilsName, 'Echo', 'the first turn is the first member');
    enqueueRolls('p-turn', null, 'round_robin', [item('Turn Blade')], ['c-e', 'c-f'], 'c-e');
    assert.equal(partyView('p-turn')!.nextSpoilsName, 'Foxtrot', 'the cursor moves on after an award');
  });

  await t.test('a block keeps the refused choice and roll out of live and settled spoils', () => {
    seedCharacter('c-g', 'Golf');
    seedCharacter('c-h', 'Hotel');
    seedCharacter('c-i', 'India');
    seedParty('p-block', 'c-g', ['c-g', 'c-h', 'c-i']);

    // Live roll: Hotel answers first, then blocks Golf. The blocker leaves the
    // party, and Golf still sees the open roll without Hotel's answer.
    const live = enqueueRolls('p-block', null, 'need_greed', [item('Hidden Live Blade')], ['c-g', 'c-h'], 'c-g')[0]!;
    const both = enqueueRolls('p-block', null, 'need_greed', [item('Tied Choice Blade')], ['c-g', 'c-h'], 'c-g')[0]!;
    const third = enqueueRolls('p-block', null, 'need_greed', [item('Open Ledger Blade')], ['c-g', 'c-h', 'c-i'], 'c-g')[0]!;
    voteOnRoll(asChar('c-h'), live.id, 'need');
    blockPlayer('c-h', 'Golf');
    const golfLive = lootFor(asChar('c-g')).find((entry) => entry.id === live.id)!;
    assert.equal(golfLive.eligible, 1, 'the hidden contender is not counted');
    assert.equal(golfLive.votes.length, 0, 'the hidden answer is not listed');
    assert.equal(JSON.stringify(golfLive).includes('Hotel'), false, 'the hidden name is not present');
    assert.equal(golfLive.votes.some((vote) => vote.choice === 'need'), false, 'the hidden choice is not present');

    const result = voteOnRoll(asChar('c-g'), live.id, 'greed');
    assert.equal(result.message, 'Someone won Hidden Live Blade.', 'the last voter learns the outcome without the refused name');
    assert.equal(result.message.includes('Hotel'), false);

    const hotelLiveSpoil = spoilsFor(asChar('c-h')).find((entry) => entry.id === live.id)!;
    assert.equal(hotelLiveSpoil.winner, 'Hotel');
    assert.equal(hotelLiveSpoil.winnerCharId, 'c-h');
    assert.equal(hotelLiveSpoil.eligible, 1);
    assert.deepEqual(hotelLiveSpoil.need, ['Hotel'], 'the viewer own need stays');
    assert.deepEqual(hotelLiveSpoil.greed, [], 'the refused greed choice is withheld');
    assert.equal(hotelLiveSpoil.rolls.length, 1, 'only the viewer own roll remains');
    assert.equal(hotelLiveSpoil.rolls[0]!.name, 'Hotel');
    assert.equal(hotelLiveSpoil.callerOutcome, 'won');
    assert.equal(hotelLiveSpoil.callerChoice, 'need');
    assert.equal(JSON.stringify(hotelLiveSpoil).includes('Golf'), false);

    const golfLiveSpoil = spoilsFor(asChar('c-g')).find((entry) => entry.id === live.id)!;
    assert.equal(golfLiveSpoil.winner, 'Someone');
    assert.equal(golfLiveSpoil.winnerCharId, null);
    assert.equal(golfLiveSpoil.eligible, 1);
    assert.deepEqual(golfLiveSpoil.need, [], 'the refused need choice is withheld');
    assert.deepEqual(golfLiveSpoil.greed, ['Golf'], 'the viewer own choice stays');
    assert.deepEqual(golfLiveSpoil.rolls, [], 'the refused roll value is withheld');
    assert.equal(golfLiveSpoil.callerOutcome, 'lost');
    assert.equal(golfLiveSpoil.callerChoice, 'greed');
    assert.equal(JSON.stringify(golfLiveSpoil).includes('Hotel'), false);

    // Two contenders, both need: the loser cannot infer the winner's exact
    // choice or value by elimination; counts and groups close cleanly.
    voteOnRoll(asChar('c-g'), both.id, 'need');
    voteOnRoll(asChar('c-h'), both.id, 'need');
    const stored = one<{ winner_char_id: string; roll_values_json: string }>(
      'SELECT winner_char_id, roll_values_json FROM loot_rolls WHERE id = ?',
      both.id,
    )!;
    const rawValues = JSON.parse(stored.roll_values_json) as Record<string, number>;
    const winnerId = stored.winner_char_id;
    const loserId = winnerId === 'c-g' ? 'c-h' : 'c-g';
    const winnerName = winnerId === 'c-g' ? 'Golf' : 'Hotel';
    const loserName = loserId === 'c-g' ? 'Golf' : 'Hotel';

    const loser = spoilsFor(asChar(loserId)).find((entry) => entry.id === both.id)!;
    assert.equal(loser.eligible, 1, 'count matches the one visible eligible');
    assert.equal(loser.need.length + loser.greed.length + loser.pass.length + loser.noAnswer.length, 1);
    assert.deepEqual(loser.need, [loserName]);
    assert.equal(loser.winner, 'Someone');
    assert.equal(loser.winnerCharId, null);
    assert.equal(loser.callerChoice, 'need');
    assert.equal(loser.callerOutcome, 'lost', 'the viewer own loss truth is unchanged');
    assert.deepEqual(loser.rolls.map((roll) => [roll.name, roll.value]), [[loserName, rawValues[loserId]]]);
    assert.equal(loser.rolls.some((roll) => roll.value === rawValues[winnerId]), false, 'the winner roll is withheld');
    assert.equal(JSON.stringify(loser).includes(winnerName), false);

    const winner = spoilsFor(asChar(winnerId)).find((entry) => entry.id === both.id)!;
    assert.equal(winner.eligible, 1);
    assert.deepEqual(winner.need, [winnerName]);
    assert.equal(winner.winner, winnerName);
    assert.equal(winner.callerOutcome, 'won');
    assert.deepEqual(winner.rolls.map((roll) => [roll.name, roll.value]), [[winnerName, rawValues[winnerId]]]);
    assert.equal(winner.rolls.some((roll) => roll.value === rawValues[loserId]), false);
    assert.equal(JSON.stringify(winner).includes(loserName), false);

    // A third party in the same roll still sees the full ledger.
    voteOnRoll(asChar('c-g'), third.id, 'need');
    voteOnRoll(asChar('c-h'), third.id, 'greed');
    voteOnRoll(asChar('c-i'), third.id, 'pass');
    const india = spoilsFor(asChar('c-i')).find((entry) => entry.id === third.id)!;
    assert.equal(india.eligible, 3);
    assert.deepEqual(india.need, ['Golf']);
    assert.deepEqual(india.greed, ['Hotel']);
    assert.deepEqual(india.pass, ['India']);
    assert.equal(india.rolls.length, 1);
    assert.equal(india.rolls[0]!.name, 'Golf');
    assert.equal(india.winner, 'Golf');

    // Lifting the block restores the ordinary ledger exactly.
    unblockPlayer('c-h', 'Golf');
    const restored = spoilsFor(asChar('c-h')).find((entry) => entry.id === both.id)!;
    assert.equal(restored.eligible, 2);
    assert.equal(restored.need.length, 2);
    assert.equal(restored.winner, winnerName);
    assert.equal(restored.winnerCharId, winnerId);
    assert.equal(restored.rolls.length, 2);
    assert.deepEqual(
      restored.rolls.map((roll) => [roll.name, roll.value]).sort(),
      [
        ['Golf', rawValues['c-g']],
        ['Hotel', rawValues['c-h']],
      ].sort(),
    );
    assert.equal(restored.callerChoice, 'need');
    assert.equal(restored.callerOutcome, loserId === 'c-h' ? 'lost' : 'won');
  });
});
