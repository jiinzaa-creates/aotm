/**
 * Factions, ranks and reputation thresholds.
 *
 * Every rank keeps its word: each one carries either a merchant discount or one
 * structured effect (title, toll waiver, experience bonus, or honour). The perk
 * line is prose, but for an honour rank the prose is the effect's own text, so a
 * rank can never promise more than the game does.
 */
import type { FactionDef } from '../core.ts';
import { WORLD_BY_ID } from './worlds.ts';

export const FACTIONS: FactionDef[] = [
  {
    id: 'wardens-of-the-hedge',
    name: 'Wardens of the Hedge',
    alignment: 'order',
    description: 'Frontier militia and hedge-wardens. They hold a wall that grows at night and take the job seriously.',
    color: '#8fdc8a',
    rivals: ['ashen-covenant'],
    ranks: [
      {
        name: 'Volunteer',
        rep: 0,
        perk: 'The hedge knows your face when you walk it.',
        effect: { kind: 'honour', text: 'The hedge knows your face when you walk it.' },
      },
      { name: 'Deputy', rep: 100, perk: 'Warden merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Warden',
        rep: 300,
        perk: 'The healers keep a cot for you at every frontier town.',
        effect: { kind: 'honour', text: 'The healers keep a cot for you at every frontier town.' },
      },
      {
        name: 'Captain',
        rep: 800,
        perk: 'The trainers stand a little straighter when you pass.',
        effect: { kind: 'honour', text: 'The trainers stand a little straighter when you pass.' },
      },
      {
        name: 'Hedge Marshal',
        rep: 2000,
        perk: 'Title: Marshal of the Thornwall.',
        effect: { kind: 'title', title: 'Marshal of the Thornwall' },
      },
    ],
  },
  {
    id: 'ashen-covenant',
    name: 'Ashen Covenant',
    alignment: 'chaos',
    description:
      "Those who kept the Ashen King's promise. They believe a kingdom is worth more burned than surrendered.",
    color: '#ff9d6b',
    rivals: ['wardens-of-the-hedge', 'aegis-initiative'],
    ranks: [
      {
        name: 'Ember',
        rep: 0,
        perk: 'The Covenant counts you among its own.',
        effect: { kind: 'honour', text: 'The Covenant counts you among its own.' },
      },
      {
        name: 'Flame',
        rep: 100,
        perk: 'The fire-keepers call you Flame when the pyres are lit.',
        effect: { kind: 'honour', text: 'The fire-keepers call you Flame when the pyres are lit.' },
      },
      { name: 'Pyre', rep: 300, perk: 'Ashen merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Cinder Lord',
        rep: 800,
        perk: 'The war-songs carry your name now.',
        effect: { kind: 'honour', text: 'The war-songs carry your name now.' },
      },
      {
        name: 'Ashen Heir',
        rep: 2000,
        perk: 'Title: Heir to the Ash Throne.',
        effect: { kind: 'title', title: 'Heir to the Ash Throne' },
      },
    ],
  },
  {
    id: 'softpath-vale',
    name: 'Softpath Vale',
    alignment: 'balance',
    description:
      'Shinobi clans that abandoned the assassination trade to guard the shrine roads. Their former employers are still upset.',
    color: '#7bd6c9',
    rivals: [],
    ranks: [
      {
        name: 'Student',
        rep: 0,
        perk: 'The teachers know your step on the boards.',
        effect: { kind: 'honour', text: 'The teachers know your step on the boards.' },
      },
      {
        name: 'Runner',
        rep: 100,
        perk: 'The runners leave markers for you on the mist roads.',
        effect: { kind: 'honour', text: 'The runners leave markers for you on the mist roads.' },
      },
      { name: 'Adept', rep: 300, perk: 'Vale merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Pathmaster',
        rep: 800,
        perk: 'The library keepers bow as you pass.',
        effect: { kind: 'honour', text: 'The library keepers bow as you pass.' },
      },
      {
        name: 'Softpath Master',
        rep: 2000,
        perk: 'Title: Walker of the Quiet Road.',
        effect: { kind: 'title', title: 'Walker of the Quiet Road' },
      },
    ],
  },
  {
    id: 'aegis-initiative',
    name: 'Aegis Initiative',
    alignment: 'order',
    description: 'The licensed hero program of Aegis Metropolitan. Bureaucratic, well-funded, and genuinely trying.',
    color: '#7fb9ff',
    rivals: ['ashen-covenant'],
    ranks: [
      {
        name: 'Applicant',
        rep: 0,
        perk: 'The clerks stamp your file without being asked.',
        effect: { kind: 'honour', text: 'The clerks stamp your file without being asked.' },
      },
      {
        name: 'Provisionally Licensed',
        rep: 100,
        perk: 'The drones blink green when you pass.',
        effect: { kind: 'honour', text: 'The drones blink green when you pass.' },
      },
      { name: 'Licensed Hero', rep: 300, perk: 'Aegis merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Team Lead',
        rep: 800,
        perk: 'The call sign is ready in the ready room.',
        effect: { kind: 'honour', text: 'The call sign is ready in the ready room.' },
      },
      {
        name: 'City Legend',
        rep: 2000,
        perk: 'Title: Licensed for Anything.',
        effect: { kind: 'title', title: 'Licensed for Anything' },
      },
    ],
  },
  {
    id: 'ironhold-syndicate',
    name: 'Ironhold Syndicate',
    alignment: 'balance',
    description: "A miners' union that became a government and is now mostly a shipping company with a navy.",
    color: '#ffb37b',
    rivals: [],
    ranks: [
      {
        name: 'Hauler',
        rep: 0,
        perk: 'The crews make shade for you at noon.',
        effect: { kind: 'honour', text: 'The crews make shade for you at noon.' },
      },
      {
        name: 'Crew',
        rep: 100,
        perk: 'The foremen know your gloves.',
        effect: { kind: 'honour', text: 'The foremen know your gloves.' },
      },
      { name: 'Foreman', rep: 300, perk: 'Syndicate merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Dock Boss',
        rep: 800,
        perk: 'Free portal tolls to Ironhold.',
        effect: { kind: 'toll-waiver', worldId: 'ironhold-reach' },
      },
      {
        name: 'Syndicate Head',
        rep: 2000,
        perk: 'Title: Owner of a Dead Star.',
        effect: { kind: 'title', title: 'Owner of a Dead Star' },
      },
    ],
  },
  {
    id: 'ninefold-order',
    name: 'Ninefold Order',
    alignment: 'balance',
    description: 'The nine schools, nominally united, permanently arguing. Their libraries are worth the arguing.',
    color: '#c4a6ff',
    rivals: [],
    ranks: [
      {
        name: 'Outer Disciple',
        rep: 0,
        perk: 'The lamps are lit when you come up the steps.',
        effect: { kind: 'honour', text: 'The lamps are lit when you come up the steps.' },
      },
      {
        name: 'Inner Disciple',
        rep: 100,
        perk: '+5% experience while in the Ninefold Peaks.',
        effect: { kind: 'xp-bonus', rate: 0.05, worldId: 'ninefold-peaks' },
      },
      { name: 'Elder Disciple', rep: 300, perk: 'Order merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Peak Adept',
        rep: 800,
        perk: 'The vault keepers knock before they enter.',
        effect: { kind: 'honour', text: 'The vault keepers knock before they enter.' },
      },
      {
        name: 'Ninth Voice',
        rep: 2000,
        perk: 'Title: Ninth Answer.',
        effect: { kind: 'title', title: 'Ninth Answer' },
      },
    ],
  },
  {
    id: 'lantern-court-order',
    name: 'Lantern Court',
    alignment: 'order',
    description:
      'The bureaucracy of debt. They keep their promises exactly as written, which is both their virtue and their horror.',
    color: '#ff9ec4',
    rivals: ['void-choir-faction'],
    ranks: [
      {
        name: 'Witness',
        rep: 0,
        perk: 'The archivists keep your ink wet.',
        effect: { kind: 'honour', text: 'The archivists keep your ink wet.' },
      },
      {
        name: 'Signatory',
        rep: 100,
        perk: 'The ledger clerks speak kindly to your name.',
        effect: { kind: 'honour', text: 'The ledger clerks speak kindly to your name.' },
      },
      { name: 'Auditor', rep: 300, perk: 'Court merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Magistrate',
        rep: 800,
        perk: 'The verdicts pause while you read them.',
        effect: { kind: 'honour', text: 'The verdicts pause while you read them.' },
      },
      {
        name: 'Keeper of Debts',
        rep: 2000,
        perk: 'Title: Most Honest Liar.',
        effect: { kind: 'title', title: 'Most Honest Liar' },
      },
    ],
  },
  {
    id: 'void-choir-faction',
    name: 'Void Choir',
    alignment: 'chaos',
    description: 'Those who heard the Expanse and decided it sounded reasonable. They are not evil; they are adjacent.',
    color: '#9d9dff',
    rivals: ['lantern-court-order'],
    ranks: [
      {
        name: 'Listener',
        rep: 0,
        perk: 'The shards hum when you hold them.',
        effect: { kind: 'honour', text: 'The shards hum when you hold them.' },
      },
      {
        name: 'Cantor',
        rep: 100,
        perk: 'You are greeted by name at the door.',
        effect: { kind: 'honour', text: 'You are greeted by name at the door.' },
      },
      { name: 'Chord', rep: 300, perk: 'Choir merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Voice',
        rep: 800,
        perk: 'The verse names only the Voices, and it names you.',
        effect: { kind: 'honour', text: 'The verse names only the Voices, and it names you.' },
      },
      {
        name: 'Unnameable Chorus',
        rep: 2000,
        perk: 'Title: A Sound With No Source.',
        effect: { kind: 'title', title: 'A Sound With No Source' },
      },
    ],
  },
  {
    id: 'light-ledger',
    name: 'The Ledger of Lights',
    alignment: 'balance',
    description:
      'Registrars of everything the coast has kept. They count the lights, name the missing, and hold that a thing recorded is a thing that can be returned.',
    color: '#a8e6ff',
    rivals: [],
    ranks: [
      {
        name: 'Counter',
        rep: 0,
        perk: 'The harbour gives you a fair hand at the counter.',
        effect: { kind: 'honour', text: 'The harbour gives you a fair hand at the counter.' },
      },
      { name: 'Tallykeeper', rep: 100, perk: 'Ledger merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Lightwarden',
        rep: 300,
        perk: 'A bed is kept for you at the Lamp of Hours.',
        effect: { kind: 'honour', text: 'A bed is kept for you at the Lamp of Hours.' },
      },
      {
        name: 'Registrar',
        rep: 800,
        perk: 'The second book opens under your hand.',
        effect: { kind: 'honour', text: 'The second book opens under your hand.' },
      },
      {
        name: 'Keeper of the Second Book',
        rep: 2000,
        perk: 'Title: Keeper of the Second Book.',
        effect: { kind: 'title', title: 'Keeper of the Second Book' },
      },
    ],
  },
  {
    id: 'row-keepers',
    name: 'The Row-Keepers',
    alignment: 'balance',
    description:
      'Pruners, grafters and bell-takers. They walk the rows so the rows do not walk anywhere else, and they hold that a voice kept is a debt kept.',
    color: '#d9b26a',
    rivals: [],
    ranks: [
      {
        name: 'Pruner',
        rep: 0,
        perk: 'The well answers you in copper, and the keepers wish you good morning.',
        effect: { kind: 'honour', text: 'The well answers you in copper, and the keepers wish you good morning.' },
      },
      { name: 'Grafter', rep: 100, perk: 'Orchard merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Bell-Taker',
        rep: 300,
        perk: 'A bed is kept for you in the Orchard Yard.',
        effect: { kind: 'honour', text: 'A bed is kept for you in the Orchard Yard.' },
      },
      {
        name: 'Row-Warden',
        rep: 800,
        perk: 'The vault shelves are dusted before you arrive.',
        effect: { kind: 'honour', text: 'The vault shelves are dusted before you arrive.' },
      },
      {
        name: 'Keeper of the First Row',
        rep: 2000,
        perk: 'Title: Keeper of the First Row.',
        effect: { kind: 'title', title: 'Keeper of the First Row' },
      },
    ],
  },
  {
    id: 'moonfall-shrine',
    name: 'The Moonfall Shrine',
    alignment: 'balance',
    description:
      'The keepers of the shrine beneath the broken moon. They read the schedule of what falls, and they keep the crater warm so nothing else wakes in it.',
    color: '#ff8f8f',
    rivals: [],
    ranks: [
      {
        name: 'Moth-Watcher',
        rep: 0,
        perk: 'The bells answer when you ring them.',
        effect: { kind: 'honour', text: 'The bells answer when you ring them.' },
      },
      { name: 'Water-Bearer', rep: 150, perk: 'Shrine merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Marsh-Warden',
        rep: 400,
        perk: 'A bed is kept for you at Wisteria Road.',
        effect: { kind: 'honour', text: 'A bed is kept for you at Wisteria Road.' },
      },
      {
        name: 'Crater-Keeper',
        rep: 1000,
        perk: 'The oni shelves are swept for you.',
        effect: { kind: 'honour', text: 'The oni shelves are swept for you.' },
      },
      {
        name: 'Keeper of the Moonfall',
        rep: 2500,
        perk: 'Title: Keeper of the Moonfall.',
        effect: { kind: 'title', title: 'Keeper of the Moonfall' },
      },
    ],
  },
  {
    id: 'the-patient-court',
    name: 'The Patient Court',
    alignment: 'balance',
    description:
      'The last court in the multiverse. They have waited longer than the worlds have touched, and they hold that patience is the only inheritance worth passing on.',
    color: '#ffe9a8',
    rivals: [],
    ranks: [
      {
        name: 'Petitioner',
        rep: 0,
        perk: 'The herald knows your name and uses it kindly.',
        effect: { kind: 'honour', text: 'The herald knows your name and uses it kindly.' },
      },
      { name: 'Witness', rep: 200, perk: 'Court merchants sell at 5% off.', merchantDiscount: 0.05 },
      {
        name: 'Attendant',
        rep: 500,
        perk: 'A bed is kept for you at the First Gate.',
        effect: { kind: 'honour', text: 'A bed is kept for you at the First Gate.' },
      },
      {
        name: 'Courtier',
        rep: 1200,
        perk: 'The plinths are polished before you walk the gallery.',
        effect: { kind: 'honour', text: 'The plinths are polished before you walk the gallery.' },
      },
      {
        name: 'Heir Apparent',
        rep: 3000,
        perk: 'Title: Heir Apparent.',
        effect: { kind: 'title', title: 'Heir Apparent' },
      },
    ],
  },
];

