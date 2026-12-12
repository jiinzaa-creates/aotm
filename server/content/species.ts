/** Species, origins, backgrounds, and the server-side "fate" rolls. */
import type { Attributes, BackgroundDef, SpeciesDef, Tree } from '../core.ts';
import { ATTR_KEYS, ATTR_LABELS } from '../core.ts';

export const SPECIES: SpeciesDef[] = [
  {
    id: 'human',
    name: 'Human',
    description: 'Unremarkable in every statistic, which is exactly why the multiverse underestimated them.',
    modifiers: { str: 1, dex: 1, agi: 1, vit: 1, int: 1, wis: 1, per: 1, cha: 2, wil: 1, end: 1 },
    // The baseline people: a small slice of everything.
    percentBonus: { str: 0.02, dex: 0.02, agi: 0.02, vit: 0.02, int: 0.02, wis: 0.02, per: 0.02, cha: 0.02, wil: 0.02, end: 0.02 },
    trait: {
      name: 'Adaptive Will',
      description: '+2 Charisma and +1 Willpower: humans talk their way into places gods cannot enter.',
      effect: { cha: 2, wil: 1 },
    },
    affinity: 'martial',
    palette: ['#c8d4e6', '#5d7fa8'],
    baseArt: 'bases/human.png',
    // The baseline body: no wings, no horns, nothing to draw over the base.
  },
  {
    id: 'vaelin',
    name: 'Vaelin',
    description: 'A warrior species from a shattered star. Their blood remembers dying, and refuses the memory.',
    modifiers: { str: 3, agi: 2, vit: 2, int: -1, cha: -1 },
    percentBonus: { str: 0.08, vit: 0.05, agi: 0.03, int: -0.03 },
    trait: {
      name: 'War Blood',
      description: '+3 Strength, +2 Vitality. Vaelin grow stronger the longer a fight lasts.',
      effect: { str: 3, vit: 2 },
    },
    affinity: 'ki',
    palette: ['#ffcf7a', '#b4442a'],
    baseArt: 'bases/vaelin.png',
    // War Blood shows on the skin: gold and red paint in the Vaelin palette.
    features: [{ id: 'war-markings', label: 'War markings', art: 'features/vaelin-war-markings.png', layer: 'body' }],
  },
  {
    id: 'veyra',
    name: 'Veyra',
    description: 'Grey-skinned psions from a world of dim gravity. They find thoughts louder than voices.',
    modifiers: { int: 3, wis: 2, per: 2, agi: 1, str: -2 },
    percentBonus: { int: 0.08, per: 0.05, wis: 0.03, str: -0.03 },
    trait: {
      name: 'Open Mind',
      description: '+3 Intelligence, +2 Perception. Veyra sense intentions before movements.',
      effect: { int: 3, per: 2 },
    },
    affinity: 'arcane',
    palette: ['#b6a7ff', '#4a3c8c'],
    baseArt: 'bases/veyra.png',
    // Psions carry loose thought: violet wisps that drift around the head.
    features: [{ id: 'mind-wisps', label: 'Mind wisps', art: 'features/veyra-mind-wisps.png', layer: 'front' }],
  },
  {
    id: 'demonborn',
    name: 'Demonborn',
    description: 'Born of hellfire and inheritance disputes. Their hearts burn a little hotter than healthy.',
    modifiers: { str: 3, vit: 3, wil: 2, cha: -1 },
    percentBonus: { str: 0.08, vit: 0.05, wil: 0.03, cha: -0.03 },
    trait: {
      name: 'Infernal Frame',
      description: '+3 Strength, +3 Vitality. Demonborn resist burning ground and bad bargains.',
      effect: { str: 3, vit: 3 },
    },
    affinity: 'cursed',
    palette: ['#ff7a5c', '#6b1220'],
    // Data only: horns sit on the base silhouette, the tail hangs behind it.
    features: [
      { id: 'horns', label: 'Horns', layer: 'body' },
      { id: 'tail', label: 'Tail', layer: 'behind' },
    ],
  },
  {
    id: 'seraphim',
    name: 'Seraphim',
    description: 'Wings folded into a human silhouette. Exiled from a bureaucracy too holy to admit error.',
    modifiers: { wil: 3, wis: 2, vit: 2, cha: 2, str: -1 },
    percentBonus: { wil: 0.08, wis: 0.05, cha: 0.03, str: -0.03 },
    trait: {
      name: 'Unfallen',
      description: '+3 Willpower, +2 Wisdom. Their minds are difficult doors to break.',
      effect: { wil: 3, wis: 2 },
    },
    affinity: 'divine',
    palette: ['#ffe9a8', '#7b6a2a'],
    features: [{ id: 'wings', label: 'Wings', layer: 'behind' }],
  },
  {
    id: 'nightblood',
    name: 'Nightblood',
    description: 'Vampiric nobility with impeccable manners and a dietary problem.',
    modifiers: { agi: 3, per: 3, cha: 1, vit: -1 },
    percentBonus: { agi: 0.08, per: 0.05, cha: 0.03, vit: -0.03 },
    trait: {
      name: 'Predator Sense',
      description: '+3 Agility, +3 Perception. Nightblood find the throat in any formation.',
      effect: { agi: 3, per: 3 },
    },
    affinity: 'cursed',
    palette: ['#ff5b8a', '#3a0a1c'],
    features: [
      { id: 'fangs', label: 'Fangs', layer: 'body' },
      { id: 'crimson-aura', label: 'Crimson aura', layer: 'front' },
    ],
  },
  {
    id: 'moonhowl',
    name: 'Moonhowl',
    description: 'Werekin who kept the strength and lost the curse — mostly. Still not invited to quiet dinners.',
    modifiers: { str: 4, end: 3, vit: 2, int: -2 },
    percentBonus: { str: 0.08, end: 0.05, vit: 0.03, int: -0.03 },
    trait: {
      name: 'Tireless Hide',
      description: '+4 Strength, +3 Endurance. They run all night and hit like a door falling.',
      effect: { str: 4, end: 3 },
    },
    affinity: 'martial',
    palette: ['#a8c4a0', '#3b4a34'],
    features: [
      { id: 'fur', label: 'Fur', layer: 'body' },
      { id: 'ears', label: 'Ears', layer: 'body' },
    ],
  },
  {
    id: 'sylvan',
    name: 'Sylvan',
    description: 'Long-lived archers of a forest that has opinions. Precise, patient, and mildly condescending.',
    modifiers: { dex: 3, per: 3, agi: 2, vit: -2 },
    percentBonus: { dex: 0.08, per: 0.05, agi: 0.03, vit: -0.03 },
    trait: {
      name: 'Keen Sight',
      description: '+3 Dexterity, +3 Perception. Sylvan hit what they aim at, from absurd distances.',
      effect: { dex: 3, per: 3 },
    },
    affinity: 'martial',
    palette: ['#b9e58a', '#2f5a2a'],
    features: [
      { id: 'leaf-crown', label: 'Leaf crown', layer: 'body' },
      { id: 'vine-markings', label: 'Vine markings', layer: 'body' },
    ],
  },
  {
    id: 'deepstone',
    name: 'Deepstone',
    description: 'Dwarven engineers of a mountain that was actually a buried god. They consider this a minor detail.',
    modifiers: { vit: 4, end: 3, str: 2, int: 1, agi: -2 },
    percentBonus: { vit: 0.08, end: 0.05, str: 0.03, agi: -0.03 },
    trait: {
      name: 'Furnace Born',
      description: '+4 Vitality, +3 Endurance. Heat, pressure and blunt trauma are hobbies.',
      effect: { vit: 4, end: 3 },
    },
    affinity: 'tech',
    palette: ['#ffb27a', '#5a3418'],
    // The one species whose base body proportions differ from the rest.
    features: [{ id: 'stocky-frame', label: 'Stocky frame', layer: 'body' }],
  },
  {
    id: 'beastkin',
    name: 'Beastkin',
    description: 'Furred, feathered, scaled — a hundred peoples who all agree the multiverse smells terrible.',
    modifiers: { dex: 3, agi: 3, per: 2, int: -1 },
    percentBonus: { agi: 0.08, dex: 0.05, per: 0.03, int: -0.03 },
    trait: {
      name: 'Wild Reflex',
      description: '+3 Agility, +3 Dexterity. Danger arrives as a smell, a quarter second early.',
      effect: { agi: 3, dex: 3 },
    },
    affinity: 'ki',
    palette: ['#ffd9a0', '#7a4b22'],
    features: [
      { id: 'ears', label: 'Ears', layer: 'body' },
      { id: 'tail', label: 'Tail', layer: 'behind' },
    ],
  },
  {
    id: 'synthetic',
    name: 'Synthetic',
    description: 'Built, then left running. Nobody recorded the purpose, so they chose one.',
    modifiers: { int: 4, per: 2, end: 2, cha: -2, wis: -1 },
    percentBonus: { int: 0.08, per: 0.05, end: 0.03, cha: -0.03 },
    trait: {
      name: 'Cold Logic',
      description: '+4 Intelligence, +2 Perception. Fear is a subroutine they edited out.',
      effect: { int: 4, per: 2 },
    },
    affinity: 'tech',
    palette: ['#8ff0ff', '#1d3a52'],
    features: [
      { id: 'plating', label: 'Plating', layer: 'body' },
      { id: 'optic-glow', label: 'Optic glow', layer: 'front' },
    ],
  },
  {
    id: 'revenant',
    name: 'Revenant',
    description: 'Died with unfinished business and a strong opinion about the afterlife.',
    modifiers: { wil: 4, vit: 3, per: 1, cha: -3 },
    percentBonus: { wil: 0.08, vit: 0.05, per: 0.03, cha: -0.03 },
    trait: {
      name: 'Deathless Will',
      description: '+4 Willpower, +3 Vitality. Pain reports are filed and ignored.',
      effect: { wil: 4, vit: 3 },
    },
    affinity: 'cursed',
    palette: ['#a7ffd8', '#17352c'],
    features: [
      { id: 'death-glow', label: 'Death glow', layer: 'front' },
      { id: 'tattered-wisps', label: 'Tattered wisps', layer: 'behind' },
    ],
  },
  {
    id: 'umbral',
    name: 'Umbral Spirit',
    description: 'A shadow that got tired of standing behind someone and walked off.',
    modifiers: { agi: 4, per: 3, wil: 2, str: -2 },
    percentBonus: { agi: 0.08, per: 0.05, wil: 0.03, str: -0.03 },
    trait: {
      name: 'Between Spaces',
      description: '+4 Agility, +3 Perception. Hard to hit, harder to find.',
      effect: { agi: 4, per: 3 },
    },
    affinity: 'cursed',
    palette: ['#c9a6ff', '#2a1640'],
    features: [{ id: 'shadow-wisps', label: 'Shadow wisps', layer: 'front' }],
  },
  {
    id: 'celestial',
    name: 'Celestial',
    description: 'Starlight given a body, then given chores. Their divine paperwork is legendary.',
    modifiers: { wil: 3, wis: 3, vit: 2, cha: 2, str: -2 },
    percentBonus: { wis: 0.08, wil: 0.05, cha: 0.03, str: -0.03 },
    trait: {
      name: 'Star Authority',
      description: '+3 Wisdom, +3 Willpower. Cosmic energy answers them more politely.',
      effect: { wis: 3, wil: 3 },
    },
    affinity: 'divine',
    palette: ['#ffe066', '#3b2d7a'],
    features: [
      { id: 'halo', label: 'Halo', layer: 'front' },
      { id: 'star-motes', label: 'Star motes', layer: 'front' },
    ],
  },
];

