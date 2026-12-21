import { useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Chip,
  Empty,
  FilterChips,
  Group,
  Modal,
  Panel,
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
  timeAgo,
  useCollapse,
  useUiPref,
} from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { http } from '../api.ts';
import type { ItemView, MarketListing } from '../types.ts';
import './Market.css';

interface ShopEntry {
  templateId: string;
  name: string;
  kind: string;
  slot: string;
  tier: number;
  icon: string;
  minLevel: number;
  desc: string;
  price: number;
}

interface Shop {
  npc: string;
  title: string;
  greeting: string;
  items: ShopEntry[];
}

type ListingSort = 'price' | 'perUnit' | 'power' | 'tier' | 'newest';

const LISTING_SORTS: { id: ListingSort; label: string }[] = [
  { id: 'price', label: 'Price' },
  { id: 'perUnit', label: 'Price per unit' },
  { id: 'power', label: 'Power' },
  { id: 'tier', label: 'Tier' },
  { id: 'newest', label: 'Newest' },
];

const USABLE_KINDS = ['consumable', 'manual'];
const TAX = 0.05;

interface DecoratedListing {
  listing: MarketListing;
  perUnit: number;
  own: boolean;
  locked: boolean;
  affordable: boolean;
  usable: boolean;
  deal: boolean;
}

