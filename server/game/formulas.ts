/** Single source of truth for every number the game derives. */
import type { Attributes, Character, Element, ItemInstance, StatusInstance } from '../core.ts';
import type { CompanionBonusChannel } from '../content/companions.ts';
import { ATTR_KEYS, clamp } from '../core.ts';

export interface ItemBonuses {
  attack: number;
  power: number;
  defense: number;
  hp: number;
  energy: number;
  crit: number;
  evasion: number;
  gearScore: number;
  attrs: Partial<Attributes>;
  equipped: Partial<Record<string, ItemInstance>>;
}

export function emptyBonuses(): ItemBonuses {
  return {
    attack: 0,
    power: 0,
    defense: 0,
    hp: 0,
    energy: 0,
    crit: 0,
    evasion: 0,
    gearScore: 0,
    attrs: {},
    equipped: {},
  };
}

/** Only the active companion is passed here; a roster never stacks. */
export interface CompanionModifier {
  channel: CompanionBonusChannel;
  pct: number;
}

/** 1.00 at tier 0, 1.05 at the +5% cap. One channel only. */
export function companionFactor(companion: CompanionModifier | null | undefined, channel: CompanionBonusChannel): number {
  if (!companion || companion.channel !== channel) return 1;
  return 1 + Math.max(0, Math.min(5, companion.pct)) / 100;
}

export type HitActionKind = 'attack' | 'ability' | 'heavy';

/**
 * Campaign hit chance for one player action. Dexterity opposes enemy Agility
 * at 0.4 percentage points per point, additive. There is no floor or ceiling:
 * a result at or above 1 always lands and at or below 0 never lands, matching
 * `chance()`. Heavy uses the same enemy-Agility term with an 84% base, so it
 * stays exactly 9 percentage points below a plain strike.
 */
export function attackHitChance(dex: number, enemyAgility: number, kind: HitActionKind = 'attack'): number {
  const base = kind === 'heavy' ? 0.84 : kind === 'ability' ? 0.92 : 0.93;
  return base + (dex - enemyAgility) * 0.004;
}

export interface DerivedStats {
  maxHp: number;
  maxEnergy: number;
  maxStamina: number;
  attack: number;
  spellPower: number;
  defense: number;
  crit: number;
  evasion: number;
  speed: number;
  /** Energy recovered at the end of each combat round (willpower). */
  energyRegen: number;
  /** Share of damage over time that willpower turns aside. No ceiling; the factor floors at zero. */
  dotResist: number;
  gearScore: number;
  power: number;
  attrs: Attributes;
}

export function effectiveAttributes(base: Attributes, bonuses: ItemBonuses): Attributes {
  const out = { ...base };
  for (const key of ATTR_KEYS) out[key] += bonuses.attrs[key] ?? 0;
  return out;
}

/**
 * Species percent bonuses are born strength: they scale the whole sheet once,
 * after gear has added its flat points and before any derived number reads an
 * attribute. The caller passes the fractions from the species content, so this
 * stays a pure function. A scaled weakness keeps at least one point, and a
 * strong attribute is never capped. The base object is not written.
 */
export function applySpeciesPercent(
  attrs: Attributes,
  percent: Partial<Attributes> | null | undefined,
): Attributes {
  const out = { ...attrs };
  if (!percent) return out;
  for (const key of ATTR_KEYS) {
    const pct = percent[key] ?? 0;
    if (pct === 0) continue;
    const scaled = Math.round(attrs[key] * (1 + pct));
    // A weakness takes a share but never the last point; a gift never invents
    // a point where the sheet had none.
    out[key] = pct < 0 ? Math.max(1, scaled) : scaled;
  }
  return out;
}

export function xpToNext(level: number): number {
  // Level 0 is not a real character level, but an operator or a stale row can
  // produce one. Guarding here keeps the experience bar from dividing by zero
  // and keeps a level-0 character from levelling up on a zero-cost step.
  return Math.max(1, Math.round(80 * Math.pow(Math.max(0, level), 1.7)));
}

/**
 * Split a reward pool across a group. The pool grows 25% per extra member, so
 * grouping beats soloing the same monster in total but never per head: a member
 * of a full party earns less than they would alone, more than nothing.
 */
export function partyShares(base: number, size: number): { total: number; each: number } {
  const n = clamp(Math.round(size), 1, 12);
  const total = Math.round(base * (1 + 0.25 * (n - 1)));
  return { total, each: Math.max(1, Math.round(total / n)) };
}

/**
 * A shared enemy is sized for the group that starts the fight: half again the
 * solo hit points per extra member. Members who join later do not inflate it.
 */
export function partyEnemyHp(baseHp: number, size: number): number {
  return Math.round(baseHp * (1 + 0.5 * (clamp(Math.round(size), 1, 12) - 1)));
}

/**
 * Charisma is the market attribute: it lowers what a merchant asks and raises what a
 * vendor pays. Both scale with no ceiling. One point is 1% off a purchase and 0.5%
 * more on a sale. The discount is unbounded, so the asking price falls to the
 * one-gold floor; a sale never pays more than that same merchant asks (see
 * `saleCeilingFor`), which is what keeps a buy-and-sell-back loop unprofitable
 * without putting a ceiling back on the attribute.
 */
export function charismaBuyFactor(cha: number): number {
  return 1 - Math.max(0, cha * 0.01);
}

export function charismaSellFactor(cha: number): number {
  return 1 + Math.max(0, cha * 0.005);
}

/**
 * Willpower is resolve under fire. It refills energy each combat round (3% of the
 * maximum, plus 0.2% per point) and turns aside damage over time (1% per point).
 * Neither has a ceiling; the damage-taken factor floors at zero, so resolve stops
 * at ignoring damage over time and never turns into healing. It shares no lever
 * with another attribute.
 */
