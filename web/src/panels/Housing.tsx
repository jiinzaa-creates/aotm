import { useCallback, useEffect, useRef, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Chip,
  Empty,
  FilterChips,
  Group,
  Panel,
  RarityChip,
  SearchInput,
  Segmented,
  SortSelect,
  Toolbar,
  formatCount,
  makeMatcher,
  useCollapse,
  useUiPref,
  useUnsavedWarning,
  type SegmentedOption,
  type SortOption,
} from '../ui.tsx';
import { http } from '../api.ts';
import './Housing.css';

interface HouseType {
  id: string;
  name: string;
  price: number;
  slots: number;
  storage: number;
  desc: string;
  colors: [string, string];
}

interface Placed {
  slot: number;
  id: string;
  name: string;
  category: string;
  colors: [string, string];
}

interface OwnedFurniture {
  id: string;
  name: string;
  category: string;
  price: number;
  qty: number;
  placed: number;
  colors: [string, string];
}

interface CatalogItem {
  id: string;
  name: string;
  price: number;
  category: string;
  desc: string;
  colors: [string, string];
}

interface StorageItem {
  inventoryId: string;
  templateId: string;
  name: string;
  rarity: string;
  qty: number;
}

interface GuestbookEntry {
  visitorName: string;
  note: string;
  at: number;
  cursor: string;
}

interface GuestbookPage {
  entries: GuestbookEntry[];
  total: number;
  pageSize: number;
}

interface HouseUpgrade {
  typeId: string;
  typeName: string;
  slots: number;
  storage: number;
  charge: number;
  affordable: boolean;
}

interface HouseView {
  owned: boolean;
  gold: number;
  types: HouseType[];
  upgrades: HouseUpgrade[];
  house: {
    typeId: string;
    typeName: string;
    name: string;
    slots: number;
    storageCapacity: number;
    purchasedAt: number;
  } | null;
  placed: Placed[];
  ownedFurniture: OwnedFurniture[];
  catalog: CatalogItem[];
  storage: StorageItem[];
  storageUsed: number;
  guestbook: GuestbookEntry[];
  guestbookCount: number;
}

interface VisitView {
  owner: { name: string; level: number };
  house: { typeId: string; typeName: string; name: string; slots: number };
  placed: Placed[];
  storageUsed: number;
  storageCapacity: number;
  guestbook: GuestbookEntry[];
  guestbookCount: number;
}

type HouseTab = 'rooms' | 'furniture' | 'chest' | 'book' | 'visit';
type FurnitureSort = 'name' | 'price' | 'category';
type KindFilter = 'all' | string;

const FURNITURE_SORTS: SortOption<FurnitureSort>[] = [
  { id: 'name', label: 'Name' },
  { id: 'price', label: 'Price' },
  { id: 'category', label: 'Kind' },
];

