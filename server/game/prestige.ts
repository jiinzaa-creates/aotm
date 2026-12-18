/**
 * The Second Journey: preview, the one permanent keepsake, and the optional vow.
 *
 * The client sends choices, never numbers. `prestigePreview` and `prestige`
 * share one planner, so the sheet the player confirms is the sheet the server
 * writes. Everything happens inside one transaction; a refusal changes nothing.
 *
 * A journey resets the level, experience, the allocated attribute points and the
 * skill-point pool. It never touches gold, the bag, arts and mastery, trades,
 * titles, achievements, ambitions, guild, faction, home, cosmetics, friends,
 * listings or the daily and season tracks. Equipment above the first level is
 * unequipped into the bag, never deleted, and named before the choice is made.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { notify } from '../notices.ts';
import { ATTR_KEYS, type Attributes, type Character, type InventoryRow, type ItemInstance } from '../core.ts';
import { ATTR_LABELS } from '../core.ts';
import { HttpError } from '../http.ts';
import { speciesPercent } from '../content/species.ts';
import {
  ATTRIBUTE_KEEPSAKE_BONUS,
  ATTRIBUTE_KEEPSAKE_CAP,
  CONSTRAINT_BY_ID,
  CONSTRAINTS,
  KEEPSAKE_BY_ID,
  KEEPSAKES,
  PRESTIGE_GATE_LEVEL,
  PRESTIGE_SECTION_LEVEL,
  PROFESSION_CHOICES,
  PROFESSION_KEEPSAKE_POINTS,
  SKILL_KEEPSAKE_BONUS,
  UNTAUGHT_MAX_LEVEL,
  XP_KEEPSAKE_CAP,
  keepsakeTitle,
  prestigePips,
  xpKeepsakeBonus,
  type ConstraintId,
  type KeepsakeId,
} from '../content/prestige.ts';
import {
  MAX_TIER as PROFESSION_MAX_TIER,
  PROFESSION_LABELS,
  tierFor as professionTierFor,
} from '../content/professions.ts';
import { ABILITIES } from '../content/abilities.ts';
import { birthAttributes } from './creation.ts';
import {
  grantTitle,
  loadCharacterOrThrow,
  loadItemBonuses,
  masteryBonus,
  parseItem,
  saveCharacter,
} from './character.ts';
import { deriveStats, xpToNext } from './formulas.ts';
import { track } from './telemetry.ts';
import { sendToChar } from '../hub.ts';
import { awardFor } from './achievements.ts';
import { recordXp } from './receipts.ts';

export interface KeepsakeRow {
  char_id: string;
  keepsake_id: KeepsakeId;
  detail: string | null;
  journey: number;
  chosen_at: number;
}

export interface KeepsakeCounts {
  attribute: Record<string, number>;
  skill: number;
  xp: number;
  profession: Record<string, number>;
  title: number;
}

export interface PrestigeChoice {
  keepsake: KeepsakeId;
  detail: string | null;
  constraint: ConstraintId | null;
}

export function keepsakeRows(charId: string): KeepsakeRow[] {
  return all<KeepsakeRow>(
    'SELECT char_id, keepsake_id, detail, journey, chosen_at FROM character_keepsakes WHERE char_id = ? ORDER BY journey',
    charId,
  );
}

function countsFor(rows: { keepsake_id: KeepsakeId; detail: string | null }[]): KeepsakeCounts {
  const counts: KeepsakeCounts = {
    attribute: {},
    skill: 0,
    xp: 0,
    profession: {},
    title: 0,
  };
  for (const row of rows) {
    if (row.keepsake_id === 'attribute' && row.detail) {
      counts.attribute[row.detail] = (counts.attribute[row.detail] ?? 0) + 1;
    } else if (row.keepsake_id === 'profession' && row.detail) {
      counts.profession[row.detail] = (counts.profession[row.detail] ?? 0) + 1;
    } else if (row.keepsake_id === 'skill') counts.skill += 1;
    else if (row.keepsake_id === 'xp') counts.xp += 1;
    else if (row.keepsake_id === 'title') counts.title += 1;
  }
  return counts;
}

/** The bonus share of experience this character has earned from keepsakes. */
export function xpKeepsakeBonusFor(charId: string): number {
  const row = one<{ n: number | null }>(
    "SELECT COUNT(*) AS n FROM character_keepsakes WHERE char_id = ? AND keepsake_id = 'xp'",
    charId,
  );
  return xpKeepsakeBonus(row?.n ?? 0);
}

