/**
 * The Second Journey: the one permanent choice a prestige makes.
 *
 * A prestige is voluntary and repeatable. It costs no gold and no item. The
 * character starts a new life at level 1 and keeps everything social, every
 * trade and every cosmetic. One keepsake is chosen for each journey and stays
 * for the life of the character; an optional vow is honour only, enforced on the
 * server, and may be abandoned at any time for no reward.
 *
 * Nothing here is bought, traded or reset. The numbers are read by
 * `server/game/prestige.ts`; the boot checks in `server/content/index.ts` refuse
 * a keepsake or a vow that names something the game cannot apply.
 */
import { PROFESSION_IDS, PROFESSION_LABELS, type ProfessionId } from './professions.ts';

/** A character may start a new journey only at this level. */
export const PRESTIGE_GATE_LEVEL = 50;
/** The sheet shows the section this early, locked, so the gate is never a surprise. */
export const PRESTIGE_SECTION_LEVEL = 40;

/** One attribute keepsake adds this much to one attribute. */
export const ATTRIBUTE_KEEPSAKE_BONUS = 2;
/** The same attribute can be chosen this many times in total. */
export const ATTRIBUTE_KEEPSAKE_CAP = 3;
/** One skill keepsake adds this many points at the start of every future journey. */
export const SKILL_KEEPSAKE_BONUS = 1;
/** One experience keepsake adds this share, additively. */
export const XP_KEEPSAKE_STEP = 0.05;
/** The experience keepsakes stop here in total. */
export const XP_KEEPSAKE_CAP = 0.25;
/** One trade keepsake pays this many profession points at once. */
export const PROFESSION_KEEPSAKE_POINTS = 10;
/** Arts above this level requirement are locked by the Untaught vow. */
export const UNTAUGHT_MAX_LEVEL = 5;

export type KeepsakeId = 'attribute' | 'skill' | 'xp' | 'profession' | 'title';

export interface KeepsakeDef {
  id: KeepsakeId;
  name: string;
  /** One line the picker shows. */
  tagline: string;
  /** What it does, in the words the sheet uses. */
  effect: string;
  /** Set when the keepsake needs the player to name a subject. */
  detail?: 'attribute' | 'profession';
  /** The ceiling, printed beside the choice. Null when there is none. */
  cap: string | null;
}

export const KEEPSAKES: KeepsakeDef[] = [
  {
    id: 'attribute',
    name: 'Second Nature',
    tagline: 'Two more points in one attribute, in every life.',
    effect: `+${ATTRIBUTE_KEEPSAKE_BONUS} to one attribute you choose. It is added again at every journey, and stacks.`,
    detail: 'attribute',
    cap: `${ATTRIBUTE_KEEPSAKE_CAP} times per attribute`,
  },
  {
    id: 'skill',
    name: 'Practised Hand',
    tagline: 'One more skill point before the first step.',
    effect: `+${SKILL_KEEPSAKE_BONUS} skill point at the start of every future journey. Stacks.`,
    cap: null,
  },
  {
    id: 'xp',
    name: 'Long Memory',
    tagline: 'What you learned arrives faster the next time.',
    effect: `+${Math.round(XP_KEEPSAKE_STEP * 100)}% experience, added to the other journeys' shares.`,
    cap: `+${Math.round(XP_KEEPSAKE_CAP * 100)}% in total`,
  },
  {
    id: 'profession',
    name: 'Old Trade',
    tagline: 'The hands remember the work.',
    effect: `+${PROFESSION_KEEPSAKE_POINTS} points in one trade, at once and kept.`,
    detail: 'profession',
    cap: null,
  },
  {
    id: 'title',
    name: 'Marked Soul',
    tagline: 'A name that says how many times you came back.',
    effect: 'An exclusive title for this journey count, and a pip beside your name.',
    cap: 'One title per journey count',
  },
];

export const KEEPSAKE_BY_ID = new Map(KEEPSAKES.map((entry) => [entry.id, entry]));

export const PROFESSION_CHOICES: { id: ProfessionId; label: string }[] = PROFESSION_IDS.map((id) => ({
  id,
  label: PROFESSION_LABELS[id],
}));

export type ConstraintId = 'bare-hands' | 'lone-road' | 'untaught' | 'ascetic';

export interface ConstraintDef {
  id: ConstraintId;
  name: string;
  /** The rule, printed on the sheet while the vow holds. */
  rule: string;
  /** What the server refuses, in plain words. */
  effect: string;
  /** Granted once the character reaches level 50 with the vow unbroken. */
  title: string;
  /** The pip colour; distinct for each vow. */
  color: string;
}

export const CONSTRAINTS: ConstraintDef[] = [
  {
    id: 'bare-hands',
    name: 'Bare Hands',
    rule: 'Wear nothing above common quality.',
    effect: 'The server refuses to equip an uncommon, rare, epic or better item while this vow holds.',
    title: 'Bare-Handed Unbroken',
    color: '#e0b34d',
  },
  {
    id: 'lone-road',
    name: 'Lone Road',
    rule: 'Walk without a party, and earn nothing from a guild expedition.',
    effect: 'The server refuses to form or join a party, and counts no expedition points for you.',
    title: 'Lone Road Unbroken',
    color: '#5fb3ff',
  },
  {
    id: 'untaught',
    name: 'Untaught',
    rule: `Use no art that needs level ${UNTAUGHT_MAX_LEVEL + 1} or above until you reach that level again.`,
    effect: `The server refuses an art above level requirement ${UNTAUGHT_MAX_LEVEL} until your level meets its requirement.`,
    title: 'Untaught Unbroken',
    color: '#b07cff',
  },
  {
    id: 'ascetic',
    name: 'Ascetic',
    rule: 'Drink and eat nothing in a fight.',
    effect: 'The server refuses a consumable action in combat or the arena while this vow holds.',
    title: 'Ascetic Unbroken',
    color: '#7fd6a4',
  },
];

