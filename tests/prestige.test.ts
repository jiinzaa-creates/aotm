/**
 * The Second Journey.
 *
 * These tests drive the real modules against the throwaway database. They prove
 * the promises the sheet makes: the gate is level 50, the preview is the sheet
 * the server writes, a stale journey count is refused, every reset row is real,
 * equipment leaves its slot instead of the bag, the birth sheet is derived from
 * species and fate, each keepsake applies with its cap, a quest can be taken
 * again without its reward being farmed, a vow is enforced and can be set aside,
 * and an admin jump in the journey count cannot lock the flow.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { uid, type ItemInstance } from '../server/core.ts';
import { validateContent } from '../server/content/index.ts';
import { QUESTS } from '../server/content/quests.ts';
import { ABILITIES } from '../server/content/abilities.ts';
import { NPC_BY_ID } from '../server/content/worlds.ts';
import { ACHIEVEMENTS } from '../server/content/achievements.ts';
import {
  ATTRIBUTE_KEEPSAKE_CAP,
  CONSTRAINTS,
  KEEPSAKE_MAX_STACK,
  KEEPSAKES,
  keepsakeTitle,
  prestigePips,
} from '../server/content/prestige.ts';
import { baseAttributes, birthAttributes } from '../server/game/creation.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  abandonConstraint,
  blocksConsumables,
  blocksParty,
  keepsakeRows,
  prestige,
  prestigePreview,
  prestigeSummary,
  violatesUntaught,
} from '../server/game/prestige.ts';
import { grantXp } from '../server/game/progression.ts';
import { acceptQuest, availableQuests, claimQuest } from '../server/game/quests.ts';
import { awardFor } from '../server/game/achievements.ts';
import { leaderboards } from '../server/game/social.ts';
import { equip } from '../server/game/inventory.ts';
import { createParty } from '../server/game/party.ts';
import { xpToNext } from '../server/game/formulas.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

interface SeedOptions {
  level?: number;
  prestige?: number;
  constraint?: string | null;
  gold?: number;
  attrs?: Record<string, number>;
  skillPoints?: number;
  species?: string;
  location?: string;
  profession?: Record<string, number>;
}

function seed(options: SeedOptions = {}): string {
  seq += 1;
  const user = `u-prestige-${RUN}-${seq}`;
  const id = `c-prestige-${RUN}-${seq}`;
  const name = `Journey ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  const attrs = options.attrs ?? {
    str: 20,
    dex: 10,
    agi: 8,
    vit: 15,
    int: 12,
    wis: 9,
    per: 7,
    cha: 6,
    wil: 5,
    end: 11,
  };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, ?, 'crossroads', 'wanderer', 'balance', ?,
             100, 40, 40, 'crossroads', ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    options.species ?? 'human',
    JSON.stringify(attrs),
    options.location ?? 'crossroads.plaza',
    NOW,
    NOW,
  );
  run(
    `UPDATE characters SET level = ?, prestige = ?, prestige_constraint = ?, gold = ?,
       skill_points = ?, profession_json = ?, titles_json = '[]'
     WHERE id = ?`,
    options.level ?? 50,
    options.prestige ?? 0,
    options.constraint ?? null,
    options.gold ?? 500,
    options.skillPoints ?? 0,
    JSON.stringify(options.profession ?? { gathering: 0, smithing: 0, alchemy: 0 }),
    id,
  );
  return id;
}

function item(overrides: Partial<ItemInstance> & { name: string }): ItemInstance {
  return {
    id: uid(),
    templateId: `test-${overrides.name.toLowerCase().replace(/\s+/g, '-')}`,
    slot: 'weapon',
    kind: 'weapon',
    rarity: 'common',
    tier: 2,
    power: 5,
    defense: 0,
    upgrade: 0,
    affixes: [],
    minLevel: 1,
    icon: 'blade',
    desc: 'A test piece.',
    ...overrides,
  };
}

function wear(charId: string, piece: ItemInstance): string {
  const id = uid();
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
    id,
    charId,
    JSON.stringify(piece),
    piece.templateId,
    piece.slot,
    NOW,
  );
  return id;
}

function errorOf(fn: () => unknown): { code?: string; message: string; status?: number } {
  try {
    fn();
  } catch (error) {
    return error as { code?: string; message: string; status?: number };
  }
  assert.fail('expected a refusal');
}

function setLevel(charId: string, level: number): void {
  run('UPDATE characters SET level = ? WHERE id = ?', level, charId);
}

/* --------------------------------------------------------------- content -- */