export default function HousingPanel({ game }: PanelProps) {
  const [view, setView] = useState<HouseView | null>(null);
  const [error, setError] = useState('');
  const [visitName, setVisitName] = useState('');
  const [visit, setVisit] = useState<VisitView | null>(null);
  const [visitError, setVisitError] = useState('');
  const [note, setNote] = useState('');
  const [signing, setSigning] = useState(false);
  const [pendingUpgrade, setPendingUpgrade] = useState('');
  const [pendingBuy, setPendingBuy] = useState('');
  const [olderBook, setOlderBook] = useState<GuestbookEntry[]>([]);
  const [olderVisit, setOlderVisit] = useState<GuestbookEntry[]>([]);
  const [loadingBook, setLoadingBook] = useState(false);
  const [bookError, setBookError] = useState('');
  const [loadingVisitBook, setLoadingVisitBook] = useState(false);
  const [visitBookError, setVisitBookError] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const noteDirty = Boolean(visit && !!visit.owner.name && note.trim().length > 0);
  const housingUnsavedMessage = noteDirty ? 'Your unsent guestbook note will be lost.' : '';
  useUnsavedWarning(Boolean(housingUnsavedMessage), housingUnsavedMessage);

  const [tab, setTab] = useUiPref<HouseTab>('housing.tab', 'rooms');
  const [shopSearch, setShopSearch] = useUiPref('housing.shopSearch', '');
  const [shopKind, setShopKind] = useUiPref<KindFilter>('housing.shopKind', 'all');
  const [shopSort, setShopSort] = useUiPref<FurnitureSort>('housing.shopSort', 'name');
  const [affordable, setAffordable] = useUiPref('housing.affordable', false);
  const [ownSearch, setOwnSearch] = useUiPref('housing.ownSearch', '');
  const [chestSearch, setChestSearch] = useUiPref('housing.chestSearch', '');
  const [stowSearch, setStowSearch] = useUiPref('housing.stowSearch', '');
  const groups = useCollapse('housing', { owned: true, shop: true, guestbook: true, upgrades: true });

  const load = useCallback(async () => {
    try {
      setView(await http<HouseView>('/api/house'));
      setOlderBook([]);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The door will not open.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: string, body: unknown) {
    const result = await game.act(path, body);
    if (result) await load();
  }

  async function doVisit() {
    const name = visitName.trim();
    if (!name) return;
    setOlderVisit([]);
    setVisitBookError('');
    try {
      setVisit(await http<VisitView>(`/api/house/visit/${encodeURIComponent(name)}`));
      setVisitError('');
    } catch (err) {
      setVisit(null);
      setVisitError(err instanceof Error ? err.message : 'Nobody answers that door.');
    }
  }

  async function rename() {
    const name = nameRef.current?.value.trim() ?? '';
    if (!name) return;
    const result = await game.act('/api/house/name', { name });
    if (result) await load();
  }

  async function sign() {
    if (!visit) return;
    const text = note.trim();
    if (!text) return;
    setSigning(true);
    try {
      const result = await game.act(`/api/house/visit/${encodeURIComponent(visit.owner.name)}/guestbook`, {
        note: text,
      });
      if (result) {
        setNote('');
        await doVisit();
      }
    } finally {
      setSigning(false);
    }
  }

  async function loadOlderBook(ownerName: string) {
    if (!view) return;
    const loaded = [...view.guestbook, ...olderBook];
    const last = loaded[loaded.length - 1];
    if (!last || loadingBook) return;
    setLoadingBook(true);
    setBookError('');
    try {
      const page = await http<GuestbookPage>(
        `/api/house/visit/${encodeURIComponent(ownerName)}/guestbook?before=${encodeURIComponent(last.cursor)}`,
      );
      setOlderBook((prev) => {
        const seen = new Set([...view.guestbook, ...prev].map((entry) => entry.cursor));
        return [...prev, ...page.entries.filter((entry) => !seen.has(entry.cursor))];
      });
    } catch (err) {
      setBookError(err instanceof Error ? err.message : 'Could not read older notes.');
    } finally {
      setLoadingBook(false);
    }
  }

  async function loadOlderVisit(ownerName: string) {
    if (!visit) return;
    const loaded = [...visit.guestbook, ...olderVisit];
    const last = loaded[loaded.length - 1];
    if (!last || loadingVisitBook) return;
    setLoadingVisitBook(true);
    setVisitBookError('');
    try {
      const page = await http<GuestbookPage>(
        `/api/house/visit/${encodeURIComponent(ownerName)}/guestbook?before=${encodeURIComponent(last.cursor)}`,
      );
      setOlderVisit((prev) => {
        const seen = new Set([...visit.guestbook, ...prev].map((entry) => entry.cursor));
        return [...prev, ...page.entries.filter((entry) => !seen.has(entry.cursor))];
      });
    } catch (err) {
      setVisitBookError(err instanceof Error ? err.message : 'Could not read older notes.');
    } finally {
      setLoadingVisitBook(false);
    }
  }

  function guestbookList(entries: GuestbookEntry[], total: number, own: boolean, loading: boolean, error: string, onMore: () => void) {
    const remaining = Math.max(0, total - entries.length);
    return (
      <>
        {entries.length === 0 ? (
          <p className="fineprint">
            {own ? 'No notes yet. Visitors can leave one when they visit.' : 'No notes yet. Be the first to sign.'}
          </p>
        ) : (
          entries.map((entry) => (
            <div key={entry.cursor} className="shop-entry" style={{ display: 'block' }}>
              <div className="row-between">
                <strong>{entry.visitorName}</strong>
                <span className="fineprint">{new Date(entry.at).toLocaleString()}</span>
              </div>
              <p style={{ margin: '4px 0 0' }}>{entry.note}</p>
            </div>
          ))
        )}
        {remaining > 0 && (
          <button className="btn tiny" disabled={loading} onClick={onMore}>
            {loading ? 'Turning pages…' : `Show older notes (${remaining} more)`}
          </button>
        )}
        {remaining > 0 && entries.length > 0 && (
          <p className="fineprint">Newest first. {entries.length} of {total} on screen.</p>
        )}
        {error && <p className="fineprint">{error}</p>}
      </>
    );
  }

  if (error) {
    return (
      <Panel title="Housing" kicker="a place of your own">
        <Empty
          action={
            <button className="btn tiny" onClick={() => void load()}>
              Try again
            </button>
          }
        >
          {error}
        </Empty>
      </Panel>
    );
  }

  if (!view) {
    return (
      <Panel title="Housing" kicker="a place of your own">
        <Empty>Looking for the key…</Empty>
      </Panel>
    );
  }

  if (!view.owned || !view.house) {
    return (
      <Panel
        title="Housing"
        kicker="a place of your own"
        actions={<Chip color="var(--gold)">{formatCount(view.gold)} gold</Chip>}
      >
        <p className="lede">
          A house is bought once, for gold, and it can grow into a bigger one later for the difference in price. It
          gives you decoration slots and a chest that keeps items safe. It changes no stat and pays no rent.
        </p>
        <div className="shop-grid">
          {view.types.map((type) => {
            const shortfall = Math.max(0, type.price - view.gold);
            const armed = pendingBuy === type.id;
            return (
              <div key={type.id} className="shop-entry">
                <div
                  className="sigil"
                  style={{ background: `linear-gradient(135deg, ${type.colors[0]}, ${type.colors[1]})` }}
                />
                <div className="shop-meta">
                  <strong>{type.name}</strong>
                  <small>{type.desc}</small>
                  <Chip>
                    {type.slots} slots · {type.storage} chest stacks
                  </Chip>
                </div>
                <button
                  className="btn tiny primary"
                  disabled={game.busy || shortfall > 0}
                  onClick={() => {
                    if (!armed) {
                      setPendingBuy(type.id);
                      return;
                    }
                    setPendingBuy('');
                    void act('/api/house/buy', { houseType: type.id });
                  }}
                  title={
                    shortfall > 0
                      ? `You need ${formatCount(shortfall)} more gold`
                      : armed
                        ? `Confirm buying the ${type.name}`
                        : `Buy the ${type.name} for ${formatCount(type.price)} gold`
                  }
                >
                  {armed
                    ? `Confirm ${formatCount(type.price)} g · ${formatCount(view.gold - type.price)} left`
                    : `${formatCount(type.price)} g`}
                  {shortfall > 0 && <small>{formatCount(shortfall)} short</small>}
                </button>
              </div>
            );
          })}
        </div>
      </Panel>
    );
  }

  const house = view.house;
  const freeSlots: number[] = [];
  for (let slot = 1; slot <= house.slots; slot++) {
    if (!view.placed.some((item) => item.slot === slot)) freeSlots.push(slot);
  }
  // Every item in the bag can be stowed; nothing is hidden behind a fixed cap.
  const stowable = (game.state?.inventory.items ?? []).filter((item) => !item.equipped);

  const categories = [...new Set(view.catalog.map((item) => item.category))].sort();
  const shopCounts = new Map<string, number>();
  for (const item of view.catalog) shopCounts.set(item.category, (shopCounts.get(item.category) ?? 0) + 1);

  const shopMatches = makeMatcher(shopSearch);
  const shopRows = view.catalog
    .filter(
      (item) => (shopKind === 'all' || item.category === shopKind) && shopMatches(item.name, item.desc, item.category),
    )
    .filter((item) => !affordable || item.price <= view.gold)
    .sort((a, b) => {
      if (shopSort === 'price') return a.price - b.price || a.name.localeCompare(b.name);
      if (shopSort === 'category') return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });

  const ownMatches = makeMatcher(ownSearch);
  const ownedRows = view.ownedFurniture
    .filter((item) => ownMatches(item.name, item.category))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const ownedByCategory = categories
    .map((category) => ({ category, rows: ownedRows.filter((item) => item.category === category) }))
    .filter((entry) => entry.rows.length > 0);
  const looseCategories = ownedRows.filter((item) => !categories.includes(item.category));

  const chestMatch = makeMatcher(chestSearch);
  const chestRows = view.storage.filter((item) => chestMatch(item.name, item.rarity, item.qty));
  const stowMatch = makeMatcher(stowSearch);
  const stowRows = stowable.filter((item) => stowMatch(item.name, item.slotLabel, item.rarity));

  const tabOptions: SegmentedOption<HouseTab>[] = [
    { id: 'rooms', label: 'Rooms', count: view.placed.length },
    { id: 'furniture', label: 'Furniture', count: view.ownedFurniture.length },
    { id: 'chest', label: 'Chest', count: view.storage.length },
    { id: 'book', label: 'Guestbook', count: view.guestbookCount },
    { id: 'visit', label: 'Visit' },
  ];

  function placePicker(item: OwnedFurniture) {
    const spare = item.qty - item.placed;
    if (spare < 1) return <Chip color="var(--ink-3)">all placed</Chip>;
    if (freeSlots.length === 0) return <Chip color="var(--ink-3)">no free slot</Chip>;
    return (
      <label className="ui-sort">
        <span className="kicker">slot</span>
        <select
          value=""
          disabled={game.busy}
          aria-label={`Place ${item.name} in a slot`}
          onChange={(event) => {
            const slot = Number(event.target.value);
            if (slot > 0) void act('/api/house/furniture/place', { furnitureId: item.id, slot });
          }}
        >
          <option value="">Place…</option>
          {freeSlots.map((slot) => (
            <option key={slot} value={slot}>
              Slot {slot}
            </option>
          ))}
        </select>
      </label>
    );
  }

  const roomsBody = (
    <div className="shop-grid">
      {Array.from({ length: house.slots }, (_, index) => index + 1).map((slot) => {
        const placed = view.placed.find((item) => item.slot === slot);
        return (
          <div key={slot} className="shop-entry">
            <div
              className="sigil"
              style={{
                background: placed
                  ? `linear-gradient(135deg, ${placed.colors[0]}, ${placed.colors[1]})`
                  : 'var(--panel-2, #1a1d26)',
              }}
            />
            <div className="shop-meta">
              <strong>{placed ? placed.name : `Slot ${slot}`}</strong>
              <small>{placed ? placed.category : 'empty'}</small>
            </div>
            {placed && (
              <button
                className="btn tiny"
                disabled={game.busy}
                onClick={() => act('/api/house/furniture/remove', { slot })}
              >
                Remove
              </button>
            )}
          </div>
        );
      })}
    </div>
  );

  const furnitureBody = (
    <>
      <Group
        label="Your furniture"
        count={view.ownedFurniture.length}
        open={groups.isOpen('owned')}
        onToggle={() => groups.toggle('owned')}
        right={<span className="fineprint">{freeSlots.length} free slot(s)</span>}
      >
        <SearchInput
          value={ownSearch}
          onChange={setOwnSearch}
          placeholder="search your furniture"
          label="Search your furniture"
        />
        {ownedRows.length === 0 ? (
          <Empty
            action={
              ownSearch ? (
                <button className="btn tiny" onClick={() => setOwnSearch('')}>
                  Clear search
                </button>
              ) : undefined
            }
          >
            {ownSearch
              ? 'No piece you own matches that search.'
              : 'You own no furniture yet. Buy a piece from the shop below.'}
          </Empty>
        ) : (
          <>
            {ownedByCategory.map((entry) => (
              <section key={entry.category} className="housing-category">
                <p className="kicker">
                  {entry.category} · {entry.rows.length}
                </p>
                <div className="shop-grid">
                  {entry.rows.map((item) => (
                    <div key={item.id} className="shop-entry">
                      <div
                        className="sigil"
                        style={{ background: `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})` }}
                      />
                      <div className="shop-meta">
                        <strong>
                          {item.name}
                          {item.qty > 1 ? ` ×${item.qty}` : ''}
                        </strong>
                        <small>
                          {item.placed} of {item.qty} placed
                        </small>
                      </div>
                      {placePicker(item)}
                    </div>
                  ))}
                </div>
              </section>
            ))}
            {looseCategories.length > 0 && (
              <div className="shop-grid">
                {looseCategories.map((item) => (
                  <div key={item.id} className="shop-entry">
                    <div className="shop-meta">
                      <strong>{item.name}</strong>
                      <small>
                        {item.placed} of {item.qty} placed · {item.category}
                      </small>
                    </div>
                    {placePicker(item)}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </Group>

      <Group
        label="Furniture shop"
        count={view.catalog.length}
        open={groups.isOpen('shop')}
        onToggle={() => groups.toggle('shop')}
      >
        <Toolbar
          right={<SortSelect value={shopSort} onChange={setShopSort} options={FURNITURE_SORTS} label="Sort by" />}
        >
          <SearchInput
            value={shopSearch}
            onChange={setShopSearch}
            placeholder="search the shop"
            label="Search the furniture shop"
          />
          <FilterChips
            value={shopKind}
            onChange={setShopKind}
            options={[
              { id: 'all', label: 'All kinds', count: view.catalog.length },
              ...categories.map((category) => ({
                id: category,
                label: category,
                count: shopCounts.get(category) ?? 0,
              })),
            ]}
            label="Furniture kind"
          />
        </Toolbar>
        <label className="housing-toggle fineprint">
          <input type="checkbox" checked={affordable} onChange={(event) => setAffordable(event.target.checked)} />
          Only what I can pay for
        </label>
        {shopRows.length === 0 ? (
          <Empty
            action={
              <button
                className="btn tiny"
                onClick={() => {
                  setShopSearch('');
                  setShopKind('all');
                  setAffordable(false);
                }}
              >
                Clear filters
              </button>
            }
          >
            No furniture matches these filters.
          </Empty>
        ) : (
          <div className="shop-grid">
            {shopRows.map((item) => {
              const owned = view.ownedFurniture.find((row) => row.id === item.id);
              const shortfall = Math.max(0, item.price - view.gold);
              return (
                <div key={item.id} className="shop-entry">
                  <div
                    className="sigil"
                    style={{ background: `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})` }}
                  />
                  <div className="shop-meta">
                    <strong>{item.name}</strong>
                    <small>{item.desc}</small>
                    <div className="chips">
                      <Chip>{item.category}</Chip>
                      {owned && <Chip color="var(--good)">owned ×{owned.qty}</Chip>}
                    </div>
                  </div>
                  <button
                    className="btn tiny"
                    disabled={game.busy || shortfall > 0}
                    onClick={() => act('/api/house/furniture/buy', { furnitureId: item.id })}
                    title={shortfall > 0 ? `You need ${formatCount(shortfall)} more gold` : 'Buy this piece'}
                  >
                    {formatCount(item.price)} g{shortfall > 0 && <small>{formatCount(shortfall)} short</small>}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Group>
    </>
  );

  const chestBody = (
    <>
      <section className="housing-category">
        <p className="kicker">
          In the chest · {formatCount(view.storageUsed)} of {formatCount(house.storageCapacity)} used
        </p>
        <SearchInput
          value={chestSearch}
          onChange={setChestSearch}
          placeholder="search the chest"
          label="Search the chest"
        />
        {view.storage.length === 0 ? (
          <Empty>Your chest is empty. Store something from your bag below.</Empty>
        ) : chestRows.length === 0 ? (
          <Empty
            action={
              <button className="btn tiny" onClick={() => setChestSearch('')}>
                Clear search
              </button>
            }
          >
            Nothing in the chest matches that search.
          </Empty>
        ) : (
          <div className="shop-grid">
            {chestRows.map((item) => (
              <div key={item.inventoryId} className="shop-entry">
                <div className="shop-meta">
                  <strong>
                    {item.name}
                    {item.qty > 1 ? ` ×${item.qty}` : ''}
                  </strong>
                  <RarityChip rarity={item.rarity} />
                </div>
                <button
                  className="btn tiny"
                  disabled={game.busy}
                  onClick={() => act('/api/house/storage/withdraw', { inventoryId: item.inventoryId })}
                >
                  Take
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="housing-category">
        <p className="kicker">Put something in the chest · {stowable.length} stack(s) in your bag</p>
        <SearchInput
          value={stowSearch}
          onChange={setStowSearch}
          placeholder="search your bag"
          label="Search your bag"
        />
        {stowable.length === 0 ? (
          <Empty>Nothing in your bag can be stowed right now. Equipped gear stays on you.</Empty>
        ) : stowRows.length === 0 ? (
          <Empty
            action={
              <button className="btn tiny" onClick={() => setStowSearch('')}>
                Clear search
              </button>
            }
          >
            No item in your bag matches that search.
          </Empty>
        ) : (
          <div className="shop-grid">
            {stowRows.map((item) => (
              <div key={item.inventoryId} className="shop-entry">
                <div className="shop-meta">
                  <strong>
                    {item.name}
                    {item.qty > 1 ? ` ×${item.qty}` : ''}
                  </strong>
                  <div className="chips">
                    <Chip>{item.slotLabel}</Chip>
                    <RarityChip rarity={item.rarity} />
                  </div>
                </div>
                <button
                  className="btn tiny"
                  disabled={game.busy}
                  onClick={() => act('/api/house/storage/deposit', { inventoryId: item.inventoryId })}
                >
                  Store
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );

  const bookBody = (
    <Group
      label="Notes on your door"
      count={view.guestbookCount}
      open={groups.isOpen('guestbook')}
      onToggle={() => groups.toggle('guestbook')}
    >
      <div className="shop-grid">{guestbookList([...view.guestbook, ...olderBook], view.guestbookCount, true, loadingBook, bookError, () => void loadOlderBook(game.state?.character.name ?? ''))}</div>
    </Group>
  );

  const visitBody = (
    <>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          className="admin-search"
          value={visitName}
          placeholder="Character name"
          maxLength={64}
          onChange={(event) => setVisitName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void doVisit();
          }}
        />
        <button className="btn tiny" disabled={!visitName.trim()} onClick={() => void doVisit()}>
          Visit
        </button>
      </div>
      {visitError && <p className="fineprint">{visitError}</p>}
      {visit && (
        <div style={{ marginTop: 12 }}>
          <p className="fineprint">
            {visit.owner.name} · level {visit.owner.level} · {visit.house.name} ({visit.house.typeName}) ·{' '}
            {visit.placed.length} of {visit.house.slots} slots used · chest {visit.storageUsed} of{' '}
            {visit.storageCapacity}
          </p>
          <div className="shop-grid">
            {visit.placed.length === 0 && <p className="fineprint">The rooms are bare.</p>}
            {visit.placed.map((item) => (
              <div key={item.slot} className="shop-entry">
                <div
                  className="sigil"
                  style={{ background: `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})` }}
                />
                <div className="shop-meta">
                  <strong>{item.name}</strong>
                  <small>{item.category}</small>
                </div>
              </div>
            ))}
          </div>

          <h3 className="panel-title" style={{ fontSize: 16, marginTop: 16 }}>
            Guestbook · {visit.guestbookCount} note{visit.guestbookCount === 1 ? '' : 's'}
          </h3>
          <div className="shop-grid">{guestbookList([...visit.guestbook, ...olderVisit], visit.guestbookCount, false, loadingVisitBook, visitBookError, () => visit && void loadOlderVisit(visit.owner.name))}</div>

          {visit.owner.name !== game.state?.character.name ? (
            <div style={{ marginTop: 10 }}>
              <h3 className="panel-title" style={{ fontSize: 16 }}>
                Leave a note
              </h3>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="admin-search"
                  value={note}
                  placeholder="A short note"
                  maxLength={160}
                  onChange={(event) => setNote(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void sign();
                  }}
                />
                <button className="btn tiny primary" disabled={signing || !note.trim()} onClick={() => void sign()}>
                  Sign
                </button>
              </div>
              <p className="fineprint">One note per visitor. A new note replaces your last one.</p>
            </div>
          ) : (
            <p className="fineprint" style={{ marginTop: 10 }}>
              This is your own guestbook.
            </p>
          )}
        </div>
      )}
    </>
  );

  return (
    <Panel
      title="Housing"
      kicker={`${house.name} · ${house.typeName} · ${view.placed.length} of ${house.slots} slots used · chest ${view.storageUsed} of ${house.storageCapacity}`}
      actions={<Chip color="var(--gold)">{formatCount(view.gold)} gold</Chip>}
    >
      <section className="housing-rename">
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            key={house.name}
            ref={nameRef}
            className="admin-search"
            defaultValue={house.name}
            maxLength={40}
            placeholder="Name your house"
            aria-label="House name"
            onKeyDown={(event) => {
              if (event.key === 'Enter') void rename();
            }}
          />
          <button className="btn tiny" disabled={game.busy} onClick={() => void rename()}>
            Rename
          </button>
        </div>
        <p className="fineprint">Visitors see this name. The type stays {house.typeName}.</p>
      </section>

      {view.upgrades.length > 0 && (
        <Group
          label="Grow your home"
          count={view.upgrades.length}
          open={groups.isOpen('upgrades')}
          onToggle={() => groups.toggle('upgrades')}
        >
          <p className="fineprint">Pay only the difference. Your furniture, chest, guestbook and name move with you.</p>
          <div className="shop-grid">
            {view.upgrades.map((upgrade) => {
              const shortfall = Math.max(0, upgrade.charge - view.gold);
              const armed = pendingUpgrade === upgrade.typeId;
              return (
                <div key={upgrade.typeId} className="shop-entry">
                  <div className="shop-meta">
                    <strong>{upgrade.typeName}</strong>
                    <Chip>
                      {upgrade.slots} slots · {upgrade.storage} chest stacks
                    </Chip>
                    <small>
                      {shortfall > 0
                        ? `${formatCount(shortfall)} gold short`
                        : `Pay ${formatCount(upgrade.charge)} gold more`}
                    </small>
                  </div>
                  <button
                    className="btn tiny primary"
                    disabled={game.busy || shortfall > 0}
                    onClick={() => {
                      if (!armed) {
                        setPendingUpgrade(upgrade.typeId);
                        return;
                      }
                      setPendingUpgrade('');
                      void act('/api/house/upgrade', { houseType: upgrade.typeId });
                    }}
                    title={
                      shortfall > 0
                        ? `You need ${formatCount(shortfall)} more gold`
                        : `Confirm growing into the ${upgrade.typeName}`
                    }
                  >
                    {armed ? `Confirm ${formatCount(upgrade.charge)} g` : `Grow · ${formatCount(upgrade.charge)} g`}
                  </button>
                </div>
              );
            })}
          </div>
        </Group>
      )}

      <Segmented value={tab} onChange={setTab} options={tabOptions} label="Housing section" />

      {tab === 'rooms' && roomsBody}
      {tab === 'furniture' && furnitureBody}
      {tab === 'chest' && chestBody}
      {tab === 'book' && bookBody}
      {tab === 'visit' && visitBody}
    </Panel>
  );
}
