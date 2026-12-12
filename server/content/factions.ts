/** Factions, ranks and reputation thresholds. */
import type { FactionDef } from '../core.ts';

export const FACTIONS: FactionDef[] = [
  {
    id: 'wardens-of-the-hedge',
    name: 'Wardens of the Hedge',
    alignment: 'order',
    description: 'Frontier militia and hedge-wardens. They hold a wall that grows at night and take the job seriously.',
    color: '#8fdc8a',
    rivals: ['ashen-covenant'],
    ranks: [
      { name: 'Volunteer', rep: 0, perk: 'Access to Warden supply caches.' },
      { name: 'Deputy', rep: 100, perk: 'Warden merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Warden', rep: 300, perk: 'Free healing at any frontier town.' },
      { name: 'Captain', rep: 800, perk: 'Warden elite trainers unlock.' },
      { name: 'Hedge Marshal', rep: 2000, perk: 'Title: Marshal of the Thornwall.' },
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
      { name: 'Ember', rep: 0, perk: 'Covenant safehouses open.' },
      { name: 'Flame', rep: 100, perk: 'Fire resistance training.' },
      { name: 'Pyre', rep: 300, perk: 'Ashen merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Cinder Lord', rep: 800, perk: 'Covenant war-doctrines unlock.' },
      { name: 'Ashen Heir', rep: 2000, perk: 'Title: Heir to the Ash Throne.' },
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
      { name: 'Student', rep: 0, perk: 'Vale training grounds open.' },
      { name: 'Runner', rep: 100, perk: 'Mist maps reveal one hidden path per world.' },
      { name: 'Adept', rep: 300, perk: 'Vale merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Pathmaster', rep: 800, perk: 'Vale technique library unlocks.' },
      { name: 'Softpath Master', rep: 2000, perk: 'Title: Walker of the Quiet Road.' },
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
      { name: 'Applicant', rep: 0, perk: 'Aegis equipment requisitions open.' },
      { name: 'Provisionally Licensed', rep: 100, perk: 'Aegis drones ignore you.' },
      { name: 'Licensed Hero', rep: 300, perk: 'Aegis merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Team Lead', rep: 800, perk: 'Aegis rapid-response beacons unlock.' },
      { name: 'City Legend', rep: 2000, perk: 'Title: Licensed for Anything.' },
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
      { name: 'Hauler', rep: 0, perk: 'Salvage bonus on rust flats.' },
      { name: 'Crew', rep: 100, perk: 'Syndicate scrapyards open.' },
      { name: 'Foreman', rep: 300, perk: 'Syndicate merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Dock Boss', rep: 800, perk: 'Free portal tolls to Ironhold.' },
      { name: 'Syndicate Head', rep: 2000, perk: 'Title: Owner of a Dead Star.' },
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
      { name: 'Outer Disciple', rep: 0, perk: 'Order study halls open.' },
      { name: 'Inner Disciple', rep: 100, perk: '+5% experience from cultivation content.' },
      { name: 'Elder Disciple', rep: 300, perk: 'Order merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Peak Adept', rep: 800, perk: 'Order technique vault unlocks.' },
      { name: 'Ninth Voice', rep: 2000, perk: 'Title: Ninth Answer.' },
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
      { name: 'Witness', rep: 0, perk: 'Court archive access.' },
      { name: 'Signatory', rep: 100, perk: 'One debt forgiven per week.' },
      { name: 'Auditor', rep: 300, perk: 'Court merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Magistrate', rep: 800, perk: 'Court verdicts may be contested once.' },
      { name: 'Keeper of Debts', rep: 2000, perk: 'Title: Most Honest Liar.' },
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
      { name: 'Listener', rep: 0, perk: 'Void shards resonate for you.' },
      { name: 'Cantor', rep: 100, perk: 'Gravity shear damage reduced.' },
      { name: 'Chord', rep: 300, perk: 'Choir merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Voice', rep: 800, perk: 'Concept rot immunity out of combat.' },
      { name: 'Unnameable Chorus', rep: 2000, perk: 'Title: A Sound With No Source.' },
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
      { name: 'Counter', rep: 0, perk: 'The harbour ledger opens to you.' },
      { name: 'Tallykeeper', rep: 100, perk: 'Ledger merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Lightwarden', rep: 300, perk: 'Free resting at the Lamp of Hours.' },
      { name: 'Registrar', rep: 800, perk: 'The second book may be read.' },
      { name: 'Keeper of the Second Book', rep: 2000, perk: 'Title: Keeper of the Second Book.' },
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
      { name: 'Pruner', rep: 0, perk: 'The yard well answers you in copper.' },
      { name: 'Grafter', rep: 100, perk: 'Orchard merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Bell-Taker', rep: 300, perk: 'Free resting in the Orchard Yard.' },
      { name: 'Row-Warden', rep: 800, perk: 'The vault shelves may be read.' },
      { name: 'Keeper of the First Row', rep: 2000, perk: 'Title: Keeper of the First Row.' },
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
      { name: 'Moth-Watcher', rep: 0, perk: 'The shrine bells answer you.' },
      { name: 'Water-Bearer', rep: 150, perk: 'Shrine merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Marsh-Warden', rep: 400, perk: 'Free resting at Wisteria Road.' },
      { name: 'Crater-Keeper', rep: 1000, perk: 'The oni-den shelves may be read.' },
      { name: 'Keeper of the Moonfall', rep: 2500, perk: 'Title: Keeper of the Moonfall.' },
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
      { name: 'Petitioner', rep: 0, perk: 'The herald knows your name and uses it kindly.' },
      { name: 'Witness', rep: 200, perk: 'Court merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Attendant', rep: 500, perk: 'Free resting at the First Gate.' },
      { name: 'Courtier', rep: 1200, perk: 'The gallery plinths may be read.' },
      { name: 'Heir Apparent', rep: 3000, perk: 'Title: Heir Apparent.' },
    ],
  },
];

export const FACTION_BY_ID = new Map(FACTIONS.map((f) => [f.id, f]));

export function rankForReputation(factionId: string, rep: number): number {
  const faction = FACTION_BY_ID.get(factionId);
  if (!faction) return 0;
  let rank = 0;
  for (let i = 0; i < faction.ranks.length; i++) {
    if (rep >= faction.ranks[i]!.rep) rank = i;
  }
  return rank;
}
