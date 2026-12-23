/** Character creation: validation, server-side fate rolls, starting kit. */
import {
  BACKGROUNDS_BY_ID,
  BLOODLINES,
  ORIGINS_BY_ID,
  PHYSIQUES,
  SPECIES_BY_ID,
  TALENTS,
  speciesPercent,
} from '../content/species.ts';
import { startingAbilitiesFor } from '../content/abilities.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';
import { generateItem } from './loot.ts';
import { addItem, characterFromRow, loadItemBonuses, teachAbility } from './character.ts';
import { deriveStats, emptyBonuses } from './formulas.ts';
import { assertWorldOpen } from './cadence.ts';
import { normalizeCustomization } from '../content/customization.ts';
import { writeCustomization } from './appearance.ts';
import { run, one, tx } from '../db.ts';
import { nameIsTombstoned } from './tombstones.ts';
import { isReservedName, isUniqueViolation } from './names.ts';
import { markFirstStepsRules } from './firstSteps.ts';
import { HttpError } from '../http.ts';
import { ATTR_KEYS, type Attributes, type Character, type CharacterRow, uid, weightedPick } from '../core.ts';

export interface CreateInput {
  name: string;
  species: string;
  origin: string;
  background: string;
  alignment: string;
  attributes: Partial<Record<string, number>>;
  /** Optional look from the creation step; the species default fills any gap. */
  appearance?: unknown;
}

const NAME_RE = /^[A-Za-z][A-Za-z' -]{2,15}$/;

export function validateCharacterName(name: unknown, excludeId?: string): string {
  if (typeof name !== 'string') throw new HttpError(400, 'Name is required.', 'bad_name');
  const trimmed = name.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!NAME_RE.test(trimmed)) {
    throw new HttpError(400, 'Name must be 3-16 letters and may contain spaces, hyphens or apostrophes.', 'bad_name');
  }
  if (isReservedName(trimmed)) {
    throw new HttpError(400, 'That name is reserved.', 'reserved_name');
  }
  const taken = one<{ id: string }>(
    excludeId
      ? 'SELECT id FROM characters WHERE name_lower = ? AND id <> ?'
      : 'SELECT id FROM characters WHERE name_lower = ?',
    ...(excludeId ? [trimmed.toLowerCase(), excludeId] : [trimmed.toLowerCase()]),
  );
  if (taken) throw new HttpError(409, 'That name is already taken by another legend.', 'name_taken');
  // A name retired by a deleted account stays retired, with the same refusal a
  // live name gets, so the answer never says which names once belonged to whom.
  if (nameIsTombstoned('character', trimmed)) {
    throw new HttpError(409, 'That name is already taken by another legend.', 'name_taken');
  }
  // A name a living character left behind stays reserved to that character, so
  // a rename can never hand a reputation to someone else. `excludeId` is the
  // owner's own door back to a former name, and it gets the same check as any
  // other rename: the answer never says who used to hold the name.
  const former = one<{ char_id: string }>(
    excludeId
      ? 'SELECT char_id FROM character_name_history WHERE name_lower = ? AND char_id <> ?'
      : 'SELECT char_id FROM character_name_history WHERE name_lower = ?',
    ...(excludeId ? [trimmed.toLowerCase(), excludeId] : [trimmed.toLowerCase()]),
  );
  if (former) throw new HttpError(409, 'That name is already taken by another legend.', 'name_taken');
  return trimmed;
}

export function rollFate(): { talent: string; physique: string; bloodline: string; potential: number } {
  const talent = weightedPick(TALENTS.map((t) => ({ item: t.id, weight: t.weight })));
  const physique = weightedPick(PHYSIQUES.map((p) => ({ item: p.id, weight: p.weight })));
  const bloodline = weightedPick(BLOODLINES.map((b) => ({ item: b.id, weight: b.weight })));
  const potential = Number((0.95 + Math.random() * 0.25).toFixed(2));
  return { talent, physique, bloodline, potential };
}