export const SPECIES_BY_ID = new Map(SPECIES.map((s) => [s.id, s]));

/** A percent bonus must stay small: five percent back, ten percent up. */
export const PERCENT_BONUS_MIN = -0.05;
export const PERCENT_BONUS_MAX = 0.1;
/** Every species but the human baseline spends the same points on its gifts. */
export const PERCENT_BONUS_BUDGET = 0.16;

/** The percent bonus a character's species brings, or an empty one. */
export function speciesPercent(speciesId: string): Partial<Attributes> {
  return SPECIES_BY_ID.get(speciesId)?.percentBonus ?? {};
}

/**
 * The one line every surface shows for a species: biggest gift first, then the
 * weakness, with a true minus sign. A species that raises every attribute the
 * same amount is said in one clause rather than ten.
 */
export function speciesPercentLine(percent: Partial<Attributes> | null | undefined): string {
  if (!percent) return '';
  const entries = ATTR_KEYS.map((key) => [key, percent[key] ?? 0] as const)
    .filter(([, value]) => value !== 0)
    .sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return '';
  const first = entries[0]![1];
  if (entries.length === ATTR_KEYS.length && entries.every(([, value]) => value === first)) {
    return `${first > 0 ? '+' : '−'}${Math.abs(Math.round(first * 100))}% to all attributes`;
  }
  return entries
    .map(([key, value]) => `${value > 0 ? '+' : '−'}${Math.abs(Math.round(value * 100))}% ${ATTR_LABELS[key]}`)
    .join(' · ');
}

