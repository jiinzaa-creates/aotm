import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Bar,
  Chip,
  Empty,
  FilterChips,
  Group,
  Panel,
  QtyUse,
  RarityChip,
  SearchInput,
  Segmented,
  Sigil,
  SortSelect,
  Toolbar,
  formatCount,
  makeMatcher,
  rarityColor,
  rarityLabel,
  rarityRank,
  slotName,
  useCollapse,
  useUiPref,
} from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { http } from '../api.ts';
import { effective, gearStat, repairShortfall } from '../item-stats.ts';
import type { AvatarView, Codex, ItemView } from '../types.ts';
import './Inventory.css';

type KindFilter = 'all' | 'equipment' | 'consumable' | 'material' | 'manual';
type SortId = 'rarity' | 'tier' | 'stats' | 'value' | 'name' | 'newest';
type GroupBy = 'slot' | 'kind' | 'none';

const SLOTS = ['weapon', 'head', 'chest', 'legs', 'hands', 'feet', 'ring', 'amulet', 'relic'];
const EQUIPMENT_KINDS = ['weapon', 'armor', 'accessory', 'relic'];
const KIND_ORDER = ['weapon', 'armor', 'accessory', 'relic', 'consumable', 'material', 'manual'];
const KIND_LABELS: Record<string, string> = {
  weapon: 'Weapon',
  armor: 'Armor',
  accessory: 'Accessory',
  relic: 'Relic',
  consumable: 'Consumable',
  material: 'Material',
  manual: 'Manual',
};

const SORTS: { id: SortId; label: string }[] = [
  { id: 'rarity', label: 'Rarity' },
  { id: 'tier', label: 'Tier' },
  { id: 'stats', label: 'Power + defence' },
  { id: 'value', label: 'Value' },
  { id: 'name', label: 'Name' },
  { id: 'newest', label: 'Newest' },
];

const EQUIPPABLE_SLOTS = new Set(SLOTS);
/** Affix stats stored as whole percents on the server. */
const PERCENT_AFFIXES = new Set(['crit', 'evasion']);

const isEquipment = (item: ItemView) => EQUIPMENT_KINDS.includes(item.kind);
const hasSlot = (item: ItemView) => EQUIPPABLE_SLOTS.has(item.slot);
const affixValue = (affix: { stat: string; value: number }) =>
  `+${affix.value}${PERCENT_AFFIXES.has(affix.stat) ? '%' : ''}`;

/** The Character sheet sends the player here with `#inventory?item=<id>`. */
function focusFromHash(): string | null {
  const match = window.location.hash.match(/^#inventory\?item=([^&]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    // A malformed escape sequence is not a real item id; land on the empty bag.
    return null;
  }
}

function scrollToDetails(): void {
  // Instant, not smooth: a smooth scroll is a no-op where the browser reduces
  // motion, and the point is that the details are reachable at all.
  document.getElementById('item-detail')?.scrollIntoView({ block: 'start' });
}
const isUsable = (item: ItemView) =>
  item.kind === 'consumable' || item.kind === 'manual' || Boolean(item.effect?.teaches);

function kindOf(item: ItemView): KindFilter {
  if (isEquipment(item)) return 'equipment';
  if (item.kind === 'consumable' || item.kind === 'material' || item.kind === 'manual') return item.kind;
  return 'material';
}

function BagCard({
  item,
  level,
  selected,
  busy,
  onSelect,
  onEquip,
  onUnequip,
}: {
  item: ItemView;
  level: number;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onEquip: () => void;
  onUnequip: () => void;
}) {
  const color = rarityColor(item.rarity);
  const equipment = isEquipment(item);
  const locked = item.minLevel > level;
  const noSlot = equipment && !hasSlot(item);
  const blocked = busy || (!item.equipped && (locked || noSlot));
  const actionLabel = item.equipped ? 'Unequip' : noSlot ? 'No slot' : locked ? `Needs L${item.minLevel}` : 'Equip';
  const actionTitle = busy
    ? 'Working…'
    : item.equipped
      ? `Unequip ${item.name}`
      : noSlot
        ? 'Cannot equip — no slot'
        : locked
          ? `Requires level ${item.minLevel}`
          : `Equip ${item.name}`;
  return (
    <article
      className={`bag-card ${selected ? 'selected' : ''} ${item.equipped ? 'equipped' : ''}`}
      style={{ borderColor: `${color}55` }}
    >
      <button
        type="button"
        className="bag-card-select"
        onClick={onSelect}
        aria-pressed={selected}
        title={`${item.name} — ${rarityLabel(item.rarity)} ${item.kind}`}
      >
        <span className="bag-card-icon" style={{ color }}>
          <Glyph name={item.icon} size={22} />
        </span>
        <span className="bag-card-body">
          <span className="bag-card-name" style={{ color }}>
            {item.name}
            {item.upgrade > 0 ? ` +${item.upgrade}` : ''}
          </span>
          <span className="bag-card-chips">
            <RarityChip rarity={item.rarity} />
            <span className="chip">tier {item.tier}</span>
            {item.qty > 1 && <span className="chip">×{item.qty}</span>}
            {locked && <span className="chip bag-lock">needs level {item.minLevel}</span>}
            {item.durability !== undefined && item.durability <= 0 && (
              <span className="chip bag-lock">BROKEN</span>
            )}
          </span>
          <span className="bag-card-foot fineprint">
            {slotName(item.slot)} · {formatCount(item.value)}g sell value
          </span>
          {equipment && (
            <span className="bag-card-stats mono">
              Pwr {gearStat(item.power, item.upgrade, item.durability)} · Def{' '}
              {gearStat(item.defense, item.upgrade, item.durability)}
            </span>
          )}
        </span>
      </button>
      {item.equipped && <span className="bag-equipped">EQUIPPED</span>}
      {item.kept && <span className="bag-equipped">KEPT</span>}
      {equipment && (
        <div className="bag-card-actions">
          <button
            type="button"
            className={`btn tiny ${item.equipped ? 'ghost' : ''}`}
            disabled={blocked}
            title={actionTitle}
            aria-label={actionTitle}
            onClick={item.equipped ? onUnequip : onEquip}
          >
            {actionLabel}
          </button>
        </div>
      )}
    </article>
  );
}

type LoadoutReport = {
  message: string;
  skipped: { slot: string; name: string; reason: string }[];
};