export function keepsakeSummary(charId: string): KeepsakeCounts {
  return countsFor(keepsakeRows(charId));
}

/** True while no fight, party, arena bout or raid can lose state to the reset. */
export function prestigeBlocked(char: Character): string | null {
  if (one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', char.id)) {
    return 'Finish the fight in front of you first.';
  }
  if (one<{ party_id: string }>('SELECT party_id FROM party_members WHERE char_id = ?', char.id)) {
    return 'Leave your party first.';
  }
  if (
    one<{ id: string }>(
      "SELECT id FROM pvp_matches WHERE status = 'active' AND (attacker_char_id = ? OR defender_char_id = ?)",
      char.id,
      char.id,
    )
  ) {
    return 'Finish the arena bout first.';
  }
  return null;
}

function normalizeConstraint(value: unknown): ConstraintId | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !CONSTRAINT_BY_ID.has(value)) {
    throw new HttpError(400, 'Unknown vow.', 'bad_constraint');
  }
  return value as ConstraintId;
}

/**
 * Validates a choice and fills the detail the picker left open. The caps are
 * checked here, on the server, so a hand-built request cannot take a fourth
 * attribute keepsake or a sixth experience keepsake.
 */
export function normalizeChoice(
  rows: KeepsakeRow[],
  input: { keepsake?: unknown; detail?: unknown; constraint?: unknown },
): PrestigeChoice {
  const keepsakeId = typeof input.keepsake === 'string' ? input.keepsake : 'skill';
  const def = KEEPSAKE_BY_ID.get(keepsakeId as KeepsakeId);
  if (!def) throw new HttpError(400, 'Choose a keepsake.', 'bad_keepsake');
  const counts = countsFor(rows);
  let detail: string | null = null;
  if (def.detail === 'attribute') {
    const asked = typeof input.detail === 'string' ? input.detail : '';
    const key = (ATTR_KEYS as string[]).includes(asked)
      ? asked
      : ATTR_KEYS.find((attr) => (counts.attribute[attr] ?? 0) < ATTRIBUTE_KEEPSAKE_CAP);
    if (!key) throw new HttpError(400, 'Every attribute has reached the keepsake cap.', 'keepsake_capped');
    if ((counts.attribute[key] ?? 0) >= ATTRIBUTE_KEEPSAKE_CAP) {
      throw new HttpError(
        400,
        `${ATTR_LABELS[key as keyof typeof ATTR_LABELS]} already has ${ATTRIBUTE_KEEPSAKE_CAP} keepsakes. Choose another attribute.`,
        'keepsake_capped',
      );
    }
    detail = key;
  } else if (def.detail === 'profession') {
    const asked = typeof input.detail === 'string' ? input.detail : '';
    const known = PROFESSION_CHOICES.find((entry) => entry.id === asked);
    detail = known?.id ?? 'gathering';
  } else if (def.id === 'xp' && counts.xp >= Math.round(XP_KEEPSAKE_CAP / 0.05)) {
    throw new HttpError(400, 'Long Memory is already at its +25% cap.', 'keepsake_capped');
  }
  return { keepsake: def.id, detail, constraint: normalizeConstraint(input.constraint) };
}

export interface PrestigeSheet {
  level: number;
  xp: number;
  xpNeeded: number;
  attrs: Record<string, number>;
  attributePoints: number;
  skillPoints: number;
  respecUsed: boolean;
  maxHp: number;
  maxEnergy: number;
  maxStamina: number;
  power: number;
  attack: number;
  spellPower: number;
  defense: number;
  crit: number;
  evasion: number;
  speed: number;
}

