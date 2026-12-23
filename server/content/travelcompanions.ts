/**
 * Travel companions: earned mounts that ease the road and nothing else.
 *
 * Each entry is tied to an existing world and earns through an existing path:
 * a claimed quest or a boss felled in the encounter ledger. None is sold for
 * gold or real money, and none carries a combat, experience, gold or loot
 * bonus. The only effect is a stated stamina discount on travel after
 * Wayfarer. Ids and names stay distinct from the cosmetic mount catalog, which
 * remains appearance-only and account-wide.
 */
import { BOSS_BY_ID } from './enemies.ts';
import { COSMETICS } from './cosmetics.ts';
import { QUESTS } from './quests.ts';
import { WORLD_BY_ID } from './worlds.ts';

export type TravelCompanionUnlock =
  | { kind: 'quest'; questId: string }
  | { kind: 'boss'; bossId: string };

export interface TravelCompanionDef {
  id: string;
  name: string;
  species: string;
  worldId: string;
  description: string;
  /** Whole percent cut from the quoted cost after Wayfarer. Never free. */
  staminaDiscountPct: number;
  /** An existing client glyph alias used when no art file exists. */
  glyph: string;
  unlock: TravelCompanionUnlock;
  /** The printed requirement shown on every locked card and refusal. */
  condition: string;
}

/** The one plain statement of the travel price order and rounding. */
export const TRAVEL_STAMINA_RULE =
  'Travel stamina starts from destination danger. Wayfarer halves it, rounded down, minimum 1. Then the active travel companion cuts that price by its printed percentage, rounded down, minimum 1.';

export const TRAVEL_COMPANIONS: TravelCompanionDef[] = [
  {
    id: 'mossback',
    name: 'Mossback',
    species: 'Garden Tortoise',
    worldId: 'verdant-frontier',
    description: 'A patient garden tortoise from the Rootmother grove. It makes the hedge roads shorter.',
    staminaDiscountPct: 25,
    glyph: 'beast',
    unlock: { kind: 'quest', questId: 'rootmother-rite' },
    condition: 'Finish The Rootmother Rite in the Verdant Frontier.',
  },
  {
    id: 'soot-pacer',
    name: 'Soot Pacer',
    species: 'Ash Pacer',
    worldId: 'ashen-crown',
    description: "An ash pacer that knows Cinderfall's roads by heart. It makes a hard road shorter.",
    staminaDiscountPct: 30,
    glyph: 'step',
    unlock: { kind: 'boss', bossId: 'the-ashen-king' },
    condition: 'Defeat The Ashen King in Ashen Crown.',
  },
  {
    id: 'mist-elk',
    name: 'Mist Elk',
    species: 'Mist Elk',
    worldId: 'chakra-vale',
    description: 'A pale elk from Mistfall Gorge that steps through fog. It keeps a steady pace.',
    staminaDiscountPct: 35,
    glyph: 'beast',
    unlock: { kind: 'quest', questId: 'serpent-shrine' },
    condition: 'Finish What the Shrine Keeps in Chakra Vale.',
  },
  {
    id: 'rail-hound',
    name: 'Rail Hound',
    species: 'Rail Hound',
    worldId: 'aegis-metro',
    description: 'A brass-limbed metro hound that knows every service stair in Aegis.',
    staminaDiscountPct: 40,
    glyph: 'beast',
    unlock: { kind: 'boss', bossId: 'skyline-harbinger' },
    condition: 'Defeat The Skyline Harbinger in Aegis Metropolitan.',
  },
  {
    id: 'lantern-heron',
    name: 'Lantern Heron',
    species: 'Lantern Heron',
    worldId: 'lantern-court',
    description: 'A folded-paper heron from Paper Ward. It walks ahead without hurry.',
    staminaDiscountPct: 50,
    glyph: 'step',
    unlock: { kind: 'quest', questId: 'paper-cull' },
    condition: 'Finish Paper Cull in Lantern Court.',
  },
];

export const TRAVEL_COMPANION_BY_ID = new Map(TRAVEL_COMPANIONS.map((entry) => [entry.id, entry]));

export function travelCompanionContentErrors(): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const mountIds = new Set(COSMETICS.filter((entry) => entry.slot === 'mount').map((entry) => entry.id));
  const mountNames = new Set(COSMETICS.filter((entry) => entry.slot === 'mount').map((entry) => entry.name));
  if (TRAVEL_COMPANIONS.length < 4 || TRAVEL_COMPANIONS.length > 6) {
    errors.push('Travel companions must number 4 to 6');
  }
  for (const def of TRAVEL_COMPANIONS) {
    if (ids.has(def.id)) errors.push(`Travel companion ${def.id} is defined twice`);
    ids.add(def.id);
    if (!/^[a-z0-9-]+$/.test(def.id)) errors.push(`Travel companion ${def.id} has an invalid id`);
    if (mountIds.has(def.id)) errors.push(`Travel companion ${def.id} reuses a cosmetic mount id`);
    if (names.has(def.name)) errors.push(`Travel companion name ${def.name} is reused`);
    names.add(def.name);
    if (mountNames.has(def.name)) errors.push(`Travel companion ${def.name} reuses a cosmetic mount name`);
    if (def.name.trim().length < 2 || def.name.length > 40) {
      errors.push(`Travel companion ${def.id} needs a name of 2 to 40 characters`);
    }
    if (def.species.trim().length < 2 || def.species.length > 40) {
      errors.push(`Travel companion ${def.id} needs a species of 2 to 40 characters`);
    }
    if (!WORLD_BY_ID.has(def.worldId)) {
      errors.push(`Travel companion ${def.id} names unknown world ${def.worldId}`);
    }
    if (def.description.trim().length < 10 || def.description.length > 220) {
      errors.push(`Travel companion ${def.id} needs a description of 10 to 220 characters`);
    }
    if (!Number.isInteger(def.staminaDiscountPct) || def.staminaDiscountPct < 1 || def.staminaDiscountPct > 90) {
      errors.push(`Travel companion ${def.id} needs a whole discount from 1 to 90 percent`);
    }
    if (!def.glyph || def.glyph.length > 24) errors.push(`Travel companion ${def.id} needs a glyph`);
    if (def.condition.trim().length < 4 || def.condition.length > 120) {
      errors.push(`Travel companion ${def.id} needs a short printed condition`);
    }
    const unlock = def.unlock;
    if (unlock.kind === 'quest') {
      const quest = QUESTS.find((entry) => entry.id === unlock.questId);
      if (!quest) errors.push(`Travel companion ${def.id} names unknown quest ${unlock.questId}`);
      else if (!def.condition.includes(quest.name)) {
        errors.push(`Travel companion ${def.id} condition must name the quest ${quest.name}`);
      }
    } else if (unlock.kind === 'boss') {
      const boss = BOSS_BY_ID.get(unlock.bossId);
      if (!boss) errors.push(`Travel companion ${def.id} names unknown boss ${unlock.bossId}`);
      else if (!def.condition.includes(boss.name)) {
        errors.push(`Travel companion ${def.id} condition must name the boss ${boss.name}`);
      }
    } else {
      errors.push(`Travel companion ${def.id} has an unknown unlock`);
    }
  }
  return errors;
}