/**
 * Boot checks for the born strength of every species: real attribute keys,
 * small fractions, and the same budget everywhere but the human baseline.
 */
export function speciesPercentErrors(): string[] {
  const errors: string[] = [];
  for (const species of SPECIES) {
    const percent = species.percentBonus ?? {};
    const keys = Object.keys(percent);
    if (keys.length === 0) {
      errors.push(`Species ${species.id} has no percent bonus.`);
      continue;
    }
    for (const key of keys) {
      if (!(ATTR_KEYS as string[]).includes(key)) {
        errors.push(`Species ${species.id} percent bonus names unknown attribute ${key}.`);
        continue;
      }
      const value = percent[key as keyof Attributes]!;
      if (!Number.isFinite(value) || value < PERCENT_BONUS_MIN || value > PERCENT_BONUS_MAX) {
        errors.push(
          `Species ${species.id} percent bonus for ${key} is outside ${PERCENT_BONUS_MIN} to ${PERCENT_BONUS_MAX}: ${String(value)}.`,
        );
      }
    }
    if (species.id === 'human') {
      if (!ATTR_KEYS.every((key) => (percent[key] ?? 0) > 0)) {
        errors.push('Species human must carry a positive percent bonus in every attribute.');
      }
      continue;
    }
    const positives = ATTR_KEYS.filter((key) => (percent[key] ?? 0) > 0);
    const negatives = ATTR_KEYS.filter((key) => (percent[key] ?? 0) < 0);
    if (positives.length !== 3 || negatives.length !== 1) {
      errors.push(
        `Species ${species.id} needs exactly three positive percent bonuses and one negative; saw ${positives.length} and ${negatives.length}.`,
      );
    }
    const budget = Number(positives.reduce((sum, key) => sum + (percent[key] ?? 0), 0).toFixed(4));
    if (budget !== PERCENT_BONUS_BUDGET) {
      errors.push(`Species ${species.id} positive percent budget is ${budget}, not ${PERCENT_BONUS_BUDGET}.`);
    }
  }
  return errors;
}