/** Four cards, one per fixed position. Save reads the server's current equipment. */
function LoadoutStrip({ game }: { game: PanelProps['game'] }) {
  const view = game.state?.loadouts;
  const [newNames, setNewNames] = useState(['', '', '', '']);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [report, setReport] = useState<LoadoutReport | null>(null);
  if (!view) return null;

  const saved = new Map(view.loadouts.map((loadout) => [loadout.position, loadout]));

  async function saveCurrent(position: number) {
    const existing = saved.get(position);
    const filled = existing?.slots.filter((slot) => slot.savedName).length ?? 0;
    if (existing && filled > 0 && !window.confirm(`Overwrite “${existing.name}” with what you wear now?`)) return;
    const name = existing?.name ?? newNames[position]?.trim() ?? `Loadout ${position + 1}`;
    const result = await game.act('/api/loadouts/save', {
      position,
      name: name || `Loadout ${position + 1}`,
    });
    if (result) setReport({ message: String(result.message ?? 'Loadout saved.'), skipped: [] });
  }

  async function apply(loadout: NonNullable<ReturnType<typeof saved.get>>) {
    const result = await game.act(`/api/loadouts/${encodeURIComponent(loadout.id)}/apply`);
    if (!result) return;
    const raw = Array.isArray(result.skipped) ? result.skipped : [];
    setReport({
      message: String(result.message ?? 'Loadout applied.'),
      skipped: raw.map((entry) => {
        const row = entry as { slot?: unknown; name?: unknown; reason?: unknown };
        return {
          slot: String(row.slot ?? ''),
          name: String(row.name ?? 'Unknown item'),
          reason: String(row.reason ?? 'Not available.'),
        };
      }),
    });
  }

  async function remove(loadout: NonNullable<ReturnType<typeof saved.get>>) {
    if (!window.confirm(`Delete “${loadout.name}”? The equipment itself stays in your bag.`)) return;
    const result = await game.act(`/api/loadouts/${encodeURIComponent(loadout.id)}/delete`);
    if (result) setReport({ message: String(result.message ?? 'Loadout deleted.'), skipped: [] });
  }

  async function rename(loadout: NonNullable<ReturnType<typeof saved.get>>) {
    const result = await game.act(`/api/loadouts/${encodeURIComponent(loadout.id)}/rename`, { name: renameText });
    if (result) {
      setRenameId(null);
      setReport({ message: String(result.message ?? 'Loadout renamed.'), skipped: [] });
    }
  }

  return (
    <Panel
      title="Loadouts"
      kicker={`${view.loadouts.length} of ${view.max} saved · free forever`}
      className="loadout-panel"
    >
      <p className="fineprint">
        A loadout remembers where your gear sat, not the gear itself. Save what you wear now, then swap arrangements
        without touching the bag nine times. Only items you still own can go on. A missing, listed or out-levelled
        piece is reported and left off; the slot you wear stays as it was. An empty slot takes that piece off when you
        apply the loadout.
      </p>
      <div className="loadout-grid">
        {Array.from({ length: view.max }, (_, position) => {
          const loadout = saved.get(position);
          const blocked = loadout?.slots.filter((slot) => slot.status !== 'present' && slot.status !== 'empty').length ?? 0;
          return (
            <article key={position} className={`loadout-card ${loadout ? 'filled' : ''}`}>
              <div className="loadout-card-head">
                <strong>{loadout?.name ?? `Position ${position + 1}`}</strong>
                <Chip>{loadout ? (blocked > 0 ? `${blocked} blocked` : 'ready') : 'empty'}</Chip>
              </div>
              {loadout ? (
                <>
                  <div className="loadout-slots" aria-label={`${loadout.name} slots`}>
                    {loadout.slots.map((slot) => (
                      <span
                        key={slot.slot}
                        className={`loadout-slot ${slot.status}`}
                        title={
                          slot.status === 'empty'
                            ? `${slot.label}: empty — takes this piece off when applied`
                            : `${slot.label}: ${slot.savedName ?? 'empty'}${slot.reason ? ` — ${slot.reason}` : ''}`
                        }
                      >
                        {slot.item ? (
                          <Glyph name={slot.item.icon} size={16} />
                        ) : (
                          <span aria-hidden="true">{slot.status === 'empty' ? '·' : '!'}</span>
                        )}
                        {slot.status === 'empty' && (
                          <span className="sr-only">empty, takes this piece off when applied: </span>
                        )}
                        <span className="loadout-slot-name">{slot.label}</span>
                      </span>
                    ))}
                  </div>
                  {blocked > 0 && (
                    <p className="fineprint loadout-blocked">
                      {loadout.slots
                        .filter((slot) => slot.status !== 'present' && slot.status !== 'empty')
                        .map((slot, index) => (
                          <span key={slot.slot}>
                            {index > 0 ? ' · ' : ''}
                            {slot.label}: <s>{slot.savedName ?? 'Unknown item'}</s> —{' '}
                            {slot.reason ?? 'not available'}
                          </span>
                        ))}
                    </p>
                  )}
                  {renameId === loadout.id ? (
                    <div className="loadout-rename">
                      <input
                        value={renameText}
                        maxLength={24}
                        aria-label={`Rename ${loadout.name}`}
                        onChange={(event) => setRenameText(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void rename(loadout);
                          if (event.key === 'Escape') setRenameId(null);
                        }}
                      />
                      <button className="btn tiny" disabled={game.busy} onClick={() => void rename(loadout)}>
                        Save
                      </button>
                      <button className="btn tiny ghost" disabled={game.busy} onClick={() => setRenameId(null)}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="loadout-actions">
                      <button className="btn tiny" disabled={game.busy} onClick={() => void apply(loadout)}>
                        Apply
                      </button>
                      <button className="btn tiny ghost" disabled={game.busy} onClick={() => void saveCurrent(position)}>
                        Save current
                      </button>
                      <button
                        className="btn tiny ghost"
                        disabled={game.busy}
                        onClick={() => {
                          setRenameId(loadout.id);
                          setRenameText(loadout.name);
                        }}
                      >
                        Rename
                      </button>
                      <button className="btn tiny ghost" disabled={game.busy} onClick={() => void remove(loadout)}>
                        Delete
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="loadout-empty">
                  <input
                    value={newNames[position] ?? ''}
                    maxLength={24}
                    placeholder={`Loadout ${position + 1}`}
                    aria-label={`Name for loadout position ${position + 1}`}
                    onChange={(event) =>
                      setNewNames((prev) => prev.map((entry, index) => (index === position ? event.target.value : entry)))
                    }
                  />
                  <button className="btn tiny" disabled={game.busy} onClick={() => void saveCurrent(position)}>
                    Save current
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {report && (
        <div className="loadout-report" role="status">
          <strong>{report.message}</strong>
          {report.skipped.length > 0 && (
            <ul>
              {report.skipped.map((entry) => (
                <li key={`${entry.slot}-${entry.name}`}>
                  {entry.slot}: {entry.name} — {entry.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}

export default function InventoryPanel({ game }: PanelProps) {
  const state = game.state!;
  const items = state.inventory.items;
  const buybackEntries = state.buybackShelf ?? [];

  // The layered look and the wardrobe overrides come from the server's avatar
  // view, so a thumbnail here is the same art the character sheet draws.
  const [avatarView, setAvatarView] = useState<AvatarView | null>(null);
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(new Set());
  const [lookSlot, setLookSlot] = useState<string | null>(null);
  // The equipped rows are the truth of what is worn: re-read the portrait when
  // they change so a slot never keeps showing the piece that was just taken off.
  const equippedKey = SLOTS.map((slot) => state.inventory.equipped[slot]?.inventoryId ?? '').join(',');
  const loadAvatar = useCallback(() => {
    http<{ avatar: AvatarView }>(`/api/profile/${encodeURIComponent(state.character.name)}`)
      .then((data) => {
        setAvatarView(data.avatar);
        setFailedThumbs(new Set());
      })
      .catch(() => setAvatarView(null));
  }, [state.character.name]);
  useEffect(() => {
    loadAvatar();
  }, [loadAvatar, equippedKey]);

  async function setLook(slot: string, inventoryId: string) {
    await game.act('/api/wardrobe/set', { slot, source: 'item', sourceId: inventoryId });
    setLookSlot(null);
    loadAvatar();
  }

  async function clearLook(slot: string) {
    await game.act('/api/wardrobe/clear', { slot });
    loadAvatar();
  }

  const [filter, setFilter] = useUiPref<KindFilter>('inventory.kind', 'all');
  const [sort, setSort] = useUiPref<SortId>('inventory.sort', 'rarity');
  const [groupBy, setGroupBy] = useUiPref<GroupBy>('inventory.group', 'slot');
  const [usableOnly, setUsableOnly] = useUiPref<boolean>('inventory.usable', false);
  const [hideEquipped, setHideEquipped] = useUiPref<boolean>('inventory.hideEquipped', false);
  const [keptOnly, setKeptOnly] = useUiPref<boolean>('inventory.keptOnly', false);
  const [search, setSearch] = useUiPref<string>('inventory.search', '');
  const [craftOrder, setCraftOrder] = useUiPref<'ready' | 'all'>('inventory.craftOrder', 'ready');
  const [craftTrade, setCraftTrade] = useUiPref<'all' | 'smithing' | 'alchemy'>('inventory.craftTrade', 'all');
  const collapse = useCollapse('inventory');

  const [selectedId, setSelectedId] = useState<string | null>(() => focusFromHash());
  const [focusOnArrival] = useState(() => selectedId !== null);
  const [price, setPrice] = useState(0);
  const [codex, setCodex] = useState<Codex | null>(null);
  const [codexError, setCodexError] = useState('');

  // Arriving from the Character sheet: the details panel may sit below the
  // whole bag, so bring it into view once after the first paint.
  useEffect(() => {
    if (!focusOnArrival) return;
    const timer = window.setTimeout(scrollToDetails, 80);
    return () => window.clearTimeout(timer);
  }, [focusOnArrival]);

  useEffect(() => {
    let cancelled = false;
    http<Codex>('/api/codex')
      .then((next) => {
        if (!cancelled) setCodex(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setCodexError(err instanceof Error ? err.message : 'Recipes are unavailable.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = useMemo(() => items.find((item) => item.inventoryId === selectedId) ?? null, [items, selectedId]);

  const matches = useMemo(() => makeMatcher(search), [search]);
  const searched = useMemo(
    () => items.filter((item) => matches(item.name, item.kind, item.slotLabel, item.rarity, item.tier, item.desc)),
    [items, matches],
  );

  const counts = useMemo(() => {
    const result: Record<KindFilter, number> = {
      all: searched.length,
      equipment: 0,
      consumable: 0,
      material: 0,
      manual: 0,
    };
    for (const item of searched) result[kindOf(item)] += 1;
    return result;
  }, [searched]);

  const visible = useMemo(() => {
    const rows = searched.filter((item) => {
      if (filter !== 'all' && kindOf(item) !== filter) return false;
      if (usableOnly && !isUsable(item)) return false;
      if (hideEquipped && item.equipped) return false;
      if (keptOnly && !item.kept) return false;
      return true;
    });
    const order = new Map(items.map((item, index) => [item.inventoryId, index]));
    const compare = (a: ItemView, b: ItemView): number => {
      switch (sort) {
        case 'tier':
          return b.tier - a.tier || a.name.localeCompare(b.name);
        case 'stats':
          return (
            gearStat(b.power, b.upgrade, b.durability) +
              gearStat(b.defense, b.upgrade, b.durability) -
              (gearStat(a.power, a.upgrade, a.durability) + gearStat(a.defense, a.upgrade, a.durability)) ||
            a.name.localeCompare(b.name)
          );
        case 'value':
          return b.value * b.qty - a.value * a.qty || a.name.localeCompare(b.name);
        case 'name':
          return a.name.localeCompare(b.name);
        case 'newest':
          // No per-instance timestamp reaches the client; the server sends every
          // owned row in pickup order, oldest first and newest last.
          return (order.get(b.inventoryId) ?? 0) - (order.get(a.inventoryId) ?? 0) || a.name.localeCompare(b.name);
        case 'rarity':
        default:
          return rarityRank(b.rarity) - rarityRank(a.rarity) || b.tier - a.tier || a.name.localeCompare(b.name);
      }
    };
    return [...rows].sort(compare);
  }, [searched, filter, usableOnly, hideEquipped, keptOnly, sort, items]);

  const groups = useMemo(() => {
    if (groupBy === 'none') return [{ id: 'all', label: 'All items', rows: visible }];
    const buckets = new Map<string, ItemView[]>();
    for (const item of visible) {
      const rawSlot = item.slot && item.slot !== 'none' ? item.slot : 'misc';
      const key = groupBy === 'slot' ? rawSlot : item.kind || 'other';
      const bucket = buckets.get(key);
      if (bucket) bucket.push(item);
      else buckets.set(key, [item]);
    }
    const order = groupBy === 'slot' ? SLOTS : KIND_ORDER;
    return [...buckets.entries()]
      .sort((a, b) => {
        const ai = order.indexOf(a[0]);
        const bi = order.indexOf(b[0]);
        return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
      })
      .map(([key, rows]) => ({
        id: key,
        label:
          groupBy === 'slot'
            ? key === 'misc'
              ? 'No slot'
              : key.charAt(0).toUpperCase() + key.slice(1)
            : (KIND_LABELS[key] ?? key),
        rows,
      }));
  }, [visible, groupBy]);

  const equippedSame = selected ? (state.inventory.equipped[selected.slot] ?? null) : null;
  const repairAllCost = Object.values(state.inventory.equipped).reduce(
    (sum, item) => sum + (item?.repairCost ?? 0),
    0,
  );
  const repairAllShort = repairShortfall(repairAllCost, state.character.gold);
  const selectedRepairCost = selected?.repairCost ?? 0;
  const selectedRepairShort = repairShortfall(selectedRepairCost, state.character.gold);
  const implemented = (item: ItemView) => isEquipment(item);
  // What using the selected consumable would do right now. The quantity chooser
  // uses this for its smart default and its live preview.
  const hpDeficit = Math.max(0, state.character.maxHp - state.character.hp);
  const energyDeficit = Math.max(0, state.character.maxEnergy - state.character.energy);
  const staminaDeficit = Math.max(0, state.character.maxStamina - state.character.stamina);
  const heal = selected?.kind === 'consumable' ? (selected.effect?.heal ?? 0) : 0;
  const energyGain = selected?.kind === 'consumable' ? (selected.effect?.energy ?? 0) : 0;
  const staminaGain = selected?.kind === 'consumable' ? (selected.effect?.stamina ?? 0) : 0;
  const xpGain = selected?.kind === 'consumable' ? (selected.effect?.xp ?? 0) : 0;
  const cure = selected?.kind === 'consumable' ? Boolean(selected.effect?.cure) : false;
  const restores = Boolean(heal || energyGain || staminaGain);
  const usefulUnits = restores
    ? Math.max(
        heal ? Math.ceil(hpDeficit / heal) : 0,
        energyGain ? Math.ceil(energyDeficit / energyGain) : 0,
        staminaGain ? Math.ceil(staminaDeficit / staminaGain) : 0,
      )
    : cure
      ? 0
      : xpGain
        ? Number.POSITIVE_INFINITY
        : 0;
  const useBlocked =
    selected?.kind !== 'consumable'
      ? ''
      : selected.minLevel > state.character.level
        ? `Requires level ${selected.minLevel}.`
        : usefulUnits === 0
          ? heal
            ? 'You are already at full health.'
            : energyGain
              ? 'Your energy is already full.'
              : staminaGain
                ? 'Your stamina is already full.'
                : cure
                  ? 'There is nothing to cure outside a fight.'
                  : 'Nothing would change.'
          : '';
  const usePreview = (qty: number, stopAtFull: boolean): string => {
    const units = stopAtFull && Number.isFinite(usefulUnits) ? Math.min(qty, Math.max(1, usefulUnits)) : qty;
    const parts: string[] = [];
    const healed = Math.min(heal * units, hpDeficit);
    const energised = Math.min(energyGain * units, energyDeficit);
    const rested = Math.min(staminaGain * units, staminaDeficit);
    if (healed > 0) parts.push(`${healed} health`);
    if (energised > 0) parts.push(`${energised} energy`);
    if (rested > 0) parts.push(`${rested} stamina`);
    if (xpGain) {
      const gained = xpGain * units;
      const levelUp = state.character.xp + gained >= state.character.xpNeeded;
      parts.push(`+${gained} XP${levelUp ? ' · levels up' : ''}`);
    }
    if (cure && restores) parts.push('cures afflictions');
    if (parts.length === 0) parts.push('nothing would change');
    return `${units} × ${selected?.name ?? 'item'} — ${parts.join(', ')}`;
  };

  /** Selection never resets on a state refresh; only an explicit tap changes it. */
  function selectItem(item: ItemView, scroll = false) {
    setSelectedId(item.inventoryId);
    setPrice(Math.max(1, item.value * item.qty));
    if (scroll) window.setTimeout(scrollToDetails, 0);
  }

  const enhanceCost = selected ? 40 * selected.tier * (selected.upgrade + 1) : 0;
  const enhanceDust = selected ? 1 + Math.floor(selected.upgrade / 2) + selected.tier : 0;
  const enhanceChance = selected ? Math.max(35, Math.round((0.95 - selected.upgrade * 0.06) * 100)) : 0;
  const enhanceMaxed = selected ? selected.upgrade >= 10 : false;
  const enhanceDustOwned = items
    .filter((item) => item.templateId === 'aether-dust' && !item.kept)
    .reduce((sum, item) => sum + item.qty, 0);
  const enhanceGoldOk = selected ? state.character.gold >= enhanceCost : true;
  const enhanceDustOk = selected ? enhanceDustOwned >= enhanceDust : true;
  const enhanceBlocked = selected ? !enhanceGoldOk || !enhanceDustOk : false;

  /* ------------------------------------------------------------- crafting -- */

  const ownedByTemplate = useMemo(() => {
    const owned = new Map<string, number>();
    for (const item of items) owned.set(item.templateId, (owned.get(item.templateId) ?? 0) + item.qty);
    return owned;
  }, [items]);
  const unkeptByTemplate = useMemo(() => {
    const owned = new Map<string, number>();
    for (const item of items) if (!item.kept) owned.set(item.templateId, (owned.get(item.templateId) ?? 0) + item.qty);
    return owned;
  }, [items]);

  const itemName = useMemo(() => new Map((codex?.items ?? []).map((entry) => [entry.id, entry.name])), [codex]);

  const tradeTiers = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of state.character.professionDetail ?? []) map.set(entry.id, entry.tier);
    return map;
  }, [state.character.professionDetail]);

  const recipes = useMemo(() => {
    const qualityTable = codex?.crafting?.quality ?? [];
    const refundTable = codex?.crafting?.refund ?? [];
    const alchemyBonusTier = codex?.crafting?.alchemyBonusTier ?? 4;
    return (codex?.recipes ?? []).map((recipe) => {
      const materials = recipe.materials.map((material) => ({
        id: material.id,
        name: itemName.get(material.id) ?? material.id,
        qty: material.qty,
        owned: ownedByTemplate.get(material.id) ?? 0,
        unkept: unkeptByTemplate.get(material.id) ?? 0,
      }));
      const missing = materials.filter((material) => material.unkept < material.qty);
      const levelOk = state.character.level >= recipe.minLevel;
      const goldOk = state.character.gold >= recipe.gold;
      const tradeTier = tradeTiers.get(recipe.profession) ?? 1;
      // The server sends the exact refusal; the bench never guesses a gate.
      const locked = recipe.learned === false || tradeTier < recipe.tier;
      const unlock =
        recipe.learned === false
          ? recipe.unlock
          : tradeTier < recipe.tier
            ? `Requires ${recipe.profession} tier ${recipe.tier}.`
            : null;
      const chances = qualityTable.find((entry) => entry.tier === tradeTier)?.chances ?? [];
      const refund = refundTable.find((entry) => entry.tier === tradeTier)?.chance ?? 0;
      const bonusDose = recipe.profession === 'alchemy' && recipe.qty >= 2 && tradeTier >= alchemyBonusTier;
      return {
        ...recipe,
        outputName: itemName.get(recipe.output) ?? recipe.output,
        materials,
        missing,
        levelOk,
        goldOk,
        tradeTier,
        locked,
        unlock,
        chances,
        refund,
        bonusDose,
        can: !locked && levelOk && goldOk && missing.length === 0,
      };
    });
  }, [codex, itemName, ownedByTemplate, state.character.level, state.character.gold, tradeTiers]);

  const readyCount = recipes.filter((recipe) => recipe.can).length;
  const orderedRecipes = useMemo(() => {
    const rows = recipes.filter((recipe) => craftTrade === 'all' || recipe.profession === craftTrade);
    rows.sort((a, b) => {
      // Under "Craftable first" the craftable recipes hold the top of the whole
      // list, not only the top of their own trade and tier.
      if (craftOrder === 'ready' && a.can !== b.can) return a.can ? -1 : 1;
      if (a.profession !== b.profession) return a.profession.localeCompare(b.profession);
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.locked !== b.locked) return a.locked ? 1 : -1;
      return Number(a.can) === Number(b.can) ? a.name.localeCompare(b.name) : a.can ? -1 : 1;
    });
    return craftOrder === 'ready'
      ? rows.filter((recipe) => recipe.locked || recipe.can || recipe.missing.length <= 2)
      : rows;
  }, [recipes, craftOrder, craftTrade]);

  return (
    <div className="inventory-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">what you carry</p>
          <h1 className="display">Inventory</h1>
          <p className="lede">
            {items.filter((item) => !item.equipped).length} of {state.inventory.capacity} in your bag · {items.filter((item) => item.equipped).length}{' '}
            equipped. Every row is one item instance with its own id.
          </p>
        </div>
      </header>

      <LoadoutStrip game={game} />

      <div className="inventory-top">
        <Panel
          title="Equipped"
          kicker={`${items.filter((item) => item.equipped).length} of 9 slots`}
          className="equip-panel"
        >
          <div className="equip-grid">
            {SLOTS.map((slot) => {
              const item = state.inventory.equipped[slot];
              const shown = avatarView?.layers?.find((layer) => layer.slot === slot) ?? null;
              const override = avatarView?.wardrobe?.find((row) => row.slot === slot) ?? null;
              // Only items the player owns that carry art can stand in for a slot.
              const candidates = items.filter(
                (entry) => entry.slot === slot && entry.appearance && entry.inventoryId !== item?.inventoryId,
              );
              return (
                <div key={slot} className={`equip-slot ${item ? 'filled' : ''}`}>
                  <span className="kicker">{slot}</span>
                  {item ? (
                    <>
                      <button
                        className="equip-item"
                        style={{ color: rarityColor(item.rarity) }}
                        onClick={() => selectItem(item, true)}
                        title={`${item.name} · ${rarityLabel(item.rarity)}`}
                      >
                        {shown && !failedThumbs.has(shown.art) ? (
                          <img
                            className="equip-thumb"
                            src={`/art/avatar/${shown.art}`}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={() => {
                              setFailedThumbs((prev) => new Set(prev).add(shown.art));
                            }}
                          />
                        ) : (
                          <Glyph name={item.icon} size={22} />
                        )}
                        <span>
                          {item.name}
                          {item.upgrade > 0 ? ` +${item.upgrade}` : ''}
                        </span>
                        {item.appearance && <Chip color="var(--muted)">art</Chip>}
                      </button>
                      {override && (
                        <p className="equip-look fineprint">
                          Showing: {override.label} — stats from {item.name}
                          <button
                            className="btn tiny ghost"
                            disabled={game.busy}
                            title="Show the equipped item again"
                            onClick={() => void clearLook(slot)}
                          >
                            Clear
                          </button>
                        </p>
                      )}
                      <div className="equip-slot-actions">
                        <button
                          className="btn tiny ghost equip-unequip"
                          disabled={game.busy}
                          title={`Unequip ${item.name}`}
                          onClick={() => game.act('/api/inventory/unequip', { itemId: item.inventoryId })}
                        >
                          Unequip
                        </button>
                        <button
                          className="btn tiny ghost"
                          disabled={game.busy || candidates.length === 0}
                          title="Choose which owned look this slot shows"
                          onClick={() => setLookSlot(lookSlot === slot ? null : slot)}
                        >
                          Look
                        </button>
                      </div>
                      {lookSlot === slot && (
                        <div className="equip-look-picker">
                          {candidates.map((candidate) => (
                            <button
                              key={candidate.inventoryId}
                              className="btn tiny"
                              disabled={game.busy}
                              onClick={() => void setLook(slot, candidate.inventoryId)}
                            >
                              {candidate.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="equip-empty">empty</span>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel
          title="Bag"
          kicker={`${visible.length} shown${visible.length === items.length ? '' : ` of ${items.length}`}`}
          className="bag-panel"
        >
          <Toolbar right={<SortSelect value={sort} onChange={setSort} options={SORTS} label="Sort" />}>
            <SearchInput value={search} onChange={setSearch} placeholder="search the bag" label="Search the bag" />
            <Segmented
              value={groupBy}
              onChange={setGroupBy}
              label="Group items"
              options={[
                { id: 'slot', label: 'By slot' },
                { id: 'kind', label: 'By kind' },
                { id: 'none', label: 'Flat' },
              ]}
            />
          </Toolbar>

          <div className="inv-chips">
            <FilterChips
              value={filter}
              onChange={setFilter}
              label="Item kinds"
              options={[
                { id: 'all', label: 'All', count: counts.all },
                { id: 'equipment', label: 'Equipment', count: counts.equipment },
                { id: 'consumable', label: 'Consumables', count: counts.consumable },
                { id: 'material', label: 'Materials', count: counts.material },
                { id: 'manual', label: 'Manuals', count: counts.manual },
              ]}
            />
            <div className="inv-toggles">
              <button
                type="button"
                className={`ui-chip ${usableOnly ? 'active' : ''}`}
                aria-pressed={usableOnly}
                onClick={() => setUsableOnly(!usableOnly)}
              >
                Usable only
              </button>
              <button
                type="button"
                className={`ui-chip ${hideEquipped ? 'active' : ''}`}
                aria-pressed={hideEquipped}
                onClick={() => setHideEquipped(!hideEquipped)}
              >
                Hide equipped
              </button>
              <button
                type="button"
                className={`ui-chip ${keptOnly ? 'active' : ''}`}
                aria-pressed={keptOnly}
                onClick={() => setKeptOnly(!keptOnly)}
              >
                Kept only
              </button>
            </div>
          </div>

          {visible.length === 0 ? (
            <Empty
              action={
                <button
                  className="btn small"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                    setUsableOnly(false);
                    setHideEquipped(false);
                    setKeptOnly(false);
                  }}
                >
                  Clear filters
                </button>
              }
            >
              {items.length === 0
                ? 'Your bag is empty. Loot drops from fights, gathering and the market.'
                : 'No item matches this search and these filters.'}
            </Empty>
          ) : groupBy === 'none' ? (
            <div className="item-grid bag-grid">
              {visible.map((item) => (
                <BagCard
                  key={item.inventoryId}
                  item={item}
                  level={state.character.level}
                  busy={game.busy}
                  selected={selectedId === item.inventoryId}
                  onSelect={() => selectItem(item)}
                  onEquip={() => game.act('/api/inventory/equip', { itemId: item.inventoryId })}
                  onUnequip={() => game.act('/api/inventory/unequip', { itemId: item.inventoryId })}
                />
              ))}
            </div>
          ) : (
            <div className="inv-groups">
              {groups.map((group) => (
                <Group
                  key={group.id}
                  label={group.label}
                  count={group.rows.length}
                  open={collapse.isOpen(group.id)}
                  onToggle={() => collapse.toggle(group.id)}
                >
                  <div className="item-grid bag-grid">
                    {group.rows.map((item) => (
                      <BagCard
                        key={item.inventoryId}
                        item={item}
                        level={state.character.level}
                        busy={game.busy}
                        selected={selectedId === item.inventoryId}
                        onSelect={() => selectItem(item)}
                        onEquip={() => game.act('/api/inventory/equip', { itemId: item.inventoryId })}
                        onUnequip={() => game.act('/api/inventory/unequip', { itemId: item.inventoryId })}
                      />
                    ))}
                  </div>
                </Group>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {buybackEntries.length > 0 && (
        <Panel title="Sold recently — buy back" kicker="the merchant's shelf" className="buyback-panel">
          <p className="fineprint">The merchant holds your last 12 sales for a week.</p>
          <div className="buyback-list">
            {buybackEntries.map((entry) => {
              const goldShort = state.character.gold < entry.price;
              const bagFull =
                state.inventory.items.filter((item) => !item.equipped).length >= state.inventory.capacity;
              const disabled = game.busy || goldShort || bagFull;
              const reason = goldShort ? 'Not enough gold' : bagFull ? 'Your bag is full' : '';
              return (
                <div key={entry.id} className="buyback-row">
                  <RarityChip rarity={entry.item.rarity} />
                  <span className="buyback-name" style={{ color: rarityColor(entry.item.rarity) }}>
                    {entry.item.name}
                    {entry.qty > 1 ? ` ×${entry.qty}` : ''}
                  </span>
                  <span className="buyback-price mono">{formatCount(entry.price)}g</span>
                  <span className={`buyback-time fineprint${(entry.timeLeftMs ?? entry.timeLeft ?? 0) < 3600000 ? ' urgent' : ''}`}>
                    {entry.timeLeftLabel ?? entry.timeLeftText ?? `${Math.max(1, Math.ceil((entry.timeLeftMs ?? entry.timeLeft ?? 0) / 60000))}m left`}
                  </span>
                  <button
                    className="btn small"
                    disabled={disabled}
                    title={reason || `Buy back ${entry.item.name}`}
                    onClick={() => void game.act('/api/inventory/buyback', { buybackId: entry.id })}
                  >
                    Buy back
                  </button>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      <Panel
        id="item-detail"
        title="Item details"
        kicker={selected ? `${rarityLabel(selected.rarity)} · ${slotName(selected.slot)}` : 'select an item'}
        className="item-detail"
      >
        {!selected ? (
          <Empty>Select an item to inspect it. Comparisons show what changes if you equip it.</Empty>
        ) : (
          <div className="detail-grid">
            <div className="detail-left">
              <div className="detail-head">
                <Sigil icon={selected.icon} size={52} color={rarityColor(selected.rarity)} />
                <div>
                  <h3 style={{ color: rarityColor(selected.rarity) }}>
                    {selected.name} {selected.upgrade > 0 ? `+${selected.upgrade}` : ''}
                  </h3>
                  <p className="fineprint">
                    tier {selected.tier} · requires level {selected.minLevel} · {selected.kind}
                  </p>
                  <div className="chips">
                    <RarityChip rarity={selected.rarity} />
                    {selected.element && <Chip color="var(--energy)">{selected.element}</Chip>}
                    {selected.qty > 1 && <Chip>×{selected.qty}</Chip>}
                    {selected.equipped && <Chip color="var(--good)">EQUIPPED</Chip>}
                    {selected.durability !== undefined &&
                      (selected.durability <= 0 ? (
                        <Chip color="var(--danger)">BROKEN</Chip>
                      ) : (
                        <Chip>Durability {selected.durability}%</Chip>
                      ))}
                    {selected.kept && <Chip color="var(--accent, #b8a9ff)">Kept</Chip>}
                    {selected.minLevel > state.character.level && (
                      <Chip color="var(--danger)">needs level {selected.minLevel}</Chip>
                    )}
                  </div>
                </div>
              </div>
              <p className="item-desc">{selected.desc}</p>
              {selected.durability !== undefined && selected.durability <= 0 && (
                <p className="error-banner">
                  Broken — this item's stats do not count until you repair it. It stays equipped and is never lost.
                </p>
              )}

              {equippedSame && equippedSame.inventoryId !== selected.inventoryId && (
                <div className="compare-strip">
                  <span className="kicker">against equipped {equippedSame.name}</span>
                  {selected.power > 0 || equippedSame.power > 0 ? (
                    <Delta
                      label="Power"
                      a={gearStat(selected.power, selected.upgrade, selected.durability)}
                      b={gearStat(equippedSame.power, equippedSame.upgrade, equippedSame.durability)}
                    />
                  ) : null}
                  {selected.defense > 0 || equippedSame.defense > 0 ? (
                    <Delta
                      label="Defence"
                      a={gearStat(selected.defense, selected.upgrade, selected.durability)}
                      b={gearStat(equippedSame.defense, equippedSame.upgrade, equippedSame.durability)}
                    />
                  ) : null}
                  <Delta label="Value" a={selected.value} b={equippedSame.value} />
                </div>
              )}

              <div className="stat-list compact">
                {implemented(selected) && (
                  <>
                    <div>
                      <span>Power</span>
                      <strong className="mono">
                        {gearStat(selected.power, selected.upgrade, selected.durability)}
                      </strong>
                    </div>
                    <div>
                      <span>Defence</span>
                      <strong className="mono">
                        {gearStat(selected.defense, selected.upgrade, selected.durability)}
                      </strong>
                    </div>
                    {selected.affixes.map((affix, index) => (
                      <div key={`${affix.id}-${index}`}>
                        <span>{affix.label}</span>
                        <strong className="mono">{affixValue(affix)}</strong>
                      </div>
                    ))}
                  </>
                )}
                {selected.durability !== undefined && (
                  <div>
                    <span>Durability</span>
                    <strong className="mono">{selected.durability}%</strong>
                  </div>
                )}
                <div>
                  <span>Sell value</span>
                  <strong className="mono">{formatCount(selected.value)}g</strong>
                </div>
                <div>
                  <span>Tier</span>
                  <strong className="mono">{selected.tier}</strong>
                </div>
              </div>

              {selected.effect?.heal && <p className="fineprint">Restores {selected.effect.heal} health per unit.</p>}
              {selected.effect?.energy && (
                <p className="fineprint">Restores {selected.effect.energy} energy per unit.</p>
              )}
              {selected.effect?.stamina && (
                <p className="fineprint">Restores {selected.effect.stamina} stamina per unit.</p>
              )}
              {selected.effect?.cure && (
                <p className="fineprint">Cures every affliction during a fight. Nothing to cure outside one.</p>
              )}
              {selected.effect?.xp && <p className="fineprint">Grants {selected.effect.xp} experience per unit.</p>}
              {selected.effect?.teaches && <p className="fineprint">Teaches a technique when studied.</p>}
            </div>

            <div className="detail-actions">
              {implemented(selected) && !selected.equipped && !hasSlot(selected) && (
                <button className="btn" disabled title="Cannot equip — no slot">
                  Equip
                  <small>Cannot equip — no slot</small>
                </button>
              )}
              {implemented(selected) && !selected.equipped && hasSlot(selected) && (
                <button
                  className="btn"
                  disabled={game.busy || selected.minLevel > state.character.level}
                  title={selected.minLevel > state.character.level ? `Requires level ${selected.minLevel}` : 'Equip'}
                  onClick={() => game.act('/api/inventory/equip', { itemId: selected.inventoryId })}
                >
                  Equip
                  {selected.minLevel > state.character.level && <small>Requires level {selected.minLevel}</small>}
                </button>
              )}
              {selected.equipped && (
                <button
                  className="btn"
                  disabled={game.busy}
                  onClick={() => game.act('/api/inventory/unequip', { itemId: selected.inventoryId })}
                >
                  Unequip
                </button>
              )}
              {selected.equipped && selected.durability !== undefined && selected.durability < 100 && (
                <button
                  className="btn"
                  disabled={game.busy || selectedRepairShort > 0}
                  title={
                    selectedRepairShort > 0
                      ? `Needs ${selectedRepairCost} gold; you have ${state.character.gold}`
                      : `Repair for ${selectedRepairCost} gold`
                  }
                  onClick={() =>
                    game.act('/api/inventory/repair', {
                      itemId: selected.inventoryId,
                      expectedCost: selectedRepairCost,
                    })
                  }
                >
                  Repair for {formatCount(selectedRepairCost)}g
                  {selectedRepairShort > 0 && (
                    <small>Need {formatCount(selectedRepairShort)} more gold</small>
                  )}
                </button>
              )}
              <button
                className="btn ghost"
                disabled={game.busy}
                onClick={() =>
                  game.act('/api/inventory/keep', { itemId: selected.inventoryId, kept: !selected.kept })
                }
              >
                {selected.kept ? 'Unkeep' : 'Keep'}
              </button>
              {selected.kind === 'manual' && (
                <button
                  className="btn"
                  disabled={game.busy}
                  onClick={() => game.act('/api/inventory/use', { itemId: selected.inventoryId })}
                >
                  Study manual
                </button>
              )}
              {selected.kind === 'consumable' && (
                <QtyUse
                  owned={selected.qty}
                  useful={usefulUnits}
                  preview={usePreview}
                  busy={game.busy}
                  disabledReason={useBlocked || undefined}
                  xp={Boolean(xpGain)}
                  onUse={(qty, stopAtFull) =>
                    game.act('/api/inventory/use', { itemId: selected.inventoryId, qty, stopAtFull })
                  }
                />
              )}
              {implemented(selected) && (
                <>
                  <button
                    className="btn"
                    disabled={game.busy || enhanceMaxed || enhanceBlocked}
                    title={enhanceMaxed ? 'Maximum +10' : enhanceBlocked ? `Needs ${enhanceGoldOk ? 'Aether Dust' : 'gold'}` : 'Enhance'}
                    onClick={() => {
                      const target = selected;
                      if (target.upgrade >= 5) {
                        const message =
                          `Enhance “${target.name}” from +${target.upgrade} to +${target.upgrade + 1}? ` +
                          `This costs ${enhanceCost} gold and ${enhanceDust} Aether Dust (${enhanceChance}% chance). ` +
                          `You have ${formatCount(state.character.gold)} gold; ${formatCount(
                            Math.max(0, state.character.gold - enhanceCost),
                          )} remain after. ` +
                          `On a failed try at +5 or above, the item can drop one level to +${target.upgrade - 1}.`;
                        if (!window.confirm(message)) return;
                      }
                      void game.act('/api/inventory/enhance', { itemId: target.inventoryId });
                    }}
                  >
                    {enhanceMaxed ? 'Maximum +10' : `Enhance +${selected.upgrade + 1}`}
                    <small>
                      {enhanceMaxed
                        ? 'No further enhancement'
                        : `${enhanceCost} gold (${formatCount(state.character.gold)} → ${formatCount(
                            Math.max(0, state.character.gold - enhanceCost),
                          )}) · ${enhanceDust} dust · ${enhanceChance}%`}
                    </small>
                  </button>
                  <button
                    className="btn ghost"
                    disabled={game.busy || Boolean(selected.kept)}
                    title={selected.kept ? 'Kept — unmark to salvage' : 'Salvage'}
                    onClick={() => {
                      const target = selected;
                      if (
                        !window.confirm(
                          `Salvage “${target.name}”${target.qty > 1 ? ` ×${target.qty}` : ''}? It is destroyed for Aether Dust and gold, and cannot be bought back.`,
                        )
                      )
                        return;
                      void game.act('/api/inventory/salvage', { itemId: target.inventoryId });
                    }}
                  >
                    Salvage
                    {selected.kept && <small>Kept — unmark to salvage</small>}
                  </button>
                </>
              )}
              {implemented(selected) && selected.upgrade >= 5 && (
                <p className="fineprint">
                  At +5 or higher, a failed enhancement can drop {selected.name} one level.
                </p>
              )}
              <button
                className="btn ghost"
                disabled={game.busy || Boolean(selected.kept)}
                title={selected.kept ? 'Kept — unmark to sell' : 'Sell'}
                onClick={() => {
                  const oldest = buybackEntries.length > 0 ? buybackEntries[buybackEntries.length - 1] : null;
                  let confirm = false;
                  if (buybackEntries.length >= 12 && oldest) {
                    if (!window.confirm(`Selling this pushes ${oldest.item.name} off the merchant's shelf. Sell anyway?`)) return;
                    confirm = true;
                  }
                  void game.act('/api/inventory/sell', { itemId: selected.inventoryId, confirm });
                }}
              >
                Sell for {formatCount(selected.value * selected.qty)} gold
                {selected.kept && <small>Kept — unmark to sell</small>}
              </button>

              <div className="market-form">
                <label>
                  <span>Market price (whole stack of {selected.qty})</span>
                  <input
                    type="number"
                    min={1}
                    value={price}
                    onChange={(e) => setPrice(Number(e.target.value))}
                  />
                </label>
                <p className="fineprint">
                  {price > 0 && selected.qty > 0
                    ? `${formatCount(price / selected.qty)} gold per unit · you receive ${formatCount(
                        Math.floor(price * 0.95),
                      )} after the 5% tax`
                    : 'One price covers the whole stack.'}
                </p>
                <button
                  className="btn small"
                  disabled={game.busy || selected.equipped || !Number.isInteger(price) || price < 1 || price > 5000000 || Boolean(selected.kept)}
                  title={
                    selected.kept
                      ? 'Kept — unmark to list'
                      : selected.equipped
                        ? 'Unequip before listing'
                        : 'List on market'
                  }
                  onClick={() => game.act('/api/market/list', { itemId: selected.inventoryId, price })}
                >
                  List on market
                  {selected.kept && <small>Kept — unmark to list</small>}
                </button>
                <p className="fineprint">Listed items leave your bag until sold or cancelled.</p>
              </div>
            </div>
          </div>
        )}
        {repairAllCost > 0 && (
          <div className="detail-actions">
            <button
              className="btn"
              disabled={game.busy || repairAllShort > 0}
              title={
                repairAllShort > 0
                  ? `Needs ${repairAllCost} gold; you have ${state.character.gold}`
                  : `Repair every equipped item for ${repairAllCost} gold`
              }
              onClick={() => game.act('/api/inventory/repair', { expectedCost: repairAllCost })}
            >
              Repair all equipped for {formatCount(repairAllCost)}g
              {repairAllShort > 0 && <small>Need {formatCount(repairAllShort)} more gold</small>}
            </button>
          </div>
        )}
      </Panel>

      <Panel
        title="Crafting bench"
        kicker={recipes.length ? `${readyCount} of ${recipes.length} ready to craft` : 'recipe book'}
        className="span-2"
        actions={
          <div className="craft-actions">
            <Segmented
              value={craftTrade}
              onChange={setCraftTrade}
              label="Trade"
              options={[
                { id: 'all', label: 'Both trades' },
                { id: 'smithing', label: 'Smithing' },
                { id: 'alchemy', label: 'Alchemy' },
              ]}
            />
            <Segmented
              value={craftOrder}
              onChange={setCraftOrder}
              label="Recipe order"
              options={[
                { id: 'ready', label: 'Craftable first' },
                { id: 'all', label: 'Every recipe' },
              ]}
            />
          </div>
        }
      >
        {codexError && <p className="error-banner">{codexError}</p>}
        {!codex && !codexError && <Empty>Reading the recipe book…</Empty>}
        {codex && recipes.length === 0 && <Empty>No recipes are known yet.</Empty>}
        {codex && recipes.length > 0 && orderedRecipes.length === 0 && (
          <Empty
            action={
              <button className="btn small" onClick={() => setCraftOrder('all')}>
                Show every recipe
              </button>
            }
          >
            Nothing is close to craftable. Show all recipes to see what is missing.
          </Empty>
        )}
        <div className="craft-list">
          {orderedRecipes.map((recipe) =>
            recipe.locked ? (
              <article key={recipe.id} className="craft-row locked">
                <div className="craft-main">
                  <div className="craft-head">
                    <strong>Undiscovered {recipe.profession} recipe</strong>
                    <span className="fineprint">tier {recipe.tier}</span>
                  </div>
                  <div className="chips">
                    <Chip color="var(--muted)">
                      {recipe.profession} · tier {recipe.tier}
                    </Chip>
                  </div>
                  <p className="fineprint">Unlock: {recipe.unlock}</p>
                </div>
                <button className="btn small" disabled title={`Not discovered: ${recipe.unlock}`}>
                  Locked
                </button>
              </article>
            ) : (
              <article key={recipe.id} className={`craft-row ${recipe.can ? 'ready' : ''}`}>
                <div className="craft-main">
                  <div className="craft-head">
                    <strong>{recipe.name}</strong>
                    <span className="fineprint">
                      makes {recipe.qty} × {recipe.outputName}
                      {recipe.bonusDose ? ' (one extra at your tier)' : ''}
                    </span>
                  </div>
                  <div className="chips">
                    <Chip color="var(--muted)">
                      {recipe.profession} · tier {recipe.tier}
                    </Chip>
                    <Chip color="var(--gold)">+{recipe.tier} points</Chip>
                    <Chip color="var(--gold)">{formatCount(recipe.gold)} gold</Chip>
                    <Chip color={recipe.levelOk ? undefined : 'var(--danger)'}>level {recipe.minLevel}</Chip>
                    {recipe.materials.map((material) => (
                      <Chip
                        key={material.id}
                        color={material.unkept >= material.qty ? 'var(--good)' : 'var(--danger)'}
                        title={`${material.owned} owned (${material.unkept} usable), ${material.qty} needed`}
                      >
                        {material.name} {material.unkept}/{material.qty}
                      </Chip>
                    ))}
                  </div>
                  {recipe.can ? (
                    <p className="fineprint">Everything is in the bag.</p>
                  ) : (
                    <p className="fineprint">
                      Missing:{' '}
                      {[
                        ...recipe.missing.map((material) => `${material.qty - material.owned} × ${material.name}`),
                        ...(recipe.goldOk ? [] : [`${formatCount(recipe.gold - state.character.gold)} gold`]),
                        ...(recipe.levelOk ? [] : [`level ${recipe.minLevel}`]),
                      ].join(', ')}
                    </p>
                  )}
                  <p className="fineprint craft-odds">
                    {!recipe.rollsQuality
                      ? 'Consumables and materials never roll quality.'
                      : recipe.chances.length > 0
                        ? `Quality: ${recipe.chances.map((entry) => `${Math.round(entry.chance * 100)}% ${entry.rarity}`).join(', ')}.`
                        : 'No quality roll at this tier.'}{' '}
                    {recipe.refund > 0
                      ? `Refund: ${Math.round(recipe.refund * 100)}% chance of 1 × the most plentiful input.`
                      : 'No material refund at this tier.'}
                  </p>
                  {recipe.can && (
                    <Bar
                      value={recipe.materials.length}
                      max={Math.max(1, recipe.materials.length)}
                      color="var(--good)"
                      thin
                    />
                  )}
                </div>
                <button
                  className="btn small"
                  disabled={game.busy || !recipe.can}
                  title={
                    recipe.can
                      ? 'Craft'
                      : `Needs ${[...recipe.missing.map((m) => m.name), ...(recipe.goldOk ? [] : ['gold']), ...(recipe.levelOk ? [] : ['level'])].join(', ')}`
                  }
                  onClick={() => game.act('/api/craft', { recipeId: recipe.id })}
                >
                  Craft
                </button>
              </article>
            ),
          )}
        </div>
        <p className="fineprint">
          Gathering and fishing rank up in the field; crafting ranks up at the bench. Materials come from locations, fishing spots, enemies and the market.
        </p>
      </Panel>
    </div>
  );
}

function Delta({ label, a, b }: { label: string; a: number; b: number }) {
  const diff = a - b;
  const color = diff > 0 ? 'var(--good)' : diff < 0 ? 'var(--danger)' : 'var(--ink-3)';
  return (
    <span className="compare-item">
      <span className="kicker">{label}</span>
      <strong className="mono">{formatCount(a)}</strong>
      <span className="mono" style={{ color }}>
        {diff > 0 ? '+' : ''}
        {formatCount(diff)}
      </span>
    </span>
  );
}