export interface PrestigePreview {
  eligible: boolean;
  blocked: string | null;
  gateLevel: number;
  sectionLevel: number;
  prestige: number;
  nextPrestige: number;
  keepsakes: typeof KEEPSAKES;
  constraints: typeof CONSTRAINTS;
  choice: {
    keepsake: KeepsakeId;
    detail: string | null;
    constraint: ConstraintId | null;
    /** Used/limit per attribute or trade, for the pickers. */
    detailOptions: { id: string; label: string; used: number; max: number | null }[] | null;
    applied: string;
  };
  /** Before and after, one row per attribute. */
  attrs: { key: string; label: string; from: number; to: number }[];
  reset: { label: string; from: string; to: string }[];
  kept: { label: string; detail: string }[];
  unequipped: { inventoryId: string; name: string; slot: string; rarity: string; minLevel: number }[];
  sheet: PrestigeSheet;
  questsAgain: number;
}

interface PrestigePlan {
  attrs: Attributes;
  skillPoints: number;
  unequip: InventoryRow[];
  stats: ReturnType<typeof deriveStats>;
  keepsake: PrestigeChoice;
  counts: KeepsakeCounts;
  professionGain: number | null;
  titleGain: string | null;
}

function equippedRows(charId: string): InventoryRow[] {
  return all<InventoryRow>('SELECT * FROM inventory WHERE char_id = ? AND slot IS NOT NULL AND listed = 0', charId);
}

function itemsToUnequip(rows: InventoryRow[], constraint: ConstraintId | null): InventoryRow[] {
  return rows.filter((row) => {
    const item = parseItem(row.item_json);
    if (item.minLevel > 1) return true;
    return constraint === 'bare-hands' && item.rarity !== 'common';
  });
}

/**
 * One planner for the preview and the write. It mutates nothing: it returns the
 * birth sheet, the equipment that would leave its slot, and the derived stats
 * that sheet would have.
 */
function planPrestige(char: Character, rows: KeepsakeRow[], choice: PrestigeChoice): PrestigePlan {
  const nextJourney = char.prestige + 1;
  // The new keepsake is counted with the ones already owned, because a reset
  // reapplies every permanent keepsake, not only the newest.
  const after = [
    ...rows,
    { keepsake_id: choice.keepsake, detail: choice.detail } as Pick<KeepsakeRow, 'keepsake_id' | 'detail'>,
  ];
  const counts = countsFor(after);

  const attrs = birthAttributes(char);
  for (const key of ATTR_KEYS) {
    const chosen = counts.attribute[key] ?? 0;
    attrs[key] = Math.max(1, attrs[key] + chosen * ATTRIBUTE_KEEPSAKE_BONUS);
  }

  const skillPoints = 1 + counts.skill * SKILL_KEEPSAKE_BONUS;
  const unequip = itemsToUnequip(equippedRows(char.id), choice.constraint);
  const excluded = new Set(unequip.map((row) => row.id));
  const bonuses = loadItemBonuses(char.id, excluded);

  const preview: Character = {
    ...char,
    level: 1,
    xp: 0,
    attrs,
    hp: 1,
    energy: 1,
    stamina: 1,
    prestige: nextJourney,
    prestigeConstraint: choice.constraint,
    constraintBroken: false,
    skillPoints,
    attributePoints: 0,
    respecUsed: false,
  };
  const stats = deriveStats(preview, bonuses, masteryBonus(char.id), null, speciesPercent(preview.species));

  const professionGain = choice.keepsake === 'profession' && choice.detail ? PROFESSION_KEEPSAKE_POINTS : null;
  const titleGain = choice.keepsake === 'title' ? keepsakeTitle(nextJourney) : null;

  return { attrs, skillPoints, unequip, stats, keepsake: choice, counts, professionGain, titleGain };
}

function countOf(sql: string, ...params: (string | number)[]): number {
  return one<{ n: number }>(sql, ...params)?.n ?? 0;
}