const AVATAR_ART_PATH = /^[a-z0-9-]+\/[a-z0-9-]+\.png$/;
const FEATURE_LAYERS = new Set(['behind', 'body', 'front']);

/**
 * Boot checks for species art: a base or feature path must stay inside
 * `web/public/art/avatar/`, a feature id must be unique inside its species, and
 * a layer must be one of the three the compositor knows. Missing files are
 * allowed — the card falls back to the sigil — so nothing here requires art.
 */
export function speciesFeatureErrors(): string[] {
  const errors: string[] = [];
  for (const species of SPECIES) {
    if (species.baseArt && !AVATAR_ART_PATH.test(species.baseArt)) {
      errors.push(`Species ${species.id} has a base art path outside the avatar tree: ${species.baseArt}`);
    }
    const seen = new Set<string>();
    for (const feature of species.features ?? []) {
      if (seen.has(feature.id)) {
        errors.push(`Species ${species.id} lists the feature ${feature.id} twice`);
      }
      seen.add(feature.id);
      if (!FEATURE_LAYERS.has(feature.layer)) {
        errors.push(`Species ${species.id} feature ${feature.id} has unknown layer ${String(feature.layer)}`);
      }
      if (feature.art && !AVATAR_ART_PATH.test(feature.art)) {
        errors.push(
          `Species ${species.id} feature ${feature.id} has an art path outside the avatar tree: ${feature.art}`,
        );
      }
    }
  }
  return errors;
}

