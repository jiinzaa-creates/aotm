/**
 * Mentorship: one established character walks with one new character.
 *
 * A pair is earned by a request and an answer, never bought. The mentee is at
 * most level 15 and has never graduated; the mentor is at least level 30 or has
 * begun a Second Journey. The mentor may hold three active mentees and may take
 * one new pair per UTC day.
 *
 * The rewards are deliberately lopsided in the right direction. The mentee gets
 * a small amount of gold and one ordinary consumable at each milestone. The
 * mentor gets honour points and titles only: no gold, no item, no stat, no
 * experience, no drop chance and no price change. The whole mentee payout is
 * far below the gold an ordinary level 1-25 quest run pays, so mentoring is
 * never a better use of a veteran's time than playing.
 *
 * Every milestone is a fact the server already keeps. A snapshot taken when the
 * pair is accepted makes a pre-met fact pay nothing: only progress after the
 * pairing counts.
 */
import { ITEM_BY_ID } from './items.ts';

export const MENTOR_MIN_LEVEL = 30;
export const MENTEE_MAX_LEVEL = 15;
export const GRADUATION_LEVEL = 25;
export const MAX_ACTIVE_MENTEES = 3;
export const MAX_NEW_PAIRS_PER_DAY = 1;
export const MENTORSHIP_REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MENTORSHIP_REQUEST_TTL_DAYS = 7;

export type MentorshipMilestoneId =
  | 'level-10'
  | 'level-20'
  | 'quests-10'
  | 'profession-2'
  | 'guild'
  | 'graduation';

export interface MentorshipMilestoneDef {
  id: MentorshipMilestoneId;
  label: string;
  description: string;
  /** Honour points paid to the mentor. */
  points: number;
  /** Gold paid to the mentee. */
  gold: number;
  /** One existing consumable paid to the mentee. */
  item: string;
  /** True only for the final milestone, which closes the pair. */
  graduates?: boolean;
}

export const MENTORSHIP_MILESTONES: MentorshipMilestoneDef[] = [
  {
    id: 'level-10',
    label: 'Level 10',
    description: 'Reach level 10 after the pairing.',
    points: 10,
    gold: 20,
    item: 'minor-potion',
  },
  {
    id: 'level-20',
    label: 'Level 20',
    description: 'Reach level 20 after the pairing.',
    points: 15,
    gold: 30,
    item: 'greater-potion',
  },
  {
    id: 'quests-10',
    label: 'Ten quests',
    description: 'Turn in ten quests after the pairing.',
    points: 15,
    gold: 25,
    item: 'energy-tonic',
  },
  {
    id: 'profession-2',
    label: 'A trade at tier 2',
    description: 'Reach tier 2 in any trade after the pairing.',
    points: 20,
    gold: 30,
    item: 'antidote',
  },
  {
    id: 'guild',
    label: 'A guild or an expedition',
    description: 'Join a guild, or add a point to a guild expedition, after the pairing.',
    points: 25,
    gold: 35,
    item: 'insight-tonic',
  },
  {
    id: 'graduation',
    label: 'Graduation',
    description: 'Reach level 25 while paired. The pair completes and the mentee never walks as a mentee again.',
    points: 50,
    gold: 50,
    item: 'greater-potion',
    graduates: true,
  },
];

export const MENTORSHIP_MILESTONE_BY_ID = new Map(MENTORSHIP_MILESTONES.map((entry) => [entry.id, entry]));

/** The total gold a mentee can ever receive from one pair. */
export const MENTORSHIP_GOLD_TOTAL = MENTORSHIP_MILESTONES.reduce((sum, entry) => sum + entry.gold, 0);
/** The total honour points one completed pair pays its mentor. */
export const MENTORSHIP_POINTS_TOTAL = MENTORSHIP_MILESTONES.reduce((sum, entry) => sum + entry.points, 0);

/** Titles paid when the mentor has claimed this many milestones in total. */
export const MENTOR_MILESTONE_TITLES: { at: number; title: string }[] = [
  { at: 3, title: 'Roadwarden' },
  { at: 5, title: 'First Lantern' },
];

/**
 * Lifetime honour titles. No clean cosmetic exists that can be granted without
 * a store or pass purchase, so the mentor's cosmetic-side reward is a title at
 * each lifetime threshold instead. The report says so.
 */
export const MENTOR_LIFETIME_TITLES: { points: number; title: string }[] = [
  { points: 50, title: 'Kindling' },
  { points: 150, title: 'Long Road' },
  { points: 400, title: 'The Hand That Stayed' },
];

export function mentorMilestoneTitleCount(count: number): string[] {
  return MENTOR_MILESTONE_TITLES.filter((entry) => count >= entry.at).map((entry) => entry.title);
}

export function mentorLifetimeTitles(points: number): string[] {
  return MENTOR_LIFETIME_TITLES.filter((entry) => points >= entry.points).map((entry) => entry.title);
}

export function nextLifetimeTitle(points: number): { points: number; title: string } | null {
  return MENTOR_LIFETIME_TITLES.find((entry) => points < entry.points) ?? null;
}

export function nextMilestoneTitle(count: number): { at: number; title: string } | null {
  return MENTOR_MILESTONE_TITLES.find((entry) => count < entry.at) ?? null;
}

/** Boot checks: every reward names a real item and no title is reused. */
export function mentorshipContentErrors(): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const titles = new Set<string>();
  let lastPoints = 0;
  for (const entry of MENTORSHIP_MILESTONES) {
    if (ids.has(entry.id)) errors.push(`Mentorship milestone ${entry.id} is defined twice`);
    ids.add(entry.id);
    if (!ITEM_BY_ID.has(entry.item)) errors.push(`Mentorship milestone ${entry.id} names unknown item ${entry.item}`);
    else if (ITEM_BY_ID.get(entry.item)!.kind !== 'consumable') {
      errors.push(`Mentorship milestone ${entry.id} must pay a consumable`);
    }
    if (!Number.isInteger(entry.gold) || entry.gold < 1) {
      errors.push(`Mentorship milestone ${entry.id} needs a positive gold reward`);
    }
    if (!Number.isInteger(entry.points) || entry.points < 1) {
      errors.push(`Mentorship milestone ${entry.id} needs positive honour points`);
    }
    if (entry.points < lastPoints) errors.push(`Mentorship milestone ${entry.id} must not pay less than the one before`);
    lastPoints = entry.points;
  }
  if (MENTORSHIP_MILESTONES.filter((entry) => entry.graduates).length !== 1) {
    errors.push('Mentorship needs exactly one graduation milestone');
  }
  if (MENTORSHIP_MILESTONES[MENTORSHIP_MILESTONES.length - 1]?.id !== 'graduation') {
    errors.push('Mentorship graduation must be the last milestone');
  }
  for (const entry of [...MENTOR_MILESTONE_TITLES, ...MENTOR_LIFETIME_TITLES]) {
    if (!entry.title || entry.title.length > 48) errors.push(`Mentorship title ${entry.title} is too long`);
    if (titles.has(entry.title)) errors.push(`Mentorship title ${entry.title} is reused`);
    titles.add(entry.title);
  }
  for (let index = 1; index < MENTOR_LIFETIME_TITLES.length; index += 1) {
    if (MENTOR_LIFETIME_TITLES[index]!.points <= MENTOR_LIFETIME_TITLES[index - 1]!.points) {
      errors.push('Mentorship lifetime titles must rise');
    }
  }
  if (MENTORSHIP_GOLD_TOTAL >= 500) errors.push('Mentorship gold must stay a token, under 500 in total');
  return errors;
}