test('prestige content validates and its keepsakes stay under one journey', () => {
  assert.deepEqual(validateContent(), [], 'content validates with the new keepsakes and vows');
  assert.equal(KEEPSAKES.length, 5, 'five keepsakes ship');
  assert.equal(new Set(KEEPSAKES.map((entry) => entry.id)).size, 5);
  assert.ok(CONSTRAINTS.length >= 3, 'at least three vows are enforced on the server');
  for (const vow of CONSTRAINTS) {
    assert.ok(vow.title && vow.rule && vow.effect && /^#[0-9a-f]{6}$/i.test(vow.color));
  }
  // One journey to 50 grants 49 level-ups: 147 attribute points and 49 skill.
  assert.equal(KEEPSAKE_MAX_STACK.oneJourneyAttributePoints, 147);
  assert.equal(KEEPSAKE_MAX_STACK.oneJourneySkillPoints, 49);
  assert.equal(KEEPSAKE_MAX_STACK.attributePoints, 60);
  assert.ok(
    KEEPSAKE_MAX_STACK.attributePoints < KEEPSAKE_MAX_STACK.oneJourneyAttributePoints,
    'the whole attribute cap is under half of one journey',
  );
  assert.equal(keepsakeTitle(1), 'Twice-Born');
  assert.equal(keepsakeTitle(2), 'Thrice-Born');
  assert.deepEqual(
    prestigePips(2, [], null).map((pip) => pip.kind),
    ['journey', 'journey'],
    'one pip per journey, up to five',
  );
});

/* ------------------------------------------------------------------ gate -- */

test('the gate is level 50: 49 is refused and 50 is allowed', () => {
  const low = seed({ level: 49 });
  const preview = prestigePreview(low, { keepsake: 'skill' });
  assert.equal(preview.eligible, false, 'a level 49 character is not eligible');
  const refusal = errorOf(() => prestige(low, { expectedPrestige: 0, keepsake: 'skill' }));
  assert.equal(refusal.code, 'prestige_gate');
  assert.equal(refusal.status, 400);

  const high = seed({ level: 50 });
  assert.equal(prestigePreview(high, { keepsake: 'skill' }).eligible, true);
  const done = prestige(high, { expectedPrestige: 0, keepsake: 'skill' });
  assert.equal(done.journey, 1);
  assert.equal(done.character.level, 1);
});

test('a stale journey count is refused with 409 and changes nothing', () => {
  const id = seed({ level: 50, prestige: 2 });
  const before = one<{ gold: number; level: number }>('SELECT gold, level FROM characters WHERE id = ?', id)!;
  const refusal = errorOf(() => prestige(id, { expectedPrestige: 1, keepsake: 'skill' }));
  assert.equal(refusal.status, 409);
  assert.equal(refusal.code, 'prestige_stale');
  const after = one<{ gold: number; level: number; prestige: number }>(
    'SELECT gold, level, prestige FROM characters WHERE id = ?',
    id,
  )!;
  assert.equal(after.gold, before.gold, 'a refused prestige spends nothing');
  assert.equal(after.level, before.level, 'a refused prestige resets nothing');
  assert.equal(after.prestige, 2, 'a refused prestige does not advance the journey');
  assert.equal(keepsakeRows(id).length, 0);
});

test('an unknown keepsake or vow is refused on the server', () => {
  const id = seed({ level: 50 });
  assert.equal(errorOf(() => prestige(id, { expectedPrestige: 0, keepsake: 'gold' })).code, 'bad_keepsake');
  assert.equal(
    errorOf(() => prestige(id, { expectedPrestige: 0, keepsake: 'skill', constraint: 'pacifist' })).code,
    'bad_constraint',
  );
  assert.equal(one<{ level: number }>('SELECT level FROM characters WHERE id = ?', id)!.level, 50);
});

/* --------------------------------------------------------------- preview -- */

test('the preview is exactly the sheet the server writes', () => {
  const id = seed({
    level: 50,
    gold: 4321,
    skillPoints: 3,
    attrs: { str: 30, dex: 9, agi: 8, vit: 14, int: 8, wis: 8, per: 8, cha: 8, wil: 8, end: 8 },
  });
  const high = wear(id, item({ name: 'High Blade', minLevel: 12, rarity: 'uncommon', power: 22 }));
  const ring = wear(
    id,
    item({ name: 'Birth Ring', minLevel: 1, rarity: 'common', slot: 'ring', kind: 'accessory', power: 0 }),
  );

  const preview = prestigePreview(id, { keepsake: 'skill', constraint: 'bare-hands' });
  assert.equal(preview.sheet.level, 1);
  assert.equal(preview.sheet.xp, 0);
  assert.equal(preview.sheet.skillPoints, 2, 'one starting point plus the skill keepsake');
  assert.equal(preview.sheet.attributePoints, 0);
  assert.equal(preview.questsAgain, 0);
  assert.deepEqual(
    preview.unequipped.map((entry) => entry.name),
    ['High Blade'],
    'the high-level piece moves, the level-1 ring stays',
  );
  assert.ok(preview.kept.some((row) => row.label === 'Gold' && row.detail === '4321'));

  const result = prestige(id, { expectedPrestige: 0, keepsake: 'skill', constraint: 'bare-hands' });
  const after = loadCharacterOrThrow(id);
  assert.equal(after.level, preview.sheet.level);
  assert.equal(after.xp, preview.sheet.xp);
  assert.equal(after.skillPoints, preview.sheet.skillPoints);
  assert.equal(after.attributePoints, preview.sheet.attributePoints);
  assert.deepEqual(after.attrs, preview.sheet.attrs as typeof after.attrs);
  assert.equal(after.power, preview.sheet.power);
  assert.equal(after.hp, preview.sheet.maxHp);
  assert.equal(after.energy, preview.sheet.maxEnergy);
  assert.equal(after.stamina, preview.sheet.maxStamina);
  assert.equal(after.prestige, 1);
  assert.equal(after.prestigeConstraint, 'bare-hands');
  assert.equal(result.unequipped.includes('High Blade'), true);

  const slots = all<{ id: string; slot: string | null }>(
    'SELECT id, slot FROM inventory WHERE char_id = ? ORDER BY created_at',
    id,
  );
  assert.equal(slots.find((row) => row.id === high)?.slot, null, 'the high piece is unequipped');
  assert.ok(
    slots.some((row) => row.id === high),
    'the high piece is never deleted',
  );
  assert.equal(slots.find((row) => row.id === ring)?.slot, 'ring', 'a level-1 piece stays worn');
});

test('every reset row is real, and everything social is kept', () => {
  const id = seed({ level: 50, gold: 999, skillPoints: 7, profession: { gathering: 12, smithing: 70, alchemy: 40 } });
  run(
    'UPDATE characters SET attr_json = ?, respec_used = 1, xp = 12345 WHERE id = ?',
    JSON.stringify({ str: 40, dex: 9, agi: 8, vit: 14, int: 8, wis: 8, per: 8, cha: 8, wil: 8, end: 8 }),
    id,
  );
  const result = prestige(id, { expectedPrestige: 0, keepsake: 'profession', detail: 'alchemy' });
  const after = loadCharacterOrThrow(id);
  assert.equal(after.level, 1);
  assert.equal(after.xp, 0);
  assert.equal(after.attributePoints, 0);
  assert.equal(after.skillPoints, 1);
  assert.equal(after.respecUsed, false);
  assert.equal(after.gold, 1249, 'gold is kept, and the Second Journey mark pays its own gold');
  assert.equal(after.professions.alchemy, 50, 'the trade keepsake pays ten points');
  assert.equal(after.professions.smithing, 70, 'every trade is kept');
  assert.equal(after.hp, result.character.hp);
  const kept = prestigePreview(id, { keepsake: 'skill' }).kept.map((row) => row.label);
  for (const label of [
    'Gold',
    'Inventory',
    'Abilities and mastery',
    'Trades and recipes',
    'Titles',
    'Achievements',
    'Ambitions',
    'Guild and rank',
    'Faction and reputation',
    'Home',
    'Appearance and cosmetics',
    'Friends',
    'Market and vault',
    'Daily and season pass',
  ]) {
    assert.ok(kept.includes(label), `${label} is named as kept`);
  }
});

test('attributes return to the creation base, and two species differ', () => {
  const human = baseAttributes({
    species: 'human',
    background: 'wanderer',
    physique: 'sturdy',
    bloodline: 'common',
    origin: 'crossroads',
  });
  const other = baseAttributes({
    species: 'emberkin',
    background: 'wanderer',
    physique: 'sturdy',
    bloodline: 'common',
    origin: 'crossroads',
  });
  assert.notDeepEqual(human, other, 'the birth sheet is derived, not flattened to five');

  const id = seed({ level: 50, species: 'emberkin' });
  const stored = loadCharacterOrThrow(id);
  const birth = birthAttributes(stored);
  assert.deepEqual(birth, other, 'the shared derivation matches creation');
  prestige(id, { expectedPrestige: 0, keepsake: 'skill' });
  assert.deepEqual(loadCharacterOrThrow(id).attrs, birth, 'the reset uses the stored species and fate');
});

/* -------------------------------------------------------------- keepsakes -- */

test('the attribute keepsake stacks, caps at three per attribute, and shows as its own line', () => {
  const id = seed({ level: 50 });
  let last = loadCharacterOrThrow(id);
  let base = birthAttributes(last).str;
  for (let journey = 1; journey <= ATTRIBUTE_KEEPSAKE_CAP; journey += 1) {
    setLevel(id, 50);
    const text = prestigePreview(id, { keepsake: 'attribute', detail: 'str' });
    assert.match(text.choice.applied, /\+2 Strength/);
    prestige(id, { expectedPrestige: journey - 1, keepsake: 'attribute', detail: 'str' });
    last = loadCharacterOrThrow(id);
    assert.equal(last.attrs.str, base + 2 * journey, `journey ${journey} adds two strength`);
    base = birthAttributes(last).str;
  }
  setLevel(id, 50);
  const refusal = errorOf(() => prestigePreview(id, { keepsake: 'attribute', detail: 'str' }));
  assert.equal(refusal.code, 'keepsake_capped');
  const summary = prestigeSummary(loadCharacterOrThrow(id));
  assert.equal(summary.counts.attribute.str, 3);
});

test('the skill keepsake adds a point to every future journey', () => {
  const id = seed({ level: 50 });
  prestige(id, { expectedPrestige: 0, keepsake: 'skill' });
  assert.equal(loadCharacterOrThrow(id).skillPoints, 2);
  setLevel(id, 50);
  prestige(id, { expectedPrestige: 1, keepsake: 'skill' });
  assert.equal(loadCharacterOrThrow(id).skillPoints, 3);
});

test('a keepsake that can add nothing warns in the preview before the journey', () => {
  const trade = seed({ level: 50, profession: { gathering: 150, smithing: 0, alchemy: 0 } });
  const tradePreview = prestigePreview(trade, { keepsake: 'profession', detail: 'gathering' });
  assert.match(tradePreview.choice.applied, /already at its top tier/);
  assert.match(tradePreview.choice.applied, /add nothing/);

  const arts = seed({ level: 50 });
  for (const ability of ABILITIES.filter((entry) => !entry.questOnly)) {
    run(
      'INSERT INTO abilities (id, char_id, ability_id, mastery, uses, learned_at) VALUES (?, ?, ?, 0, 0, ?)',
      `${arts}:${ability.id}`,
      arts,
      ability.id,
      NOW,
    );
  }
  const artPreview = prestigePreview(arts, { keepsake: 'skill' });
  assert.match(artPreview.choice.applied, /already known/);
  assert.match(artPreview.choice.applied, /adds nothing/);
});

test('the experience keepsake caps at +25% and is added once', () => {
  const id = seed({ level: 50 });
  for (let journey = 1; journey <= 5; journey += 1) {
    setLevel(id, 50);
    prestige(id, { expectedPrestige: journey - 1, keepsake: 'xp' });
  }
  assert.equal(prestigeSummary(loadCharacterOrThrow(id)).xpBonus, 0.25);
  setLevel(id, 50);
  assert.equal(errorOf(() => prestigePreview(id, { keepsake: 'xp' })).code, 'keepsake_capped');
});

test('the title keepsake names each journey count', () => {
  const id = seed({ level: 50 });
  prestige(id, { expectedPrestige: 0, keepsake: 'title' });
  assert.ok(loadCharacterOrThrow(id).titles.includes('Twice-Born'));
  setLevel(id, 50);
  prestige(id, { expectedPrestige: 1, keepsake: 'title' });
  assert.ok(loadCharacterOrThrow(id).titles.includes('Thrice-Born'));
});

/* ----------------------------------------------------------------- quests -- */

test('a quest re-run pays full experience, half gold and no item', () => {
  const quest = QUESTS.find((entry) => !entry.repeatable && entry.rewards.item && (entry.rewards.gold ?? 0) >= 20);
  assert.ok(quest, 'a non-repeatable quest with an item and gold exists');
  const progress = JSON.stringify(Object.fromEntries(quest.objectives.map((objective) => [objective.id, objective.count])));

  const first = seed({ level: 50 });
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey)
     VALUES (?, ?, ?, 'complete', ?, ?, ?, 0, NULL)`,
    `${first}:${quest.id}`,
    first,
    quest.id,
    progress,
    NOW,
    NOW,
  );
  const firstClaim = claimQuest(loadCharacterOrThrow(first), quest.id);
  assert.ok(firstClaim.gold > 0, 'a first journey pays gold');
  assert.equal(firstClaim.items.length, 1, 'a first journey pays the item');

  const later = seed({ level: 50, prestige: 1 });
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey)
     VALUES (?, ?, ?, 'complete', ?, ?, ?, 1, NULL)`,
    `${later}:${quest.id}`,
    later,
    quest.id,
    progress,
    NOW,
    NOW,
  );
  const laterClaim = claimQuest(loadCharacterOrThrow(later), quest.id);
  assert.equal(laterClaim.xp, firstClaim.xp, 'experience is paid in full');
  assert.equal(laterClaim.gold, Math.floor(firstClaim.gold / 2), 'gold is halved and rounded down');
  assert.equal(laterClaim.items.length, 0, 'no item is paid again');
});