function keptThings(char: Character): { label: string; detail: string }[] {
  const items = countOf('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ? AND listed = 0', char.id);
  const abilities = one<{ n: number; mastery: number | null }>(
    'SELECT COUNT(*) AS n, COALESCE(SUM(mastery), 0) AS mastery FROM abilities WHERE char_id = ?',
    char.id,
  );
  const achievements = countOf('SELECT COUNT(*) AS n FROM character_achievements WHERE character_id = ?', char.id);
  const goals = countOf('SELECT COUNT(*) AS n FROM character_goals WHERE character_id = ?', char.id);
  const friends = countOf(
    "SELECT COUNT(*) AS n FROM friendships WHERE status = 'accepted' AND (requester_char_id = ? OR addressee_char_id = ?)",
    char.id,
    char.id,
  );
  const listings = countOf("SELECT COUNT(*) AS n FROM market WHERE seller_char_id = ? AND status = 'open'", char.id);
  const guild = one<{ name: string }>(
    'SELECT g.name FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.char_id = ?',
    char.id,
  );
  const house = one<{ house_type: string }>('SELECT house_type FROM houses WHERE char_id = ?', char.id);
  const cosmetics = countOf('SELECT COUNT(*) AS n FROM cosmetic_owned WHERE user_id = ?', char.userId);
  const recipes = countOf('SELECT COUNT(*) AS n FROM character_recipes WHERE char_id = ?', char.id);
  const trades = Object.entries(char.professions)
    .map(([id, points]) => `${(PROFESSION_LABELS as Record<string, string>)[id] ?? id} ${points}`)
    .join(' · ');

  return [
    { label: 'Gold', detail: `${char.gold}` },
    { label: 'Inventory', detail: `${items} item${items === 1 ? '' : 's'}, held and worn` },
    {
      label: 'Abilities and mastery',
      detail: `${abilities?.n ?? 0} art${(abilities?.n ?? 0) === 1 ? '' : 's'}, mastery ${abilities?.mastery ?? 0}`,
    },
    {
      label: 'Trades and recipes',
      detail: `${trades || 'none yet'} · ${recipes} discovered recipe${recipes === 1 ? '' : 's'}`,
    },
    { label: 'Titles', detail: `${char.titles.length}` },
    { label: 'Achievements', detail: `${achievements}` },
    { label: 'Ambitions', detail: `${goals} goal${goals === 1 ? '' : 's'} written` },
    { label: 'Guild and rank', detail: guild?.name ?? 'no guild' },
    {
      label: 'Faction and reputation',
      detail: char.faction ? `${char.faction} · rank ${char.factionRank} · ${char.factionRep} rep` : 'none',
    },
    { label: 'Home', detail: house?.house_type ? `${house.house_type}` : 'no house' },
    { label: 'Appearance and cosmetics', detail: `${cosmetics} cosmetic${cosmetics === 1 ? '' : 's'}, look untouched` },
    { label: 'Friends', detail: `${friends}` },
    { label: 'Market and vault', detail: `${listings} listing${listings === 1 ? '' : 's'}, guild vault untouched` },
    { label: 'Daily and season pass', detail: 'streak and season progress untouched' },
  ];
}

function appliedText(char: Character, choice: PrestigeChoice, plan: PrestigePlan): string {
  switch (choice.keepsake) {
    case 'attribute': {
      const key = choice.detail ?? 'str';
      const total = plan.counts.attribute[key] ?? 0;
      return `+${ATTRIBUTE_KEEPSAKE_BONUS} ${ATTR_LABELS[key as keyof typeof ATTR_LABELS] ?? key} (${total} keepsake${total === 1 ? '' : 's'}: +${total * ATTRIBUTE_KEEPSAKE_BONUS} in total).`;
    }
    case 'skill': {
      const known = new Set(
        all<{ ability_id: string }>('SELECT ability_id FROM abilities WHERE char_id = ?', char.id).map(
          (row) => row.ability_id,
        ),
      );
      if (!ABILITIES.some((ability) => !ability.questOnly && !known.has(ability.id))) {
        return 'Every art a trainer teaches is already known; this skill point adds nothing.';
      }
      return `Start at level 1 with ${plan.skillPoints} skill point${plan.skillPoints === 1 ? '' : 's'} (${plan.counts.skill} from keepsakes).`;
    }
    case 'xp':
      return `+${Math.round(xpKeepsakeBonus(plan.counts.xp) * 100)}% experience in every future journey.`;
    case 'profession': {
      const id = choice.detail ?? 'gathering';
      const current = char.professions[id] ?? 0;
      const now = current + PROFESSION_KEEPSAKE_POINTS;
      const base = `${(PROFESSION_LABELS as Record<string, string>)[id] ?? id} gains ${PROFESSION_KEEPSAKE_POINTS} points now (${current} → ${now}).`;
      return professionTierFor(current) >= PROFESSION_MAX_TIER
        ? `${base} It is already at its top tier; those points add nothing.`
        : base;
    }
    case 'title':
      return `Title: ${keepsakeTitle(char.prestige + 1)}, and a pip beside your name.`;
    default:
      return '';
  }
}