export const BACKGROUNDS: BackgroundDef[] = [
  {
    id: 'street-orphan',
    name: 'Street Orphan',
    description: 'Raised by alleys. You learned to fight before you learned to read.',
    modifiers: { agi: 2, end: 1, per: 1 },
    gold: 30,
    ability: 'iron-fist',
    itemTemplate: 'scrap-sword',
  },
  {
    id: 'war-orphan',
    name: 'War Orphan',
    description: 'The war ended. Nobody told your reflexes.',
    modifiers: { str: 2, wil: 1, end: 1 },
    gold: 25,
    ability: 'cursed-slash',
    itemTemplate: 'hunter-knife',
  },
  {
    id: 'academy-prodigy',
    name: 'Academy Prodigy',
    description: 'Best in your year, which means the multiverse will now grade you harder.',
    modifiers: { int: 2, wis: 1, per: 1 },
    gold: 50,
    ability: 'emberbolt',
    itemTemplate: 'apprentice-staff',
  },
  {
    id: 'cultivator',
    name: 'Mountain Cultivator',
    description: 'Twelve years of breathing exercises. You can now punch a rock in half.',
    modifiers: { wil: 2, vit: 1, end: 1 },
    gold: 20,
    ability: 'ki-blast',
    itemTemplate: 'iron-gauntlet',
  },
  {
    id: 'hunter-initiate',
    name: 'Hunter Initiate',
    description: 'Licensed, barely. Your quota is already overdue.',
    modifiers: { per: 2, dex: 1, agi: 1 },
    gold: 40,
    ability: 'pulse-shot',
    itemTemplate: 'pulse-pistol',
  },
  {
    id: 'temple-ward',
    name: 'Temple Ward',
    description: 'The temple raised you. Then the temple burned. You remember the songs.',
    modifiers: { wis: 2, cha: 2 },
    gold: 35,
    ability: 'radiant-mend',
    itemTemplate: 'copper-band',
  },
  {
    id: 'arena-champion',
    name: 'Arena Champion',
    description: 'Undefeated in a ring nobody outside the district has heard of.',
    modifiers: { str: 2, vit: 1, cha: 1 },
    gold: 60,
    ability: 'crushing-blow',
    itemTemplate: 'bamboo-spear',
  },
  {
    id: 'void-touched',
    name: 'Void Touched',
    description: 'Something on the other side looked back. You kept the eye.',
    modifiers: { wil: 2, int: 1, per: 1 },
    gold: 15,
    ability: 'frost-lance',
    itemTemplate: 'aether-pendant',
  },
];

export const BACKGROUNDS_BY_ID = new Map(BACKGROUNDS.map((b) => [b.id, b]));