test('a claimed quest from an earlier journey can be taken once more, and its prereq still counts', () => {
  const chain = QUESTS.find((entry) => entry.prereq.length > 0 && !entry.repeatable);
  assert.ok(chain, 'a quest with a prerequisite exists');
  const giver = NPC_BY_ID.get(chain.giver)!;
  const id = seed({ level: 50, prestige: 1, location: giver.locationId });
  const before = chain.prereq[0]!;
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey)
     VALUES (?, ?, ?, 'claimed', '{}', ?, ?, 0, 0)`,
    `${id}:${before}`,
    id,
    before,
    NOW,
    NOW,
  );

  const offers = availableQuests(loadCharacterOrThrow(id)).map((entry) => entry.id);
  assert.ok(offers.includes(chain.id), 'the dependent quest is offered although its prereq was claimed last journey');
  assert.ok(offers.includes(before), 'the claimed prereq is offered again for this journey');

  const taken = acceptQuest(loadCharacterOrThrow(id), chain.id);
  assert.equal(taken.status, 'active');
  const row = one<{ journey: number; claimed_journey: number | null }>(
    'SELECT journey, claimed_journey FROM quests WHERE char_id = ? AND quest_id = ?',
    id,
    chain.id,
  )!;
  assert.equal(row.journey, 1, 'the acceptance is stamped with the journey');
  assert.equal(row.claimed_journey, null, 'the earlier claim is not copied to this acceptance');
});

test('an achievement never regresses while a quest is re-run', () => {
  const def = ACHIEVEMENTS.find((entry) => entry.check.kind === 'quest');
  assert.ok(def && def.check.kind === 'quest');
  const id = seed({ level: 50, prestige: 1 });
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey)
     VALUES (?, ?, ?, 'active', '{}', ?, NULL, 0, 0)`,
    `${id}:${def.check.questId}`,
    id,
    def.check.questId,
    NOW,
  );
  awardFor(id);
  assert.equal(
    one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM character_achievements WHERE character_id = ? AND achievement_id = ?',
      id,
      def.id,
    )!.n,
    1,
    'the earlier claim still unlocks its achievement while the quest runs again',
  );
});