export interface CreationBase {
  species: string;
  background: string;
  physique: string;
  bloodline: string;
  origin: string;
}

/**
 * The attributes a character is born with: base five, plus species, background,
 * fate and origin. Nothing a player allocated is included, so a prestige can
 * reuse this exact derivation instead of flattening the sheet to five.
 */
export function baseAttributes(input: CreationBase): Attributes {
  const species = SPECIES_BY_ID.get(input.species);
  const background = BACKGROUNDS_BY_ID.get(input.background);
  const origin = ORIGINS_BY_ID.get(input.origin);
  const physique = PHYSIQUES.find((p) => p.id === input.physique);
  const bloodline = BLOODLINES.find((b) => b.id === input.bloodline);

  const attrs = {} as Attributes;
  for (const key of ATTR_KEYS) {
    let value = 5;
    value += species?.modifiers[key] ?? 0;
    value += species?.trait.effect[key] ?? 0;
    value += background?.modifiers[key] ?? 0;
    value += physique?.bonus[key] ?? 0;
    value += bloodline?.bonus[key] ?? 0;
    if (origin?.perk === '+1 to all attributes') value += 1;
    if (origin?.perk === `+1 ${labelFor(key)}`) value += 1;
    if (origin?.perk === `+1 ${labelFor(key).toLowerCase()}`) value += 1;
    attrs[key] = Math.max(1, value);
  }
  return attrs;
}

/** The birth sheet of an existing character, from the species and fate it stored. */
export function birthAttributes(char: {
  species: string;
  background: string;
  physique: string;
  bloodline: string;
  origin: string;
}): Attributes {
  return baseAttributes({
    species: char.species,
    background: char.background,
    physique: char.physique,
    bloodline: char.bloodline,
    origin: char.origin,
  });
}