export function willpowerEnergyShare(wil: number): number {
  return 0.03 + Math.max(0, wil) * 0.002;
}

export function willpowerDotFactor(wil: number): number {
  return Math.max(0, 1 - Math.max(0, wil) * 0.01);
}

export function deriveStats(
  char: Character,
  bonuses: ItemBonuses,
  masteryBonus = 0,
  companion: CompanionModifier | null = null,
  speciesPercent: Partial<Attributes> | null = null,
): DerivedStats {
  const attrs = applySpeciesPercent(effectiveAttributes(char.attrs, bonuses), speciesPercent);
  const maxHp = Math.round((60 + char.level * 10 + attrs.vit * 12 + bonuses.hp) * companionFactor(companion, 'health'));
  const maxEnergy = Math.round(24 + char.level * 2 + attrs.wis * 3 + bonuses.energy);
  const maxStamina = Math.round(40 + char.level * 2 + attrs.end * 4);
  const attack = Math.round(
    (6 + char.level * 1.2 + attrs.str * 1.6 + attrs.dex * 0.6 + bonuses.attack) * companionFactor(companion, 'attack'),
  );
  const spellPower = Math.round(
    (5 + char.level * 1.2 + attrs.int * 1.7 + attrs.wis * 0.8 + bonuses.power) * companionFactor(companion, 'spellPower'),
  );
  const defense = Math.round((4 + char.level * 0.8 + attrs.vit * 0.9 + bonuses.defense) * companionFactor(companion, 'defense'));
  // Crit and evasion have no ceiling: perception and agility keep paying. A value
  // at or above 1 means the roll always succeeds, and the floor keeps it positive.
  const crit = Math.max(0, 0.04 + attrs.per * 0.006 + bonuses.crit);
  const evasion = Math.max(0, 0.03 + attrs.agi * 0.005 + bonuses.evasion);
  const speed = (attrs.agi * 1.2 + attrs.dex * 0.4) * companionFactor(companion, 'speed');
  const attrSum = ATTR_KEYS.reduce((s, k) => s + attrs[k], 0);
  const power = Math.round(char.level * 10 + attrSum * 2 + bonuses.gearScore + masteryBonus);
  const energyRegen = Math.round(maxEnergy * willpowerEnergyShare(attrs.wil));
  const dotResist = Number((1 - willpowerDotFactor(attrs.wil)).toFixed(2));
  return {
    maxHp,
    maxEnergy,
    maxStamina,
    attack,
    spellPower,
    defense,
    crit,
    evasion,
    speed,
    energyRegen,
    dotResist,
    gearScore: bonuses.gearScore,
    power,
    attrs,
  };
}

export function mitigation(defense: number): number {
  return 100 / (100 + Math.max(0, defense) * 1.6);
}

export function elementMultiplier(element: Element | undefined, weak: Element[], resist: Element[]): number {
  if (!element) return 1;
  if (weak.includes(element)) return 1.5;
  if (resist.includes(element)) return 0.55;
  return 1;
}

export interface StatusMods {
  attackMult: number;
  defenseMult: number;
  evasionAdd: number;
  damageTakenMult: number;
  silenced: boolean;
  dots: { status: StatusInstance; damage: number }[];
  regen: number;
}

export function statusMods(statuses: StatusInstance[]): StatusMods {
  const mods: StatusMods = {
    attackMult: 1,
    defenseMult: 1,
    evasionAdd: 0,
    damageTakenMult: 1,
    silenced: false,
    dots: [],
    regen: 0,
  };
  for (const s of statuses) {
    switch (s.id) {
      case 'surge':
        mods.attackMult += s.power ?? 0.3;
        break;
      case 'bloodlust':
        mods.attackMult += s.power ?? 0.2;
        break;
      case 'ascension':
        mods.attackMult += s.power ?? 0.25;
        mods.defenseMult += s.power ?? 0.25;
        break;
      case 'fortify':
        mods.defenseMult += s.power ?? 0.4;
        break;
      case 'flow':
      case 'clones':
        mods.evasionAdd += s.power ?? 0.1;
        break;
      case 'haste':
        mods.evasionAdd += s.power ?? 0.25;
        break;
      case 'slow':
      case 'bound':
        mods.evasionAdd -= s.power ?? 0.25;
        break;
      case 'stagger':
        mods.defenseMult -= s.power ?? 0.15;
        mods.evasionAdd -= s.power ?? 0.15;
        break;
      case 'mark':
        mods.damageTakenMult += (s.power ?? 0.15) * (s.stacks ?? 1);
        break;
      case 'weaken':
        mods.attackMult -= s.power ?? 0.25;
        break;
      case 'silence':
        mods.silenced = true;
        break;
      case 'regen':
        mods.regen += (s.power ?? 20) * (s.stacks ?? 1);
        break;
      default:
        if (s.kind === 'dot') mods.dots.push({ status: s, damage: s.damage ?? 5 });
    }
  }
  mods.attackMult = Math.max(0.1, mods.attackMult);
  mods.defenseMult = Math.max(0.1, mods.defenseMult);
  mods.evasionAdd = Math.max(-0.9, mods.evasionAdd);
  return mods;
}

export function itemUpgradeMultiplier(upgrade: number): number {
  return 1 + upgrade * 0.08;
}

export function sellValue(item: ItemInstance): number {
  const base = 12 + item.tier * 26;
  const rarityFactor = 1 + item.affixes.length * 0.18;
  return Math.max(4, Math.round(base * rarityFactor * itemUpgradeMultiplier(item.upgrade)));
}