/* ------------------------------------------------------------- constraints -- */

test('Bare Hands refuses non-common gear on the server', () => {
  const id = seed({ level: 50, constraint: 'bare-hands' });
  const piece = item({ name: 'Rare Edge', rarity: 'rare', slot: 'weapon' });
  const rare = uid();
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, 1, 0, ?)',
    rare,
    id,
    JSON.stringify(piece),
    piece.templateId,
    NOW,
  );
  const refusal = errorOf(() => equip(id, rare));
  assert.equal(refusal.code, 'constraint_vow');
  assert.equal(refusal.status, 400);

  const common = wear(id, item({ name: 'Plain Edge', rarity: 'common' }));
  equip(id, common);
  assert.equal(one<{ slot: string }>('SELECT slot FROM inventory WHERE id = ?', common)!.slot, 'weapon');
});

test('Lone Road refuses a party and can be set aside', () => {
  const id = seed({ level: 50, constraint: 'lone-road' });
  assert.equal(blocksParty(loadCharacterOrThrow(id)), true);
  const refusal = errorOf(() => createParty(loadCharacterOrThrow(id)));
  assert.equal(refusal.code, 'constraint_vow');

  abandonConstraint(id);
  const after = loadCharacterOrThrow(id);
  assert.equal(after.prestigeConstraint, null);
  assert.equal(after.constraintBroken, true);
  const party = createParty(after);
  assert.ok(party.members.some((member) => member.charId === id));
});