export interface OriginDef {
  id: string;
  name: string;
  description: string;
  perk: string;
  gold: number;
}

export const ORIGINS: OriginDef[] = [
  {
    id: 'crossroads',
    name: 'The Crossroads',
    description: 'You were already here when the doors opened. Nothing about you surprises this place.',
    perk: '+40 starting gold, safe harbour',
    gold: 40,
  },
  {
    id: 'verdant-frontier',
    name: 'Verdant Frontier',
    description: 'A hedge-country farmstead with a monster problem and no militia.',
    perk: 'Start with a healing potion',
    gold: 20,
  },
  {
    id: 'ashen-crown',
    name: 'Ashen Crown',
    description: 'A kingdom of cinders. You were born under the ash and stayed warm.',
    perk: '+1 Endurance',
    gold: 20,
  },
  {
    id: 'chakra-vale',
    name: 'Chakra Vale',
    description: 'A hidden village of shinobi where childhood is a curriculum.',
    perk: '+1 Agility',
    gold: 25,
  },
  {
    id: 'aegis-metro',
    name: 'Aegis Metropolitan',
    description: 'A city with heroes on billboards and villains in the subway.',
    perk: '+1 Charisma',
    gold: 35,
  },
  {
    id: 'ironhold-reach',
    name: 'Ironhold Reach',
    description: 'A frontier station bolted to a dying star. Everyone here is an engineer or a thief.',
    perk: 'Start with Iron Ore x2',
    gold: 30,
  },
  {
    id: 'ninefold-peaks',
    name: 'Ninefold Peaks',
    description: 'You climbed further than the sect expected. They noticed.',
    perk: '+1 Willpower',
    gold: 25,
  },
  {
    id: 'lantern-court',
    name: 'Lantern Court',
    description: 'A court of spirits that keeps its promises exactly as written.',
    perk: '+1 Wisdom',
    gold: 25,
  },
  {
    id: 'hollow-moon',
    name: 'Hollow Moon',
    description: 'You grew up under a moon with a hole in it, and learned to read the schedule of what comes down.',
    perk: '+1 Perception',
    gold: 40,
  },
  {
    id: 'null-expanse',
    name: 'Null Expanse',
    description: 'You survived a place with no up, no down, and no witnesses.',
    perk: '+1 Perception',
    gold: 10,
  },
  {
    id: 'throne-eternity',
    name: 'Throne of Eternity',
    description: 'You were raised in the last room of the multiverse, where patience is the only inheritance.',
    perk: '+1 Willpower',
    gold: 50,
  },
  {
    id: 'glass-coast',
    name: 'The Glass Coast',
    description: 'You grew up where the shore remembers every light, and learned early which ones were yours.',
    perk: '+1 Perception',
    gold: 25,
  },
  {
    id: 'bell-orchard',
    name: 'The Bell Orchard',
    description: 'You grew up where the fruit rings when it is looked at, and learned to prune by ear.',
    perk: '+1 Endurance',
    gold: 25,
  },
];

export const ORIGINS_BY_ID = new Map(ORIGINS.map((o) => [o.id, o]));

/* --------------------------------------------------------------- fate ----- */

export interface TalentDef {
  id: string;
  name: string;
  description: string;
  xpMultiplier: number;
  weight: number;
}

export const TALENTS: TalentDef[] = [
  {
    id: 'steady',
    name: 'Steady Hand',
    description: 'You learn at a normal pace. Reliability is underrated.',
    xpMultiplier: 1,
    weight: 55,
  },
  {
    id: 'gifted',
    name: 'Gifted',
    description: 'Training sticks faster for you than for most. +10% experience.',
    xpMultiplier: 1.1,
    weight: 26,
  },
  {
    id: 'prodigy',
    name: 'Prodigy',
    description: 'Techniques click into place. +25% experience.',
    xpMultiplier: 1.25,
    weight: 12,
  },
  {
    id: 'anomaly',
    name: 'Multiversal Anomaly',
    description: 'Reality keeps offering you shortcuts. +40% experience.',
    xpMultiplier: 1.4,
    weight: 5,
  },
  {
    id: 'chosen',
    name: 'Chosen of the Collapse',
    description: 'Something enormous is keeping notes on you. +60% experience.',
    xpMultiplier: 1.6,
    weight: 2,
  },
];