export const FACTION_BY_ID = new Map(FACTIONS.map((f) => [f.id, f]));

export const RANK_EFFECT_KINDS = ['title', 'toll-waiver', 'xp-bonus', 'honour'] as const;

/**
 * Every rank carries exactly one thing it does: a merchant discount or one
 * effect. Titles name their perk, rates stay below one, and every named world
 * exists. A broken ladder refuses the boot.
 */
export function factionRankErrors(factions: FactionDef[] = FACTIONS): string[] {
  const errors: string[] = [];
  for (const faction of factions) {
    if (faction.ranks.length !== 5) {
      errors.push(`Faction ${faction.id} has ${faction.ranks.length} ranks, not 5`);
    }
    let previous = -1;
    for (const rank of faction.ranks) {
      const label = `${faction.id} rank ${rank.name}`;
      if (rank.rep <= previous) errors.push(`${label} does not raise the reputation threshold`);
      previous = rank.rep;
      const discounted = rank.merchantDiscount !== undefined;
      const effect = rank.effect;
      if (discounted === Boolean(effect)) {
        errors.push(`${label} must carry a merchant discount or one effect, not both and not neither`);
        continue;
      }
      if (discounted) {
        if (!(rank.merchantDiscount! > 0 && rank.merchantDiscount! < 1)) {
          errors.push(`${label} discount is not a rate below one`);
        }
        continue;
      }
      if (!effect) continue;
      if (!RANK_EFFECT_KINDS.includes(effect.kind)) {
        errors.push(`${label} has unknown effect ${(effect as { kind: string }).kind}`);
        continue;
      }
      if (effect.kind === 'title') {
        if (!effect.title.trim()) errors.push(`${label} has an empty title`);
        else if (!rank.perk.includes(`Title: ${effect.title}.`)) {
          errors.push(`${label} perk does not name the title ${effect.title}`);
        }
      }
      if (effect.kind === 'toll-waiver' || effect.kind === 'xp-bonus') {
        if (!WORLD_BY_ID.has(effect.worldId)) errors.push(`${label} names unknown world ${effect.worldId}`);
      }
      if (effect.kind === 'xp-bonus') {
        if (!(effect.rate > 0 && effect.rate < 1)) errors.push(`${label} experience rate is not a rate below one`);
        else if (!rank.perk.includes(`+${Math.round(effect.rate * 100)}%`)) {
          errors.push(`${label} perk does not name its +${Math.round(effect.rate * 100)}%`);
        }
      }
      if (effect.kind === 'honour' && (!effect.text.trim() || effect.text !== rank.perk)) {
        errors.push(`${label} honour line and perk must be the same sentence`);
      }
    }
  }
  return errors;
}

export function rankForReputation(factionId: string, rep: number): number {
  const faction = FACTION_BY_ID.get(factionId);
  if (!faction) return 0;
  let rank = 0;
  for (let i = 0; i < faction.ranks.length; i++) {
    if (rep >= faction.ranks[i]!.rep) rank = i;
  }
  return rank;
}