function detailOptions(choice: PrestigeChoice, counts: KeepsakeCounts): PrestigePreview['choice']['detailOptions'] {
  const def = KEEPSAKE_BY_ID.get(choice.keepsake);
  if (def?.detail === 'attribute') {
    return ATTR_KEYS.map((key) => ({
      id: key,
      label: ATTR_LABELS[key],
      used: counts.attribute[key] ?? 0,
      max: ATTRIBUTE_KEEPSAKE_CAP,
    }));
  }
  if (def?.detail === 'profession') {
    return PROFESSION_CHOICES.map((entry) => ({
      id: entry.id,
      label: entry.label,
      used: counts.profession[entry.id] ?? 0,
      max: null,
    }));
  }
  return null;
}

export function prestigePreview(
  charId: string,
  input: { keepsake?: unknown; detail?: unknown; constraint?: unknown } = {},
): PrestigePreview {
  const char = loadCharacterOrThrow(charId);
  const rows = keepsakeRows(charId);
  const choice = normalizeChoice(rows, input);
  const plan = planPrestige(char, rows, choice);
  const blocked = prestigeBlocked(char);
  const nextJourney = char.prestige + 1;
  const questsAgain = countOf(
    "SELECT COUNT(*) AS n FROM quests WHERE char_id = ? AND status = 'claimed' AND COALESCE(claimed_journey, 0) < ?",
    char.id,
    nextJourney,
  );

  const sheet: PrestigeSheet = {
    level: 1,
    xp: 0,
    xpNeeded: xpToNext(1),
    attrs: plan.attrs as unknown as Record<string, number>,
    attributePoints: 0,
    skillPoints: plan.skillPoints,
    respecUsed: false,
    maxHp: plan.stats.maxHp,
    maxEnergy: plan.stats.maxEnergy,
    maxStamina: plan.stats.maxStamina,
    power: plan.stats.power,
    attack: plan.stats.attack,
    spellPower: plan.stats.spellPower,
    defense: plan.stats.defense,
    crit: Number(plan.stats.crit.toFixed(3)),
    evasion: Number(plan.stats.evasion.toFixed(3)),
    speed: Math.round(plan.stats.speed),
  };

  return {
    eligible: char.level >= PRESTIGE_GATE_LEVEL,
    blocked,
    gateLevel: PRESTIGE_GATE_LEVEL,
    sectionLevel: PRESTIGE_SECTION_LEVEL,
    prestige: char.prestige,
    nextPrestige: nextJourney,
    keepsakes: KEEPSAKES,
    constraints: CONSTRAINTS,
    choice: {
      keepsake: choice.keepsake,
      detail: choice.detail,
      constraint: choice.constraint,
      detailOptions: detailOptions(choice, plan.counts),
      applied: appliedText(char, choice, plan),
    },
    attrs: ATTR_KEYS.map((key) => ({
      key,
      label: ATTR_LABELS[key],
      from: char.attrs[key],
      to: plan.attrs[key],
    })),
    reset: [
      { label: 'Level', from: `${char.level}`, to: '1' },
      { label: 'Experience', from: `${char.xp}`, to: '0' },
      { label: 'Attribute points', from: `${char.attributePoints}`, to: '0' },
      { label: 'Skill points', from: `${char.skillPoints}`, to: `${plan.skillPoints}` },
      { label: 'Respec', from: char.respecUsed ? 'used' : 'free', to: 'free' },
      {
        label: 'Equipment above level 1',
        from: `${plan.unequip.length} worn`,
        to: plan.unequip.length === 0 ? 'nothing to move' : 'moved to the bag',
      },
    ],
    kept: keptThings(char),
    unequipped: plan.unequip.map((row) => {
      const item: ItemInstance = parseItem(row.item_json);
      return {
        inventoryId: row.id,
        name: item.name,
        slot: row.slot ?? item.slot,
        rarity: item.rarity,
        minLevel: item.minLevel,
      };
    }),
    sheet,
    questsAgain,
  };
}