export interface PhysiqueDef {
  id: string;
  name: string;
  description: string;
  bonus: Partial<Attributes>;
  weight: number;
}

export const PHYSIQUES: PhysiqueDef[] = [
  { id: 'ordinary', name: 'Ordinary Frame', description: 'A body that does what it is told.', bonus: {}, weight: 52 },
  {
    id: 'ironbody',
    name: 'Iron Body',
    description: 'Bones like rebar. +2 Vitality, +2 Endurance.',
    bonus: { vit: 2, end: 2 },
    weight: 20,
  },
  {
    id: 'swiftsoul',
    name: 'Swift Soul',
    description: 'Motion comes before thought. +2 Agility, +1 Dexterity.',
    bonus: { agi: 2, dex: 1 },
    weight: 18,
  },
  {
    id: 'starbone',
    name: 'Star Bone Marrow',
    description: 'Your skeleton hums faintly. +1 Intelligence, +1 Wisdom, +1 Willpower.',
    bonus: { int: 1, wis: 1, wil: 1 },
    weight: 7,
  },
  {
    id: 'perfect',
    name: 'Perfect Vessel',
    description: 'A body built to hold too much power. +2 in three attributes.',
    bonus: { str: 2, vit: 2, wil: 2 },
    weight: 2.5,
  },
  {
    id: 'unbound',
    name: 'Unbound Physique',
    description: 'No ceiling, no limiter. +1 to every attribute.',
    bonus: { str: 1, dex: 1, agi: 1, vit: 1, int: 1, wis: 1, per: 1, cha: 1, wil: 1, end: 1 },
    weight: 0.5,
  },
];

export interface BloodlineDef {
  id: string;
  name: string;
  description: string;
  bonus: Partial<Attributes>;
  luck: number;
  weight: number;
}

export const BLOODLINES: BloodlineDef[] = [
  {
    id: 'none',
    name: 'No Notable Lineage',
    description: 'You are the first of your line to matter. That is its own kind of rare.',
    bonus: {},
    luck: 0,
    weight: 48,
  },
  {
    id: 'dragonblood',
    name: 'Dragonblooded',
    description: 'A distant wyrm in the family tree. +2 Strength, +1 Charisma.',
    bonus: { str: 2, cha: 1 },
    luck: 0.02,
    weight: 20,
  },
  {
    id: 'voidseer',
    name: 'Void Seer',
    description: 'You see the seams of reality. +2 Perception, +1 Wisdom.',
    bonus: { per: 2, wis: 1 },
    luck: 0.03,
    weight: 16,
  },
  {
    id: 'phoenix',
    name: 'Phoenix Ash',
    description: 'You have died before and objected. +2 Vitality, +1 Willpower.',
    bonus: { vit: 2, wil: 1 },
    luck: 0.04,
    weight: 10,
  },
  {
    id: 'chronos',
    name: 'Chronos Aptitude',
    description: 'Time is slightly more forgiving to you. +1 Agility, +1 Perception, +1 Intelligence.',
    bonus: { agi: 1, per: 1, int: 1 },
    luck: 0.06,
    weight: 4.5,
  },
  {
    id: 'primordial',
    name: 'Primordial Inheritor',
    description: 'Something older than the worlds left you its keys. +2 to four attributes, better loot luck.',
    bonus: { str: 2, vit: 2, wis: 2, wil: 2 },
    luck: 0.12,
    weight: 1.5,
  },
];

export const TREES: Tree[] = ['martial', 'ki', 'arcane', 'cursed', 'divine', 'tech'];
