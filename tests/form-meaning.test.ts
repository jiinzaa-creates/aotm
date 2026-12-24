/**
 * Transformation forms (Batch 869).
 *
 * Forms are exclusive in combat and arena, non-form buffs still stack, exact
 * numbers agree with statusMods, owners keep learned forms, unlocks name what
 * is missing, the resource is consumed exactly once, and an ended form leaves
 * a clean state with no negative resources.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { one, run } from '../server/db.ts';
import { ABILITY_BY_ID, STATUSES } from '../server/content/abilities.ts';
import { validateContent } from '../server/content/index.ts';
import { applyStatus } from '../server/game/combat.ts';
import { statusMods } from '../server/game/formulas.ts';
import {
  addItem,
  countMaterials,
  loadCharacterOrThrow,
  teachAbility,
} from '../server/game/character.ts';
import { generateItem } from '../server/game/loot.ts';
import { learnAbility, trainerOffers } from '../server/game/world.ts';
import { activeFormFromStatuses, formRequirementFor } from '../server/game/forms.ts';
import { recordFelled } from '../server/game/ledger.ts';
import { ratingFor, setDefense, startAsyncMatch, submitArenaAction } from '../server/game/arena.ts';

const NOW = Date.UTC(2026, 11, 22, 12);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(level = 25, location = 'hall-of-instructors'): string {
  seq += 1;
  const userId = `u-form-${RUN}-${seq}`;
  const charId = `c-form-${RUN}-${seq}`;
  const name = `Form ${RUN} ${seq}`;
  const attrs = {
    str: 14,
    dex: 12,
    agi: 10,
    vit: 16,
    int: 12,
    wis: 10,
    per: 8,
    cha: 6,
    wil: 6,
    end: 12,
  };
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, skill_points, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', ?, ?, 5000, 500, 500, 'crossroads', ?, 'gifted', 'sturdy', 'common', 1000, 1, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    level,
    JSON.stringify(attrs),
    location,
    NOW,
    NOW,
  );
  return charId;
}

function claimQuest(charId: string, questId: string): void {
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
     VALUES (?, ?, ?, 'claimed', '{}', ?, ?)`,
    `${charId}:${questId}`,
    charId,
    questId,
    NOW,
    NOW,
  );
}

function addMaterial(charId: string, itemId: string, qty: number): void {
  addItem(charId, generateItem(itemId), qty, { kind: 'reward', refType: 'test' });
}

function readMatchState(matchId: string): any {
  const row = one<{ state_json: string }>('SELECT state_json FROM pvp_matches WHERE id = ?', matchId)!;
  return JSON.parse(row.state_json);
}

function mutateMatch(matchId: string, change: (state: any) => void): void {
  const state = readMatchState(matchId);
  change(state);
  run('UPDATE pvp_matches SET state_json = ? WHERE id = ?', JSON.stringify(state), matchId);
}

test('the content validator accepts the three form abilities and their requirements', () => {
  assert.deepEqual(validateContent(), []);
  for (const id of ['kaioken-surge', 'blood-sacrifice', 'ascendant-form']) {
    const def = ABILITY_BY_ID.get(id)!;
    assert.ok(def.form, `${id} has a form requirement`);
    assert.ok(STATUSES[def.selfStatus!.id], `${id} has a form status`);
  }
});

test('combat forms replace each other with a plain log line while non-form buffs still stack', () => {
  const logs: { text: string; kind: string }[] = [];
  const list: any[] = [];
  applyStatus(list, STATUSES.surge, logs as any, 'You');
  for (const id of ['haste', 'fortify', 'flow', 'clones', 'focus']) {
    applyStatus(list, STATUSES[id], logs as any, 'You');
  }
  applyStatus(list, STATUSES.bloodlust, logs as any, 'You');

  assert.deepEqual(
    list.map((status) => status.id).sort(),
    ['bloodlust', 'clones', 'flow', 'focus', 'fortify', 'haste'],
    'only Bloodlust remains from the forms and every non-form buff is still there',
  );
  assert.ok(logs.some((line) => line.text === 'You shed Surging as Bloodlust takes hold.'));
  assert.equal(list.find((status) => status.id === 'bloodlust')!.stacks, 1);

  applyStatus(list, STATUSES.haste, logs as any, 'You');
  assert.equal(list.find((status) => status.id === 'haste')!.stacks, 2, 'haste stacks as before');

  applyStatus(list, STATUSES.bloodlust, logs as any, 'You');
  const bloodlust = list.find((status) => status.id === 'bloodlust')!;
  assert.equal(bloodlust.stacks, 1, 'renewing the same form does not stack');
  assert.equal(bloodlust.remaining, 4, 'renewing refreshes to the stated rounds');
  assert.ok(logs.some((line) => /refresh Bloodlust — a form does not stack/.test(line.text)));
});

test('form descriptions state the exact attack and defence changes statusMods applies', () => {
  const cases: Array<{ id: string; attack: number; defense: number; text: string }> = [
    { id: 'surge', attack: 1.3, defense: 1, text: '+30% attack' },
    { id: 'bloodlust', attack: 1.2, defense: 1, text: '+20% attack' },
    { id: 'ascension', attack: 1.25, defense: 1.25, text: '+25% attack and +25% defence' },
  ];
  for (const entry of cases) {
    const status = STATUSES[entry.id]!;
    assert.ok(status.description.includes(entry.text), `${entry.id} states ${entry.text}`);
    assert.ok(status.description.includes('Only one form can be active.'), `${entry.id} states exclusivity`);
    const mods = statusMods([{ ...status, stacks: 1 }]);
    assert.equal(Number(mods.attackMult.toFixed(2)), entry.attack);
    assert.equal(Number(mods.defenseMult.toFixed(2)), entry.defense);
  }
});

test('existing owners keep learned forms and cannot be stripped or charged again', () => {
  const charId = seedCharacter(25);
  teachAbility(charId, 'ascendant-form');
  const offer = trainerOffers(loadCharacterOrThrow(charId)).find((entry) => entry.abilityId === 'ascendant-form')!;
  assert.equal(offer.known, true);
  assert.equal(offer.form, undefined);
  assert.equal(offer.locked, undefined);
  assert.throws(
    () => learnAbility(loadCharacterOrThrow(charId), 'ascendant-form'),
    /already know that ability/,
  );
  assert.ok(
    one('SELECT 1 AS ok FROM abilities WHERE char_id = ? AND ability_id = ?', charId, 'ascendant-form'),
    'the learned form is still stored',
  );
});

test('an unmet form requirement refuses and names every missing quest, boss and resource', () => {
  const charId = seedCharacter(22);
  const def = ABILITY_BY_ID.get('ascendant-form')!;
  const requirement = formRequirementFor(charId, def)!;
  assert.equal(requirement.ready, false);
  assert.equal(requirement.questMet, false);
  assert.equal(requirement.bossMet, false);
  assert.equal(requirement.itemMet, false);
  assert.ok(requirement.missing.some((part) => part.includes('Paper Cull')));
  assert.ok(requirement.missing.some((part) => part.includes('Lantern Warden')));
  assert.ok(requirement.missing.some((part) => part.includes('Void Shard')));

  const offer = trainerOffers(loadCharacterOrThrow(charId)).find((entry) => entry.abilityId === 'ascendant-form')!;
  assert.equal(offer.form?.ready, false);
  assert.equal(offer.cost, 0, 'forms have no gold price');
  assert.ok(offer.locked?.includes('Paper Cull'));
  assert.ok(offer.locked?.includes('Lantern Warden'));
  assert.ok(offer.locked?.includes('Void Shard'));

  assert.throws(
    () => learnAbility(loadCharacterOrThrow(charId), 'ascendant-form'),
    (error: any) => {
      assert.match(error.message, /Form requirement not met/);
      for (const part of requirement.missing) assert.ok(error.message.includes(part), `names ${part}`);
      return true;
    },
  );
  assert.equal(
    one('SELECT 1 AS ok FROM abilities WHERE char_id = ? AND ability_id = ?', charId, 'ascendant-form'),
    undefined,
    'a refused unlock teaches nothing',
  );
});

test('a form unlock consumes its resource exactly once and never uses gold or a skill point', () => {
  const charId = seedCharacter(25);
  claimQuest(charId, 'paper-cull');
  recordFelled(charId, 'lantern-warden');
  addMaterial(charId, 'void-shard', 3);

  const before = loadCharacterOrThrow(charId);
  const result = learnAbility(before, 'ascendant-form', 'skill');
  assert.equal(result.payment, 'form');
  assert.equal(result.cost, 0);
  assert.equal(result.free, false);
  assert.equal(result.gold, before.gold, 'gold is untouched');
  assert.equal(loadCharacterOrThrow(charId).skillPoints, before.skillPoints, 'skill points are untouched');
  assert.equal(countMaterials(charId, 'void-shard'), 1, 'exactly two shards were consumed');

  const offer = trainerOffers(loadCharacterOrThrow(charId)).find((entry) => entry.abilityId === 'ascendant-form')!;
  assert.equal(offer.known, true);
  assert.equal(offer.cost, 0);

  assert.throws(
    () => learnAbility(loadCharacterOrThrow(charId), 'ascendant-form'),
    /already know that ability/,
  );
  assert.equal(countMaterials(charId, 'void-shard'), 1, 'a second attempt consumes nothing');
});

test('arena forms replace each other and expire cleanly without negative resources', () => {
  const attackerId = seedCharacter(25, 'crossroads.plaza');
  const defenderId = seedCharacter(25, 'crossroads.plaza');
  teachAbility(attackerId, 'kaioken-surge');
  teachAbility(attackerId, 'blood-sacrifice');
  ratingFor(defenderId);
  setDefense(loadCharacterOrThrow(defenderId), { tactics: 'balanced', refresh: true });
  const match = startAsyncMatch(loadCharacterOrThrow(attackerId));

  mutateMatch(match.id, (state) => {
    Object.assign(state.attacker, {
      hp: 500,
      maxHp: 500,
      energy: 500,
      maxEnergy: 500,
      stamina: 500,
      maxStamina: 500,
      attack: 10,
      defense: 0,
      evasion: 0,
      crit: 0,
      speed: 100,
      abilities: ['kaioken-surge', 'blood-sacrifice'],
      cooldowns: {},
      statuses: [],
      potions: 0,
    });
    Object.assign(state.defender, {
      hp: 1000,
      maxHp: 1000,
      energy: 0,
      maxEnergy: 0,
      stamina: 0,
      maxStamina: 0,
      attack: 0,
      defense: 0,
      evasion: -100,
      crit: 0,
      speed: 0,
      abilities: [],
      statuses: [],
      potions: 0,
      tactics: 'balanced',
    });
  });

  submitArenaAction(loadCharacterOrThrow(attackerId), match.id, {
    action: 'ability',
    abilityId: 'kaioken-surge',
  });
  let state = readMatchState(match.id);
  assert.equal(state.attacker.statuses[0]?.id, 'surge', 'the first form is active');
  const attackerName = state.attacker.name;
  assert.ok(
    activeFormFromStatuses(state.attacker.statuses, new Map([['surge', 'surge']]))?.name === 'Surging',
    'the shared view resolves the active form',
  );

  const second = submitArenaAction(loadCharacterOrThrow(attackerId), match.id, {
    action: 'ability',
    abilityId: 'blood-sacrifice',
  });
  state = readMatchState(match.id);
  const forms = state.attacker.statuses.filter((status: any) => ['surge', 'bloodlust', 'ascension'].includes(status.id));
  assert.deepEqual(forms.map((status: any) => status.id), ['bloodlust'], 'only the new form remains');
  const logText = [...state.log.map((line: any) => String(line.text ?? line)), ...second.log.map((line: any) => String(line.text ?? line))];
  assert.ok(
    logText.some((text) => text === `${attackerName} sheds Surging as Bloodlust takes hold.`),
    'the log states the replacement plainly',
  );

  mutateMatch(match.id, (next) => {
    const active = next.attacker.statuses.find((status: any) => status.id === 'bloodlust');
    active.rounds = 1;
  });
  submitArenaAction(loadCharacterOrThrow(attackerId), match.id, { action: 'attack' });
  state = readMatchState(match.id);
  assert.equal(
    state.attacker.statuses.some((status: any) => status.id === 'bloodlust'),
    false,
    'the form ends when its last round expires',
  );
  assert.ok(state.attacker.hp >= 0 && state.attacker.energy >= 0 && state.attacker.stamina >= 0);
  assert.equal(activeFormFromStatuses(state.attacker.statuses, new Map()), null);
});

test('form offers list every requirement and the active form chip shows effect and rounds', () => {
  const abilities = readFileSync(new URL('../web/src/panels/Abilities.tsx', import.meta.url), 'utf8');
  assert.ok(abilities.includes("offer.form.questMet ? 'Met' : 'Missing'"));
  assert.ok(abilities.includes("offer.form.bossMet ? 'Met' : 'Missing'"));
  assert.ok(abilities.includes("offer.form.itemMet ? 'Met' : 'Missing'"));
  assert.ok(abilities.includes('disabled={busy || !offer.form.ready || Boolean(offer.locked)}'));
  assert.ok(abilities.includes("offer.form.ready && !offer.locked ? 'Unlock form' : 'Requirements not met'"));
  assert.ok(abilities.includes('only one form can be active at a time.'), 'the exclusivity rule is printed');
  assert.ok(abilities.includes('className="offer-lock"'), 'long lock reasons sit in a wrapping wrapper');
  const abilitiesCss = readFileSync(new URL('../web/src/panels/Abilities.css', import.meta.url), 'utf8');
  assert.ok(abilitiesCss.includes('.offer-lock .chip'), 'the lock chip has a wrapping rule');
  assert.ok(abilitiesCss.includes('white-space: normal;'), 'the long lock reason may wrap on small screens');

  const character = readFileSync(new URL('../web/src/panels/Character.tsx', import.meta.url), 'utf8');
  assert.ok(character.includes('character.activeForm.name} form'));
  assert.ok(character.includes('character.activeForm.effect}'));
  assert.ok(character.includes("character.activeForm.remaining === 1 ? '' : 's'} left"));

  const combat = readFileSync(new URL('../web/src/panels/Combat.tsx', import.meta.url), 'utf8');
  assert.ok(combat.includes('activeForm.name} form'));
  assert.ok(combat.includes('activeForm.effect}'));
  assert.ok(combat.includes("activeForm.remaining === 1 ? '' : 's'} left"));
});