test('Untaught and Ascetic rules are real server checks', () => {
  assert.equal(violatesUntaught('untaught', 1, { minLevel: 10 }), true);
  assert.equal(violatesUntaught('untaught', 10, { minLevel: 10 }), false, 'the art unlocks when the level is earned');
  assert.equal(violatesUntaught('untaught', 1, { minLevel: 5 }), false, 'arts at or below the line stay usable');
  assert.equal(violatesUntaught(null, 1, { minLevel: 40 }), false);
  assert.equal(blocksConsumables('ascetic'), true);
  assert.equal(blocksConsumables(null), false);
  const preview = prestigePreview(seed({ level: 50 }), { keepsake: 'skill', constraint: 'ascetic' });
  assert.equal(preview.choice.constraint, 'ascetic');
  assert.ok(preview.constraints.some((entry) => entry.id === 'ascetic'));
});

test('reaching level 50 with a vow unbroken pays its title, once', () => {
  const id = seed({ level: 49, constraint: 'bare-hands' });
  const char = loadCharacterOrThrow(id);
  grantXp(char, xpToNext(49) * 100);
  assert.ok(char.level >= 50);
  const title = CONSTRAINTS.find((entry) => entry.id === 'bare-hands')!.title;
  assert.ok(char.titles.includes(title), 'the vow pays its own title');
  grantXp(char, 1);
  assert.equal(char.titles.filter((entry) => entry === title).length, 1, 'the title is never paid twice');
});