export interface PrestigeInput {
  expectedPrestige: number;
  keepsake: string;
  detail?: string | null;
  constraint?: string | null;
}

export interface PrestigeResult {
  character: Character;
  message: string;
  keepsake: KeepsakeId;
  detail: string | null;
  constraint: ConstraintId | null;
  journey: number;
  unequipped: string[];
  skillPoints: number;
  titleGained: string | null;
}

export function prestige(charId: string, input: PrestigeInput): PrestigeResult {
  const result = tx(() => {
    const char = loadCharacterOrThrow(charId);
    if (!Number.isInteger(input.expectedPrestige) || input.expectedPrestige < 0) {
      throw new HttpError(400, 'A journey count is required.', 'bad_expected_prestige');
    }
    if (char.prestige !== input.expectedPrestige) {
      throw new HttpError(409, 'Your journey count changed. Read the sheet again.', 'prestige_stale');
    }
    if (char.level < PRESTIGE_GATE_LEVEL) {
      throw new HttpError(400, `The Second Journey opens at level ${PRESTIGE_GATE_LEVEL}.`, 'prestige_gate');
    }
    const blocked = prestigeBlocked(char);
    if (blocked) throw new HttpError(409, blocked, 'prestige_blocked');

    const rows = keepsakeRows(charId);
    const choice = normalizeChoice(rows, input);
    const plan = planPrestige(char, rows, choice);

    // A vow carried to level 50 is complete before this journey ends. The title
    // is paid here as well, so a character that prestiges immediately at 50 has
    // still kept the promise.
    if (char.prestigeConstraint) {
      const vow = CONSTRAINT_BY_ID.get(char.prestigeConstraint);
      if (vow) grantTitle(char, vow.title);
    }

    const xpBeforePrestige = char.xp;
    char.level = 1;
    char.xp = 0;
    char.attrs = plan.attrs;
    char.attributePoints = 0;
    char.skillPoints = plan.skillPoints;
    char.respecUsed = false;
    char.hp = plan.stats.maxHp;
    char.energy = plan.stats.maxEnergy;
    char.stamina = plan.stats.maxStamina;
    char.power = plan.stats.power;
    char.prestige += 1;
    char.prestigeConstraint = choice.constraint;
    char.constraintBroken = false;

    for (const row of plan.unequip) run('UPDATE inventory SET slot = NULL WHERE id = ?', row.id);

    if (choice.keepsake === 'profession' && choice.detail) {
      char.professions[choice.detail] = (char.professions[choice.detail] ?? 0) + PROFESSION_KEEPSAKE_POINTS;
    }
    let titleGained: string | null = null;
    if (plan.titleGain && grantTitle(char, plan.titleGain)) titleGained = plan.titleGain;
    saveCharacter(char);
    if (xpBeforePrestige > 0) {
      recordXp(charId, -xpBeforePrestige, 0, {
        kind: 'transfer',
        refType: 'prestige_reset',
        refId: String(char.prestige),
      });
    }

    run(
      'INSERT INTO character_keepsakes (char_id, keepsake_id, detail, journey, chosen_at) VALUES (?, ?, ?, ?, ?)',
      char.id,
      choice.keepsake,
      choice.detail,
      char.prestige,
      Date.now(),
    );

    audit(charId, 'prestige', {
      journey: char.prestige,
      keepsake: choice.keepsake,
      detail: choice.detail,
      constraint: choice.constraint,
      unequipped: plan.unequip.length,
    });
    track('prestige_journey_started', {
      charId,
      userId: char.userId,
      props: { prestige: char.prestige, constraint: choice.constraint ?? 'none' },
    });
    sendToChar(charId, { type: 'prestige', reason: 'started', count: char.prestige, at: Date.now() });
    // Every journey has its own number, so no journey can be said twice.
    notify(char.id, 'prestige', { journey: char.prestige }, { dedupeKey: `prestige:${char.prestige}` });

    const unequipped = plan.unequip.map((row) => parseItem(row.item_json).name);
    const parts = [`Journey ${char.prestige} begins. You are level 1 again, and everything else is yours still.`];
    if (unequipped.length > 0) parts.push(`Moved to your bag: ${unequipped.join(', ')}.`);
    if (titleGained) parts.push(`Title: ${titleGained}.`);
    if (choice.constraint) {
      parts.push(`Vow: ${CONSTRAINT_BY_ID.get(choice.constraint)?.name ?? choice.constraint}.`);
    }

    return {
      character: char,
      message: parts.join(' '),
      keepsake: choice.keepsake,
      detail: choice.detail,
      constraint: choice.constraint,
      journey: char.prestige,
      unequipped,
      skillPoints: char.skillPoints,
      titleGained,
    };
  });
  awardFor(charId);
  return result;
}

