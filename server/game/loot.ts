/** Server-side item generation. All randomness lives here, never on the client. */
import { AFFIXES, ITEM_BY_ID, RARITIES, RARITY_BY_ID } from '../content/items.ts';
import type { AffixRoll, ItemInstance, LootEntry, RarityId, StatKey } from '../core.ts';
import { chance, pick, rollInt, uid, weightedPick } from '../core.ts';

export function rollRarity(luck = 0, bonus = 0): RarityId {
  const entries = RARITIES.map((r, index) => {
    const bias = 1 + (luck + bonus) * index * 0.35;
    return { item: r.id, weight: r.weight * Math.max(0.25, bias) };
  });
  return weightedPick(entries);
}

function rollAffix(tier: number): AffixRoll {
  const def = weightedPick(AFFIXES.map((a) => ({ item: a, weight: a.weight })));
  const raw = rollInt(def.min, def.max);
  const scaled = Math.max(1, Math.round(raw * (1 + tier * 0.3)));
  const value = def.percent ? Number((raw / 100).toFixed(3)) : scaled;
  return {
    id: def.id,
    label: def.percent ? `${def.label} +${raw}%` : `${def.label} +${scaled}`,
    stat: def.stat as StatKey,
    value,
  };
}

export function generateItem(templateId: string, rarity: RarityId = 'common', luck = 0): ItemInstance {
  const template = ITEM_BY_ID.get(templateId);
  if (!template) throw new Error(`Unknown item template: ${templateId}`);
  const rarityDef = RARITY_BY_ID.get(rarity) ?? RARITY_BY_ID.get('common')!;
  // Luck may lift a rolled item's quality, never lower it: a drop that already
  // rolled rare cannot become common because of the very luck that earned it.
  let finalRarity = rarityDef;
  if (luck > 0 && chance(luck * 0.03)) {
    const candidate = RARITY_BY_ID.get(rollRarity(luck));
    if (candidate && RARITIES.findIndex((r) => r.id === candidate.id) > RARITIES.findIndex((r) => r.id === rarityDef.id)) {
      finalRarity = candidate;
    }
  }
  const affixes: AffixRoll[] = [];
  for (let i = 0; i < finalRarity.affixes; i++) {
    const roll = rollAffix(template.tier);
    if (!affixes.some((a) => a.stat === roll.stat)) affixes.push(roll);
    else i--;
  }
  return {
    id: uid(),
    templateId: template.id,
    name: template.name,
    slot: template.slot,
    kind: template.kind,
    rarity: finalRarity.id,
    tier: template.tier,
    power: Math.round(template.power * finalRarity.multiplier),
    defense: Math.round(template.defense * finalRarity.multiplier),
    upgrade: 0,
    affixes,
    element: template.element,
    minLevel: template.minLevel,
    icon: template.icon,
    desc: template.desc,
    effect: template.effect,
    setId: template.setId,
  };
}

export function rollLootTable(entries: LootEntry[], luck = 0, dropMultiplier = 1): ItemInstance[] {
  const factor = Number.isFinite(dropMultiplier) && dropMultiplier > 0 ? dropMultiplier : 1;
  const out: ItemInstance[] = [];
  for (const entry of entries) {
    if (chance(Math.min(1, entry.chance * factor))) {
      const rarity = rollRarity(luck, entry.rarityBonus ?? 0);
      out.push(generateItem(entry.templateId, rarity, luck));
    }
  }
  return out;
}

export function randomConsumable(tier: number): ItemInstance {
  const pool =
    tier >= 3
      ? ['greater-potion', 'greater-potion', 'energy-tonic', 'insight-tonic', 'antidote']
      : ['minor-potion', 'minor-potion', 'energy-tonic', 'antidote'];
  return generateItem(pick(pool), 'common');
}

export function randomMaterial(tier: number): ItemInstance {
  const pool =
    tier >= 4
      ? ['void-shard', 'star-metal']
      : tier >= 3
        ? ['spirit-ember', 'star-metal', 'aether-dust']
        : tier >= 2
          ? ['star-metal', 'aether-dust', 'iron-ore']
          : ['aether-dust', 'iron-ore', 'beast-hide'];
  return generateItem(pick(pool), 'common');
}

export function rarityColor(rarity: RarityId): string {
  return RARITY_BY_ID.get(rarity)?.color ?? '#9aa4b2';
}