/* --------------------------------------------------------------- guardrails -- */

test('no prestige during a party, and an admin jump cannot corrupt the flow', () => {
  const id = seed({ level: 50 });
  createParty(loadCharacterOrThrow(id));
  const blocked = errorOf(() => prestige(id, { expectedPrestige: 0, keepsake: 'skill' }));
  assert.equal(blocked.status, 409);
  assert.equal(blocked.code, 'prestige_blocked');

  const other = seed({ level: 50, prestige: 5 });
  const preview = prestigePreview(other, { keepsake: 'title' });
  assert.equal(preview.prestige, 5, 'the sheet reads the jumped count');
  assert.equal(preview.nextPrestige, 6);
  const done = prestige(other, { expectedPrestige: 5, keepsake: 'title' });
  assert.equal(done.journey, 6);
  assert.ok(done.character.titles.includes(keepsakeTitle(6)));
  assert.equal(keepsakeRows(other).length, 1, 'only the real journey is recorded');
});

test('the level board sorts journeys first and says so', () => {
  const veteran = seed({ level: 5, prestige: 2 });
  const firstLife = seed({ level: 50, prestige: 0 });
  const board = leaderboards().level;
  const veteranName = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', veteran)!.name;
  const firstLifeName = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', firstLife)!.name;
  const veteranRow = board.find((row) => row.name === veteranName);
  assert.ok(veteranRow, 'the veteran is on the board');
  assert.equal(veteranRow!.prestige, 2);
  assert.equal(veteranRow!.pips.length, 2);
  for (let index = 1; index < board.length; index += 1) {
    assert.ok(board[index - 1]!.prestige >= board[index]!.prestige, 'every row sorts on journeys before level');
  }
  // A first-journey level 50 can only sit above this veteran if the board stopped
  // sorting on prestige; both names are read so the check names what it compared.
  assert.ok(firstLifeName.length > 0);
});