function MerchantShop({ game, npcId, owned }: { game: PanelProps['game']; npcId: string; owned: Map<string, number> }) {
  const state = game.state!;
  const cha = state.character.attrs?.cha ?? 0;
  const [shop, setShop] = useState<Shop | null>(null);
  const [shopCha, setShopCha] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useUiPref<string>(`market.shop.${npcId}.search`, '');
  const [kind, setKind] = useUiPref<string>(`market.shop.${npcId}.kind`, 'all');
  const [tier, setTier] = useUiPref<string>(`market.shop.${npcId}.tier`, 'all');
  const [minLevel, setMinLevel] = useUiPref<string>(`market.shop.${npcId}.level`, 'all');
  const [slot, setSlot] = useUiPref<string>(`market.shop.${npcId}.slot`, 'all');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [visible, setVisible] = useUiPref<number>(`market.shop.${npcId}.shown`, 12);
  const collapse = useCollapse(`market.shop.${npcId}`);

  async function open() {
    setLoading(true);
    setError('');
    try {
      const data = await http<Shop>(`/api/merchant/${npcId}`);
      setShop(data);
      setShopCha(cha);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The merchant is not talking.';
      setError(message);
      game.toast(message, 'bad');
    } finally {
      setLoading(false);
    }
  }

  // The server prices the shelf from your current charisma. If that changes in
  // another tab while the stall is open, read the shelf again so the shown price
  // matches what the next click will charge.
  useEffect(() => {
    if (!shop || shopCha === cha) return;
    let cancelled = false;
    void (async () => {
      try {
        const data = await http<Shop>(`/api/merchant/${npcId}`);
        if (cancelled) return;
        setShop(data);
        setShopCha(cha);
      } catch {
        // Keep the last server shelf; the buy click still asks the server and reports its own refusal.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cha, npcId, shop, shopCha]);

  if (!shop) {
    return (
      <div className="shop-open">
        <button className="btn small" disabled={loading} onClick={open}>
          {loading ? 'Opening the stall…' : 'Browse their stock'}
        </button>
        {error && <span className="fineprint shop-error">{error}</span>}
      </div>
    );
  }

  const matches = makeMatcher(search);
  const inSearch = shop.items.filter((entry) =>
    matches(entry.name, entry.kind, entry.slot, entry.desc, entry.tier, entry.minLevel),
  );
  const counts = (key: keyof ShopEntry) => {
    const result = new Map<string, number>();
    for (const entry of inSearch) {
      const value = String(entry[key]);
      result.set(value, (result.get(value) ?? 0) + 1);
    }
    return result;
  };
  const kinds = counts('kind');
  const tiers = counts('tier');
  const levels = counts('minLevel');
  const slots = counts('slot');

  const rows = inSearch.filter((entry) => {
    if (kind !== 'all' && entry.kind !== kind) return false;
    if (tier !== 'all' && String(entry.tier) !== tier) return false;
    if (minLevel !== 'all' && String(entry.minLevel) !== minLevel) return false;
    if (slot !== 'all' && entry.slot !== slot) return false;
    return true;
  });

  const groups = new Map<string, ShopEntry[]>();
  for (const entry of rows) {
    const bucket = groups.get(entry.kind);
    if (bucket) bucket.push(entry);
    else groups.set(entry.kind, [entry]);
  }

  const filtered = kind !== 'all' || tier !== 'all' || minLevel !== 'all' || slot !== 'all' || search !== '';

  return (
    <div className="shop">
      <Toolbar
        right={
          <button className="btn tiny ghost" onClick={() => setShop(null)}>
            Close stall
          </button>
        }
      >
        <SearchInput value={search} onChange={setSearch} placeholder="search stock" label="Search stock" />
      </Toolbar>

      <div className="shop-filters">
        <FilterChips
          value={kind}
          onChange={setKind}
          label="Kinds"
          options={[
            { id: 'all', label: 'All kinds', count: inSearch.length },
            ...[...kinds.entries()].map(([id, count]) => ({ id, label: id, count })),
          ]}
        />
        <FilterChips
          value={tier}
          onChange={setTier}
          label="Tiers"
          options={[
            { id: 'all', label: 'All tiers', count: inSearch.length },
            ...[...tiers.entries()]
              .sort((a, b) => Number(a[0]) - Number(b[0]))
              .map(([id, count]) => ({ id, label: `tier ${id}`, count })),
          ]}
        />
        <FilterChips
          value={minLevel}
          onChange={setMinLevel}
          label="Level needed"
          options={[
            { id: 'all', label: 'Any level', count: inSearch.length },
            ...[...levels.entries()]
              .sort((a, b) => Number(a[0]) - Number(b[0]))
              .map(([id, count]) => ({ id, label: `level ${id}`, count })),
          ]}
        />
        {slots.size > 1 && (
          <FilterChips
            value={slot}
            onChange={setSlot}
            label="Slots"
            options={[
              { id: 'all', label: 'All slots', count: inSearch.length },
              ...[...slots.entries()].map(([id, count]) => ({ id, label: slotName(id), count })),
            ]}
          />
        )}
      </div>

      {rows.length === 0 ? (
        <Empty
          action={
            <button
              className="btn small"
              onClick={() => {
                setSearch('');
                setKind('all');
                setTier('all');
                setMinLevel('all');
                setSlot('all');
              }}
            >
              Clear filters
            </button>
          }
        >
          {filtered ? 'No stock matches these filters.' : 'This merchant has nothing to sell today.'}
        </Empty>
      ) : (
        <div className="shop-groups">
          {[...groups.entries()].map(([groupKind, entries]) => (
            <Group
              key={groupKind}
              label={groupKind}
              count={entries.length}
              open={collapse.isOpen(groupKind)}
              onToggle={() => collapse.toggle(groupKind)}
            >
              <div className="shop-grid">
                {entries.slice(0, visible).map((entry) => {
                  const amount = qty[entry.templateId] ?? 1;
                  const total = entry.price * amount;
                  const locked = entry.minLevel > state.character.level;
                  const have = owned.get(entry.templateId) ?? 0;
                  return (
                    <div key={entry.templateId} className={`shop-entry ${locked ? 'locked' : ''}`}>
                      <Sigil icon={entry.icon} size={34} color="var(--accent)" />
                      <div className="shop-meta">
                        <strong>{entry.name}</strong>
                        <small className="fineprint">{entry.desc}</small>
                        <div className="chips">
                          <Chip color="var(--accent)">tier {entry.tier}</Chip>
                          <Chip color={locked ? 'var(--danger)' : undefined}>
                            {locked ? `needs level ${entry.minLevel}` : `level ${entry.minLevel}`}
                          </Chip>
                          {have > 0 && <Chip color="var(--good)">owned ×{have}</Chip>}
                        </div>
                      </div>
                      <div className="shop-buy">
                        <span className="mono gold">{formatCount(entry.price)}g each</span>
                        <div className="qty-row">
                          <button
                            className="btn tiny ghost"
                            onClick={() => setQty((prev) => ({ ...prev, [entry.templateId]: Math.max(1, amount - 1) }))}
                            disabled={amount <= 1}
                            aria-label={`One fewer ${entry.name}`}
                          >
                            −
                          </button>
                          <span className="mono qty-value">{amount}</span>
                          <button
                            className="btn tiny ghost"
                            onClick={() =>
                              setQty((prev) => ({ ...prev, [entry.templateId]: Math.min(10, amount + 1) }))
                            }
                            disabled={amount >= 10}
                            aria-label={`One more ${entry.name}`}
                          >
                            +
                          </button>
                        </div>
                        <button
                          className="btn tiny"
                          disabled={game.busy || locked || state.character.gold < total}
                          title={
                            locked
                              ? `Requires level ${entry.minLevel}`
                              : state.character.gold < total
                                ? `That costs ${formatCount(total)} gold`
                                : `Buy ${amount} for ${formatCount(total)} gold`
                          }
                          onClick={() =>
                            game.act('/api/merchant/buy', { npcId, templateId: entry.templateId, qty: amount })
                          }
                        >
                          {state.character.gold < total ? `Need ${formatCount(total)}g` : `Buy ${formatCount(total)}g`}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {entries.length > visible && (
                <button className="btn small ghost show-more" onClick={() => setVisible(visible + 12)}>
                  Show all {entries.length} items
                </button>
              )}
            </Group>
          ))}
        </div>
      )}
      <p className="fineprint">Fixed stock. Prices are final and already include any charisma discount.</p>
    </div>
  );
}

function ListingInspect({
  row,
  gold,
  level,
  busy,
  onClose,
  onBuy,
}: {
  row: DecoratedListing | null;
  gold: number;
  level: number;
  busy: boolean;
  onClose: () => void;
  onBuy: () => void;
}) {
  const item: ItemView | null = row?.listing.item ?? null;
  return (
    <Modal open={Boolean(row)} onClose={onClose} title={item ? item.name : 'Listing'}>
      {row && item && (
        <div className="listing-inspect">
          <div className="detail-head">
            <Sigil icon={item.icon} size={48} color={rarityColor(item.rarity)} />
            <div>
              <h3 style={{ color: rarityColor(item.rarity) }}>
                {item.name}
                {item.upgrade > 0 ? ` +${item.upgrade}` : ''}
              </h3>
              <p className="fineprint">
                {item.slotLabel} · tier {item.tier} · sold by {row.listing.sellerName} ·{' '}
                {timeAgo(row.listing.createdAt)}
              </p>
              <div className="chips">
                <RarityChip rarity={item.rarity} />
                {item.qty > 1 && <Chip>×{item.qty}</Chip>}
                {row.locked && <Chip color="var(--danger)">use at level {item.minLevel}</Chip>}
                {row.deal && <Chip color="var(--good)">below sell value</Chip>}
              </div>
            </div>
          </div>
          <p className="item-desc">{item.desc}</p>
          <div className="stat-list compact">
            <div>
              <span>Asking</span>
              <strong className="mono gold">{formatCount(row.listing.price)}g</strong>
            </div>
            {item.qty > 1 && (
              <div>
                <span>Per unit</span>
                <strong className="mono">{formatCount(row.perUnit)}g</strong>
              </div>
            )}
            <div>
              <span>Sell value</span>
              <strong className="mono">{formatCount(item.value)}g each</strong>
            </div>
            <div>
              <span>Your gold</span>
              <strong className="mono">{formatCount(gold)}g</strong>
            </div>
          </div>
          <div className="button-row">
            <button
              className="btn primary"
              disabled={busy || row.own || !row.affordable}
              onClick={onBuy}
              title={row.own ? 'Your own listing' : row.affordable ? 'Buy this item' : 'Not enough gold'}
            >
              {row.own
                ? 'Your own listing'
                : row.affordable
                  ? `Buy for ${formatCount(row.listing.price)}g`
                  : 'Not enough gold'}
            </button>
            <button className="btn ghost" onClick={onClose}>
              Close
            </button>
          </div>
          {row.locked && <p className="fineprint">You can buy this, but you need level {item.minLevel} to use it.</p>}
          <p className="fineprint">Level of your character: {level}.</p>
        </div>
      )}
    </Modal>
  );
}

export default function MarketPanel({ game }: PanelProps) {
  const state = game.state!;
  const { mine, total } = state.market;
  const newest = state.market.listings;
  const [older, setOlder] = useState<MarketListing[]>([]);
  const [olderError, setOlderError] = useState('');
  const [loadingOlder, setLoadingOlder] = useState(false);
  // A buy, a cancel or a new listing rebuilds the board on the server. The pages
  // read below the newest one are dropped then, so a row that has just sold is
  // never shown with a Buy button the server would refuse.
  const boardSig = `${newest[0]?.id ?? '-'}:${newest.length}:${total}`;
  const [lastSig, setLastSig] = useState(boardSig);
  if (lastSig !== boardSig) {
    setLastSig(boardSig);
    setOlder([]);
    setOlderError('');
  }
  const [search, setSearch] = useUiPref<string>('market.search', '');
  const [sort, setSort] = useUiPref<ListingSort>('market.sort', 'price');
  const [kind, setKind] = useUiPref<string>('market.kind', 'all');
  const [slot, setSlot] = useUiPref<string>('market.slot', 'all');
  const [rarity, setRarity] = useUiPref<string>('market.rarity', 'all');
  const [affordable, setAffordable] = useUiPref<boolean>('market.affordable', false);
  const [usable, setUsable] = useUiPref<boolean>('market.usable', false);
  const [hideMine, setHideMine] = useUiPref<boolean>('market.hideMine', true);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [mineTab, setMineTab] = useUiPref<'listings' | 'merchants'>('market.tab', 'listings');

  const owned = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of state.inventory.items)
      counts.set(item.templateId, (counts.get(item.templateId) ?? 0) + item.qty);
    return counts;
  }, [state.inventory.items]);

  const mineIds = useMemo(() => new Set(mine.map((listing) => listing.id)), [mine]);
  const gold = state.character.gold;
  const level = state.character.level;

  const listings = useMemo(
    () => [...newest, ...older.filter((row) => !newest.some((first) => first.id === row.id))],
    [newest, older],
  );
  const loaded = listings.length;
  const hasMore = loaded < total;

  async function loadOlder() {
    const last = listings[listings.length - 1];
    if (!last || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError('');
    try {
      const page = await http<{ listings: MarketListing[]; total: number }>(
        `/api/market?before=${encodeURIComponent(`${last.createdAt}:${last.id}`)}`,
      );
      setOlder((prev) => [...prev, ...page.listings]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The market did not answer. Try again.';
      setOlderError(message);
      game.toast(message, 'bad');
    } finally {
      setLoadingOlder(false);
    }
  }

  const decorated: DecoratedListing[] = useMemo(
    () =>
      listings.map((listing) => {
        const qty = Math.max(1, listing.item.qty);
        const perUnit = listing.price / qty;
        return {
          listing,
          perUnit,
          own: mineIds.has(listing.id),
          locked: listing.item.minLevel > level,
          affordable: gold >= listing.price,
          usable: USABLE_KINDS.includes(listing.item.kind),
          deal: perUnit < listing.item.value,
        };
      }),
    [listings, mineIds, gold, level],
  );

  const matches = useMemo(() => makeMatcher(search), [search]);
  const searched = useMemo(
    () =>
      decorated.filter((row) =>
        matches(
          row.listing.item.name,
          row.listing.item.kind,
          row.listing.item.slotLabel,
          row.listing.item.rarity,
          row.listing.sellerName,
        ),
      ),
    [decorated, matches],
  );

  const countBy = (read: (row: DecoratedListing) => string) => {
    const counts = new Map<string, number>();
    for (const row of searched) {
      const key = read(row);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };
  const kindCounts = countBy((row) => row.listing.item.kind);
  const slotCounts = countBy((row) => row.listing.item.slotLabel);
  const rarityCounts = countBy((row) => row.listing.item.rarity);

  const rows = useMemo(() => {
    const filtered = searched.filter((row) => {
      if (kind !== 'all' && row.listing.item.kind !== kind) return false;
      if (slot !== 'all' && row.listing.item.slotLabel !== slot) return false;
      if (rarity !== 'all' && row.listing.item.rarity !== rarity) return false;
      if (affordable && !row.affordable) return false;
      if (usable && !row.usable) return false;
      if (hideMine && row.own) return false;
      return true;
    });
    const compare = (a: DecoratedListing, b: DecoratedListing): number => {
      // Two listings can be posted in the same millisecond, and the board is read
      // a page at a time. The id breaks that tie the same way the server does, so
      // an order never shuffles between reads and no row lands on two pages.
      const tie = a.listing.id < b.listing.id ? 1 : a.listing.id > b.listing.id ? -1 : 0;
      switch (sort) {
        case 'perUnit':
          return a.perUnit - b.perUnit || tie;
        case 'power':
          return (
            b.listing.item.power + b.listing.item.defense - (a.listing.item.power + a.listing.item.defense) ||
            a.listing.price - b.listing.price ||
            tie
          );
        case 'tier':
          return b.listing.item.tier - a.listing.item.tier || a.listing.price - b.listing.price || tie;
        case 'newest':
          return b.listing.createdAt - a.listing.createdAt || tie;
        case 'price':
        default:
          return a.listing.price - b.listing.price || tie;
      }
    };
    return [...filtered].sort(compare);
  }, [searched, kind, slot, rarity, affordable, usable, hideMine, sort]);

  const inspected = decorated.find((row) => row.listing.id === inspectId) ?? null;
  const mineTotal = mine.reduce((sum, listing) => sum + listing.price, 0);

  return (
    <div className="market-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">player-driven economy</p>
          <h1 className="display">Market</h1>
          <p className="lede">
            Listings are posted by players and settled on the server inside a transaction. A 5% tax removes gold from
            the world with every sale; nothing here is generated from nothing.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">your gold</span>
          <strong className="mono gold">{formatCount(gold)}</strong>
        </div>
      </header>

      <Segmented
        value={mineTab}
        onChange={setMineTab}
        label="Market view"
        options={[
          { id: 'listings', label: 'Listings', count: total },
          {
            id: 'merchants',
            label: 'Merchants',
            count: state.location.npcs.filter((n) => n.role === 'merchant').length,
          },
        ]}
      />

      {mineTab === 'listings' ? (
        <>
          <div className="market-columns">
            <Panel
              title="Open listings"
              kicker={
                hasMore
                  ? `${rows.length} of ${loaded} shown · ${formatCount(total)} open in all`
                  : `${rows.length} of ${formatCount(total)} on the board`
              }
              actions={<SortSelect value={sort} onChange={setSort} options={LISTING_SORTS} label="Sort" />}
            >
              <Toolbar>
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="search listings"
                  label="Search listings"
                />
              </Toolbar>
              <div className="market-filters">
                <FilterChips
                  value={kind}
                  onChange={setKind}
                  label="Kinds"
                  options={[
                    { id: 'all', label: 'All kinds', count: searched.length },
                    ...[...kindCounts.entries()].map(([id, count]) => ({ id, label: id, count })),
                  ]}
                />
                {slotCounts.size > 1 && (
                  <FilterChips
                    value={slot}
                    onChange={setSlot}
                    label="Slots"
                    options={[
                      { id: 'all', label: 'All slots', count: searched.length },
                      ...[...slotCounts.entries()].map(([id, count]) => ({ id, label: slotName(id), count })),
                    ]}
                  />
                )}
                <FilterChips
                  value={rarity}
                  onChange={setRarity}
                  label="Rarities"
                  options={[
                    { id: 'all', label: 'All rarities', count: searched.length },
                    ...[...rarityCounts.entries()]
                      .sort((a, b) => rarityRank(b[0]) - rarityRank(a[0]))
                      .map(([id, count]) => ({ id, label: rarityLabel(id), count })),
                  ]}
                />
                <div className="inv-toggles">
                  {(
                    [
                      ['Affordable', affordable, () => setAffordable(!affordable)],
                      ['Usable', usable, () => setUsable(!usable)],
                      ['Hide mine', hideMine, () => setHideMine(!hideMine)],
                    ] as const
                  ).map(([label, on, toggle]) => (
                    <button
                      key={label}
                      type="button"
                      className={`ui-chip ${on ? 'active' : ''}`}
                      aria-pressed={on}
                      onClick={toggle}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {rows.length === 0 ? (
                <Empty
                  action={
                    <>
                      <button
                        className="btn small"
                        onClick={() => {
                          setSearch('');
                          setKind('all');
                          setSlot('all');
                          setRarity('all');
                          setAffordable(false);
                          setUsable(false);
                        }}
                      >
                        Clear filters
                      </button>
                      {hasMore && (
                        <button className="btn small ghost" disabled={loadingOlder} onClick={loadOlder}>
                          {loadingOlder ? 'Loading older listings…' : `Show ${formatCount(total - loaded)} older`}
                        </button>
                      )}
                    </>
                  }
                >
                  {total === 0
                    ? 'No listings yet. Be the first to name a price — that is how markets begin.'
                    : hasMore
                      ? `Nothing in the newest ${loaded} listings matches these filters. ${formatCount(total - loaded)} older listings are not loaded yet — load them, or clear the filters.`
                      : 'No listing matches these filters. Clear them to see the whole board.'}
                </Empty>
              ) : (
                <div className="listing-list">
                  {rows.map((row) => (
                    <article key={row.listing.id} className={`listing ${row.own ? 'own' : ''}`}>
                      <button className="listing-open" onClick={() => setInspectId(row.listing.id)}>
                        <span className="listing-icon" style={{ color: rarityColor(row.listing.item.rarity) }}>
                          <Glyph name={row.listing.item.icon} size={22} />
                        </span>
                        <span className="listing-name" style={{ color: rarityColor(row.listing.item.rarity) }}>
                          {row.listing.item.name}
                          {row.listing.item.qty > 1 ? ` ×${row.listing.item.qty}` : ''}
                        </span>
                      </button>
                      <div className="listing-meta">
                        <span className="fineprint">
                          {row.listing.sellerName} · {timeAgo(row.listing.createdAt)}
                        </span>
                        <span className="listing-chips">
                          <RarityChip rarity={row.listing.item.rarity} />
                          <Chip>tier {row.listing.item.tier}</Chip>
                          {row.listing.item.qty > 1 && <Chip>{formatCount(row.perUnit)}g per unit</Chip>}
                          {row.deal && <Chip color="var(--good)">deal</Chip>}
                          {row.locked && <Chip color="var(--danger)">use at level {row.listing.item.minLevel}</Chip>}
                        </span>
                      </div>
                      <div className="listing-buy">
                        <strong className="mono gold">{formatCount(row.listing.price)}g</strong>
                        <button
                          className="btn small"
                          disabled={game.busy || row.own || !row.affordable}
                          onClick={() => game.act('/api/market/buy', { listingId: row.listing.id })}
                          title={row.own ? 'Your own listing' : row.affordable ? 'Buy this item' : 'Not enough gold'}
                        >
                          {row.own ? 'Yours' : row.affordable ? 'Buy' : 'Too costly'}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
              {hasMore && (
                <div className="market-more">
                  <button className="btn small ghost" disabled={loadingOlder} onClick={loadOlder}>
                    {loadingOlder
                      ? 'Loading older listings…'
                      : `Show older listings (${formatCount(total - loaded)} more)`}
                  </button>
                  <p className="fineprint">
                    You are looking at the newest {loaded} of {formatCount(total)} open listings. The counts, the
                    filters and the sort cover only what is loaded, so load the older ones before you decide nothing
                    matches.
                  </p>
                  {olderError && <p className="fineprint shop-error">{olderError}</p>}
                </div>
              )}
            </Panel>

            <Panel title="Your listings" kicker={`${mine.length} open · 5% tax on sale`}>
              {mine.length === 0 ? (
                <Empty action={<span className="fineprint">List an item from the Inventory panel.</span>}>
                  Nothing of yours is on the board.
                </Empty>
              ) : (
                <>
                  <div className="listing-list">
                    {mine.map((listing) => (
                      <article key={listing.id} className="listing own">
                        <button className="listing-open" onClick={() => setInspectId(listing.id)}>
                          <span className="listing-icon" style={{ color: rarityColor(listing.item.rarity) }}>
                            <Glyph name={listing.item.icon} size={22} />
                          </span>
                          <span className="listing-name" style={{ color: rarityColor(listing.item.rarity) }}>
                            {listing.item.name}
                            {listing.item.qty > 1 ? ` ×${listing.item.qty}` : ''}
                          </span>
                        </button>
                        <div className="listing-meta">
                          <span className="fineprint">listed {timeAgo(listing.createdAt)}</span>
                          <span className="listing-chips">
                            <Chip color="var(--gold)">asks {formatCount(listing.price)}g</Chip>
                            <Chip color="var(--good)">net {formatCount(Math.floor(listing.price * (1 - TAX)))}g</Chip>
                          </span>
                        </div>
                        <button
                          className="btn ghost small"
                          disabled={game.busy}
                          onClick={() => game.act('/api/market/cancel', { listingId: listing.id })}
                        >
                          Cancel
                        </button>
                      </article>
                    ))}
                  </div>
                  <p className="fineprint">
                    Asking {formatCount(mineTotal)}g in total. After tax you would keep{' '}
                    {formatCount(Math.floor(mineTotal * (1 - TAX)))}g if every listing sold.
                  </p>
                </>
              )}
            </Panel>
          </div>
        </>
      ) : (
        <Panel
          title="Local merchants"
          kicker={`${state.location.npcs.filter((n) => n.role === 'merchant').length} at ${state.location.name}`}
        >
          {state.location.npcs.filter((n) => n.role === 'merchant').length === 0 ? (
            <Empty>No merchants at this location. Try a town.</Empty>
          ) : (
            <div className="merchant-list">
              {state.location.npcs
                .filter((n) => n.role === 'merchant')
                .map((merchant) => (
                  <div key={merchant.id} className="merchant">
                    <div className="merchant-head">
                      <div>
                        <strong>{merchant.name}</strong>
                        <p className="fineprint">{merchant.greeting}</p>
                      </div>
                      <Chip color="var(--accent)">fixed prices</Chip>
                    </div>
                    <MerchantShop game={game} npcId={merchant.id} owned={owned} />
                  </div>
                ))}
            </div>
          )}
        </Panel>
      )}

      <ListingInspect
        row={inspected}
        gold={gold}
        level={level}
        busy={game.busy}
        onClose={() => setInspectId(null)}
        onBuy={() => {
          if (inspected) game.act('/api/market/buy', { listingId: inspected.listing.id });
          setInspectId(null);
        }}
      />
    </div>
  );
}