export function createCharacter(userId: string, input: CreateInput): Character {
  const name = validateCharacterName(input.name);
  const species = SPECIES_BY_ID.get(input.species);
  if (!species) throw new HttpError(400, 'Unknown species.', 'bad_species');
  const background = BACKGROUNDS_BY_ID.get(input.background);
  if (!background) throw new HttpError(400, 'Unknown background.', 'bad_background');
  const origin = ORIGINS_BY_ID.get(input.origin);
  if (!origin) throw new HttpError(400, 'Unknown origin world.', 'bad_origin');
  const alignment = ['order', 'balance', 'chaos'].includes(input.alignment) ? input.alignment : 'balance';
  // Checked before anything is written: a bad look refuses the character, it
  // never half-creates one. Omitted looks store nothing and use the species
  // default, so every existing creation call keeps working.
  const look = input.appearance === undefined ? null : normalizeCustomization(species.id, {}, input.appearance);

  let spent = 0;
  const alloc: Record<string, number> = {};
  for (const key of ATTR_KEYS) {
    const raw = input.attributes?.[key] ?? 0;
    if (!Number.isInteger(raw) || raw < 0 || raw > 10) {
      throw new HttpError(400, `Invalid allocation for ${key}.`, 'bad_allocation');
    }
    alloc[key] = raw;
    spent += raw;
  }
  if (spent > 10) throw new HttpError(400, 'You may allocate at most 10 points.', 'bad_allocation');

  const fate = rollFate();

  const attrs = birthAttributes({
    species: species.id,
    background: background.id,
    physique: fate.physique,
    bloodline: fate.bloodline,
    origin: origin.id,
  });
  for (const key of ATTR_KEYS) attrs[key] = Math.max(1, attrs[key] + (alloc[key] ?? 0));

  const worldId = origin.id;
  const world = WORLD_BY_ID.get(worldId);
  if (!world) throw new HttpError(400, 'Origin world is not connected yet.', 'bad_origin');
  // A character wakes in their origin world, so the origin obeys the same
  // window as the door into it: no spawn inside a world that is still closed.
  assertWorldOpen(worldId);
  const locationId = world.hubLocation;

  const id = uid();
  const now = Date.now();
  const profession = { gathering: 0, fishing: 0, smithing: 0, alchemy: 0 };

  const char: Character = {
    id,
    userId,
    name,
    species: species.id,
    origin: origin.id,
    background: background.id,
    alignment,
    level: 1,
    xp: 0,
    gold: background.gold + origin.gold,
    power: 0,
    attrs,
    hp: 1,
    energy: 1,
    stamina: 1,
    worldId,
    locationId,
    talent: fate.talent,
    physique: fate.physique,
    bloodline: fate.bloodline,
    potential: fate.potential,
    faction: null,
    factionRank: 0,
    factionRep: 0,
    prestige: 0,
    prestigeConstraint: null,
    constraintBroken: false,
    skillPoints: 1,
    attributePoints: 0,
    titles: [],
    displayedTitles: [],
    professions: profession,
    respecUsed: false,
  };
  const stats = deriveStats(char, emptyBonuses(), 0, null, speciesPercent(char.species));
  char.hp = stats.maxHp;
  char.energy = stats.maxEnergy;
  char.stamina = stats.maxStamina;
  char.power = stats.power;

  try {
    tx(() => {
    run(
      `INSERT INTO characters (
        id, user_id, name, name_lower, species, origin, background, alignment,
        level, xp, gold, power, attr_json, hp, energy, stamina, world_id, location_id,
        talent, physique, bloodline, potential, faction, faction_rank, faction_rep,
        prestige, skill_points, attribute_points, titles_json, profession_json, created_at, last_seen
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, 0, ?, 0, '[]', ?, ?, ?)`,
      id,
      userId,
      name,
      name.toLowerCase(),
      species.id,
      origin.id,
      background.id,
      alignment,
      char.level,
      char.xp,
      char.gold,
      char.power,
      JSON.stringify(attrs),
      char.hp,
      char.energy,
      char.stamina,
      worldId,
      locationId,
      fate.talent,
      fate.physique,
      fate.bloodline,
      fate.potential,
      char.skillPoints,
      JSON.stringify(profession),
      now,
      now,
    );

    if (look) writeCustomization(id, look, now);
    markFirstStepsRules(id);

    for (const abilityId of startingAbilitiesFor(background.id)) teachAbility(id, abilityId);

    const kit = { kind: 'reward' as const, refType: 'creation_kit', refId: background.id };
    addItem(id, generateItem(background.itemTemplate, 'uncommon'), 1, kit);
    addItem(id, generateItem('minor-potion', 'common'), 3, kit);
    if (origin.perk === 'Start with 2 extra Minor Healing Draughts') addItem(id, generateItem('minor-potion', 'common'), 2, kit);
    if (origin.perk === 'Start with Iron Ore x2') addItem(id, generateItem('iron-ore', 'common'), 2, kit);
    if (background.id === 'hunter-initiate') addItem(id, generateItem('hunter-tag', 'common'), 1, kit);
    });
  } catch (error) {
    // Two players claiming the same name at once: the unique index decides the
    // winner, and the loser hears the same refusal as any other taken name.
    if (isUniqueViolation(error)) {
      throw new HttpError(409, 'That name is already taken by another legend.', 'name_taken');
    }
    throw error;
  }

  const row = one<CharacterRow>('SELECT * FROM characters WHERE id = ?', id)!;
  const created = characterFromRow(row);
  const bonuses = loadItemBonuses(id);
  const finalStats = deriveStats(created, bonuses, 0, null, speciesPercent(created.species));
  created.power = finalStats.power;
  run('UPDATE characters SET power = ? WHERE id = ?', created.power, id);
  return created;
}

function labelFor(key: string): string {
  const labels: Record<string, string> = {
    str: 'Strength',
    dex: 'Dexterity',
    agi: 'Agility',
    vit: 'Vitality',
    int: 'Intelligence',
    wis: 'Wisdom',
    per: 'Perception',
    cha: 'Charisma',
    wil: 'Willpower',
    end: 'Endurance',
  };
  return labels[key] ?? key;
}