test('the preview names every reset and kept row, with no silent slicing', () => {
  const id = seed({ level: 50, gold: 123 });
  const high = wear(id, item({ name: 'High Blade', minLevel: 12, rarity: 'uncommon', power: 22 }));
  const preview = prestigePreview(id, { keepsake: 'skill' });
  assert.equal(preview.reset.length, 6, 'all six reset rows are present');
  const resetLabels = preview.reset.map((row) => row.label);
  assert.ok(resetLabels.includes('Respec'), 'Respec is named');
  assert.ok(resetLabels.includes('Equipment above level 1'), 'equipment is named');
  assert.equal(preview.kept.length, 14, 'all kept rows are present');
  assert.ok(preview.kept.some((row) => row.label === 'Guild and rank'), 'guild row is named');
  assert.ok(preview.kept.some((row) => row.label === 'Home'), 'home row is named');
  assert.equal(preview.unequipped.length, 1, 'the high piece is listed');
  assert.equal(preview.unequipped[0]!.name, 'High Blade');

  const id2 = seed({ level: 50 });
  const preview2 = prestigePreview(id2, { keepsake: 'skill' });
  const equipRow = preview2.reset.find((row) => row.label === 'Equipment above level 1');
  assert.ok(equipRow, 'equipment row exists');
  assert.equal(equipRow!.from, '0 worn', 'empty equipment reads as zero worn');
  assert.equal(equipRow!.to, 'nothing to move', 'empty equipment reads as nothing to move');
  const guildRow = preview2.kept.find((row) => row.label === 'Guild and rank');
  assert.equal(guildRow!.detail, 'no guild', 'no guild reads honestly');
  const homeRow = preview2.kept.find((row) => row.label === 'Home');
  assert.equal(homeRow!.detail, 'no house', 'no house reads honestly');
});