export const CONSTRAINT_BY_ID = new Map<string, ConstraintDef>(CONSTRAINTS.map((entry) => [entry.id, entry]));

/** The permanent title a keepsake gives at a journey count. */
export function keepsakeTitle(count: number): string {
  const fixed = [
    'Twice-Born',
    'Thrice-Born',
    'Fourth Self',
    'Fifth Self',
    'Sixth Self',
    'Seventh Self',
    'Eighth Self',
    'Ninth Self',
    'Tenth Self',
  ];
  return fixed[count - 1] ?? `Returned ${count} Times`;
}

export interface PrestigePip {
  kind: 'journey' | 'constraint';
  label: string;
  color: string;
}

/**
 * The pips one shared helper draws beside a name. At most five are returned, so
 * a character on their two-hundredth journey does not draw two hundred dots; the
 * numeric count beside them carries the exact number.
 */
export function prestigePips(prestige: number, titles: string[], activeConstraint: string | null): PrestigePip[] {
  const pips: PrestigePip[] = [];
  const safeTitles = Array.isArray(titles) ? titles : [];
  // Completed vows are kept, and the active vow is never the one cut: journeys
  // only fill the slots the vows leave, and the exact journey count is carried
  // beside the row, so a shortened journey row is still honest.
  const completed = CONSTRAINTS.filter((vow) => safeTitles.includes(vow.title));
  const active = activeConstraint ? CONSTRAINT_BY_ID.get(activeConstraint) : undefined;
  const activeIsNew = Boolean(active) && !safeTitles.includes(active!.title);
  const vowCount = completed.length + (activeIsNew ? 1 : 0);
  const journeySlots = Math.max(0, 5 - vowCount);
  const journeyCount = Math.min(journeySlots, Math.max(0, prestige));
  for (let index = 0; index < journeyCount; index += 1) {
    pips.push({ kind: 'journey', label: `Journey ${index + 1}`, color: '#cbd5e6' });
  }
  for (const vow of completed) {
    pips.push({ kind: 'constraint', label: vow.title, color: vow.color });
  }
  if (activeIsNew) {
    pips.push({ kind: 'constraint', label: `${active!.name} — vow active`, color: active!.color });
  }
  return pips.slice(0, 5);
}

/** The share of bonus experience every xp keepsake adds, capped. */
export function xpKeepsakeBonus(count: number): number {
  return Math.min(XP_KEEPSAKE_CAP, Math.max(0, count) * XP_KEEPSAKE_STEP);
}

/**
 * The maximum a keepsake can ever stack to, and what one journey grants, for the
 * report and the boot test. One journey to level 50 grants 49 level-ups:
 * 147 attribute points and 49 skill points. The attribute keepsake is capped at
 * three per attribute (ten attributes), so even 30 journeys of attribute
 * keepsakes add 60 attribute points — under half of one journey's 147.
 */
export const KEEPSAKE_MAX_STACK = {
  attributeKeepsakes: 3 * 10,
  attributePoints: ATTRIBUTE_KEEPSAKE_BONUS * 3 * 10,
  skillKeepsakesToMatchOneJourney: 49,
  xpKeepsakes: Math.round(XP_KEEPSAKE_CAP / XP_KEEPSAKE_STEP),
  xpBonus: XP_KEEPSAKE_CAP,
  oneJourneyAttributePoints: 49 * 3,
  oneJourneySkillPoints: 49,
} as const;

/** Boot checks: every keepsake and vow must be something the game can apply. */
export function prestigeContentErrors(): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const keepsake of KEEPSAKES) {
    if (ids.has(keepsake.id)) errors.push(`Prestige keepsake ${keepsake.id} is listed twice`);
    ids.add(keepsake.id);
    if (!keepsake.name || keepsake.name.length > 40) {
      errors.push(`Prestige keepsake ${keepsake.id} needs a name of 1 to 40 characters`);
    }
  }
  const vowIds = new Set<string>();
  const titles = new Set<string>();
  for (const vow of CONSTRAINTS) {
    if (vowIds.has(vow.id)) errors.push(`Prestige constraint ${vow.id} is listed twice`);
    vowIds.add(vow.id);
    if (titles.has(vow.title)) errors.push(`Prestige constraint ${vow.id} reuses the title ${vow.title}`);
    titles.add(vow.title);
    if (!/^#[0-9a-f]{6}$/i.test(vow.color)) {
      errors.push(`Prestige constraint ${vow.id} has an invalid pip colour`);
    }
    if (!vow.rule || !vow.effect) errors.push(`Prestige constraint ${vow.id} needs a rule and an effect`);
  }
  if (KEEPSAKE_MAX_STACK.attributePoints >= KEEPSAKE_MAX_STACK.oneJourneyAttributePoints) {
    errors.push('The attribute keepsake can outgrow a whole journey');
  }
  return errors;
}
