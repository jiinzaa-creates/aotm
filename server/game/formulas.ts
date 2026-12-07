/** Single source of truth for every number the game derives. */
import type { Attributes, Character, Element, ItemInstance, StatusInstance } from '../core.ts';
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
  gearScore: number;
  power: number;
  attrs: Attributes;
}

export function effectiveAttributes(base: Attributes, bonuses: ItemBonuses): Attributes {
  const out = { ...base };
  for (const key of ATTR_KEYS) out[key] += bonuses.attrs[key] ?? 0;
  return out;
}

export function xpToNext(level: number): number {
  return Math.round(80 * Math.pow(level, 1.7));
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

export function deriveStats(char: Character, bonuses: ItemBonuses, masteryBonus = 0): DerivedStats {
  const attrs = effectiveAttributes(char.attrs, bonuses);
  const maxHp = Math.round(60 + char.level * 10 + attrs.vit * 12 + bonuses.hp);
  const maxEnergy = Math.round(24 + char.level * 2 + attrs.wis * 3 + bonuses.energy);
  const maxStamina = Math.round(40 + char.level * 2 + attrs.end * 4);
  const attack = Math.round(6 + char.level * 1.2 + attrs.str * 1.6 + attrs.dex * 0.6 + bonuses.attack);
  const spellPower = Math.round(5 + char.level * 1.2 + attrs.int * 1.7 + attrs.wis * 0.8 + bonuses.power);
  const defense = Math.round(4 + char.level * 0.8 + attrs.vit * 0.9 + bonuses.defense);
  const crit = clamp(0.04 + attrs.per * 0.006 + bonuses.crit, 0, 0.55);
  const evasion = clamp(0.03 + attrs.agi * 0.005 + bonuses.evasion, 0, 0.4);
  const speed = attrs.agi * 1.2 + attrs.dex * 0.4;
  const attrSum = ATTR_KEYS.reduce((s, k) => s + attrs[k], 0);
  const power = Math.round(char.level * 10 + attrSum * 2 + bonuses.gearScore + masteryBonus);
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
      case 'mark':
        mods.damageTakenMult += s.power ?? 0.15;
        break;
      case 'weaken':
        mods.attackMult -= s.power ?? 0.25;
        break;
      case 'silence':
        mods.silenced = true;
        break;
      case 'regen':
        mods.regen += s.power ?? 20;
        break;
      default:
        if (s.kind === 'dot') mods.dots.push({ status: s, damage: s.damage ?? 5 });
    }
  }
  mods.attackMult = Math.max(0.1, mods.attackMult);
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