export function abandonConstraint(charId: string): { character: Character; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    if (!char.prestigeConstraint) throw new HttpError(400, 'No vow is active.', 'no_constraint');
    const vow = CONSTRAINT_BY_ID.get(char.prestigeConstraint);
    char.prestigeConstraint = null;
    char.constraintBroken = true;
    saveCharacter(char);
    audit(charId, 'prestige.vow_abandoned', { vow: vow?.id ?? null });
    return {
      character: char,
      message: `You set aside ${vow?.name ?? 'the vow'}. The journey continues, but this vow pays no title.`,
    };
  });
}

/* ------------------------------------------------------------ vow checks -- */

export function constraintOf(charId: string): { constraint: string | null; level: number } {
  const row = one<{ prestige_constraint: string | null; level: number }>(
    'SELECT prestige_constraint, level FROM characters WHERE id = ?',
    charId,
  );
  return { constraint: row?.prestige_constraint ?? null, level: row?.level ?? 1 };
}

export function violatesBareHands(char: Character, item: ItemInstance): boolean {
  return char.prestigeConstraint === 'bare-hands' && item.rarity !== 'common';
}

export function violatesUntaught(constraint: string | null, level: number, ability: { minLevel: number }): boolean {
  return constraint === 'untaught' && ability.minLevel > UNTAUGHT_MAX_LEVEL && level < ability.minLevel;
}

export function blocksConsumables(constraint: string | null): boolean {
  return constraint === 'ascetic';
}

export function blocksParty(char: Character): boolean {
  return char.prestigeConstraint === 'lone-road';
}

export function blocksExpedition(charId: string): boolean {
  return constraintOf(charId).constraint === 'lone-road';
}

/* ------------------------------------------------------------ sheet view -- */

export interface PrestigeSummary {
  prestige: number;
  pips: ReturnType<typeof prestigePips>;
  gateLevel: number;
  sectionLevel: number;
  eligible: boolean;
  blocked: string | null;
  constraint: { id: string; name: string; rule: string; effect: string; color: string } | null;
  constraintBroken: boolean;
  keepsakes: { id: string; name: string; detail: string | null; journey: number; effect: string }[];
  counts: KeepsakeCounts;
  xpBonus: number;
  nextJourney: number;
}

export function prestigeSummary(char: Character): PrestigeSummary {
  const rows = keepsakeRows(char.id);
  const counts = countsFor(rows);
  const vow = char.prestigeConstraint ? CONSTRAINT_BY_ID.get(char.prestigeConstraint) : undefined;
  const blocked = char.level >= PRESTIGE_GATE_LEVEL ? prestigeBlocked(char) : null;
  return {
    prestige: char.prestige,
    pips: prestigePips(char.prestige, char.titles, char.prestigeConstraint),
    gateLevel: PRESTIGE_GATE_LEVEL,
    sectionLevel: PRESTIGE_SECTION_LEVEL,
    eligible: char.level >= PRESTIGE_GATE_LEVEL,
    blocked,
    constraint: vow ? { id: vow.id, name: vow.name, rule: vow.rule, effect: vow.effect, color: vow.color } : null,
    constraintBroken: char.constraintBroken,
    keepsakes: rows.map((row) => {
      const def = KEEPSAKE_BY_ID.get(row.keepsake_id);
      return {
        id: row.keepsake_id,
        name: def?.name ?? row.keepsake_id,
        detail:
          row.detail && row.keepsake_id === 'attribute'
            ? (ATTR_LABELS[row.detail as keyof typeof ATTR_LABELS] ?? row.detail)
            : row.detail,
        journey: row.journey,
        effect: def?.effect ?? '',
      };
    }),
    counts,
    xpBonus: xpKeepsakeBonus(counts.xp),
    nextJourney: char.prestige + 1,
  };
}
