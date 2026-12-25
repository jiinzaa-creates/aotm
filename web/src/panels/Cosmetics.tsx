import { useCallback, useEffect, useState } from 'react';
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
  rarityRank,
  useCollapse,
  useUiPref,
  type SegmentedOption,
  type SortOption,
} from '../ui.tsx';
import { http } from '../api.ts';
import { AvatarCard, selfAvatar } from '../components/AvatarCard.tsx';
import PremiumStore from './Store.tsx';

interface CosmeticView {
  id: string;
  name: string;
  slot: string;
  source: string;
  season?: string;
  rarity: string;
  price: number;
  desc: string;
  colors: [string, string];
  shardPrice?: number;
  owned: boolean;
  equipped: boolean;
}

interface CosmeticsView {
  gold: number;
  slots: { id: string; label: string; description: string }[];
  items: CosmeticView[];
  equipped: Record<string, string | null>;
}

type OwnFilter = 'all' | 'owned' | 'store' | 'worn';
type SortKey = 'slot' | 'name' | 'price' | 'rarity';

const SORTS: SortOption<SortKey>[] = [
  { id: 'slot', label: 'Slot' },
  { id: 'name', label: 'Name' },
  { id: 'price', label: 'Price' },
  { id: 'rarity', label: 'Rarity' },
];

export default function CosmeticsPanel(props: PanelProps) {
  const { game, navigate } = props;
  const [tab, setTab] = useUiPref<'wardrobe' | 'premium'>('cosmetics.tab', 'wardrobe');
  const [view, setView] = useState<CosmeticsView | null>(null);
  const [error, setError] = useState('');
  const [buying, setBuying] = useState('');

  const [search, setSearch] = useUiPref('cosmetics.search', '');
  const [slotFilter, setSlotFilter] = useUiPref<string>('cosmetics.slot', 'all');
  const [ownFilter, setOwnFilter] = useUiPref<OwnFilter>('cosmetics.own', 'all');
  const [sort, setSort] = useUiPref<SortKey>('cosmetics.sort', 'slot');
  const groups = useCollapse('cosmetics', { preview: true, worn: true, owned: true, store: true });

  const load = useCallback(async () => {
    try {
      setView(await http<CosmeticsView>('/api/cosmetics'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The wardrobe could not be opened.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: string, body: unknown) {
    const result = await game.act(path, body);
    if (result) await load();
  }

  const tabBar = (
    <div className="store-tabs">
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { id: 'wardrobe', label: 'Wardrobe', count: view?.items.length },
          { id: 'premium', label: 'Premium Store' },
        ]}
        label="Cosmetics view"
      />
    </div>
  );

  if (tab === 'premium') {
    return (
      <div>
        {tabBar}
        <PremiumStore {...props} />
      </div>
    );
  }

  if (error) {
    return (
      <Panel title="Cosmetics" kicker="appearance only">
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
      <Panel title="Cosmetics" kicker="appearance only">
        <Empty>Opening the wardrobe…</Empty>
      </Panel>
    );
  }

  const slotOrder = view.slots.map((slot) => slot.id);
  const slotLabel = (id: string) => view.slots.find((slot) => slot.id === id)?.label ?? id;
  const worn = view.slots.filter((slot) => view.equipped[slot.id]);

  const counts = {
    all: view.items.length,
    owned: view.items.filter((item) => item.owned).length,
    store: view.items.filter((item) => !item.owned && item.source === 'store').length,
    worn: view.items.filter((item) => item.equipped).length,
  };

  const slotOptions: SegmentedOption<string>[] = [
    { id: 'all', label: 'All slots', count: view.items.length },
    ...view.slots.map((slot) => ({
      id: slot.id,
      label: slot.label,
      count: view.items.filter((item) => item.slot === slot.id).length,
    })),
  ];

  const ownOptions: SegmentedOption<OwnFilter>[] = [
    { id: 'all', label: 'Everything', count: counts.all },
    { id: 'owned', label: 'Owned', count: counts.owned },
    { id: 'store', label: 'For gold', count: counts.store },
    { id: 'worn', label: 'Worn', count: counts.worn },
  ];

  const matches = makeMatcher(search);
  const visible = view.items
    .filter((item) => {
      if (slotFilter !== 'all' && item.slot !== slotFilter) return false;
      if (ownFilter === 'owned' && !item.owned) return false;
      if (ownFilter === 'store' && (item.owned || item.source !== 'store')) return false;
      if (ownFilter === 'worn' && !item.equipped) return false;
      return matches(item.name, item.desc, item.slot, item.rarity);
    })
    .sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'price') return a.price - b.price || a.name.localeCompare(b.name);
      if (sort === 'rarity') return rarityRank(b.rarity) - rarityRank(a.rarity) || a.name.localeCompare(b.name);
      return slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot) || a.name.localeCompare(b.name);
    });

  const ownedRows = visible.filter((item) => item.owned);
  const storeRows = visible.filter((item) => !item.owned);
  const filtersOn = Boolean(search) || slotFilter !== 'all' || ownFilter !== 'all';

  function clearFilters() {
    setSearch('');
    setSlotFilter('all');
    setOwnFilter('all');
  }

  const gold = view.gold;

  // The same card other players see, drawn from what is equipped right now.
  // It follows every equip and unequip because `view` is reloaded each time.
  const ownCharacter = game.state?.character ?? null;
  const previewEquipped = view.slots
    .map((slot) => view.equipped[slot.id])
    .filter((id): id is string => Boolean(id))
    .map((id) => view.items.find((item) => item.id === id))
    .filter((item): item is CosmeticView => Boolean(item))
    .map((item) => ({ slot: item.slot, id: item.id, name: item.name, colors: item.colors }));

  function row(item: CosmeticView) {
    const shortfall = Math.max(0, item.price - gold);
    const armed = buying === item.id;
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
            <Chip>{slotLabel(item.slot)}</Chip>
            <RarityChip rarity={item.rarity} />
            {item.season && <Chip color="var(--accent)">{item.season}</Chip>}
          </div>
        </div>
        {item.equipped ? (
          <button
            className="btn tiny ghost"
            disabled={game.busy}
            onClick={() => act('/api/cosmetics/unequip', { slot: item.slot })}
          >
            Worn · remove
          </button>
        ) : item.owned ? (
          <button
            className="btn tiny"
            disabled={game.busy}
            onClick={() => act('/api/cosmetics/equip', { cosmeticId: item.id })}
          >
            Equip
          </button>
        ) : item.source === 'pass' ? (
          <button className="btn tiny ghost" onClick={() => navigate('pass')}>
            Season pass
          </button>
        ) : item.source === 'premium' ? (
          <button className="btn tiny ghost" onClick={() => navigate('pass')}>
            Premium pass
          </button>
        ) : item.source === 'founder' ? (
          <button className="btn tiny ghost" onClick={() => setTab('premium')}>
            Founder pack
          </button>
        ) : item.source === 'shards' ? (
          <button
            className="btn tiny"
            disabled={game.busy}
            title={`Buy in the Premium Store for ${item.shardPrice ?? 0} Aether Shards`}
            onClick={() => setTab('premium')}
          >
            {formatCount(item.shardPrice ?? 0)} shards
          </button>
        ) : (
          <button
            className="btn tiny"
            disabled={game.busy || shortfall > 0}
            onClick={() => {
              if (!armed) {
                setBuying(item.id);
                return;
              }
              setBuying('');
              void act('/api/cosmetics/buy', { cosmeticId: item.id });
            }}
            title={
              shortfall > 0
                ? `You need ${formatCount(shortfall)} more gold`
                : armed
                  ? `Confirm buying ${item.name}`
                  : 'Buy this cosmetic — click again to confirm'
            }
          >
            {armed
              ? `Confirm ${formatCount(item.price)} g · ${formatCount(gold - item.price)} left`
              : `${formatCount(item.price)} g`}
            {shortfall > 0 && <small>{formatCount(shortfall)} short</small>}
          </button>
        )}
      </div>
    );
  }

  return (
    <div>
      {tabBar}
      <Panel
      title="Cosmetics"
      kicker="appearance only — no stats, no advantage"
      actions={<Chip color="var(--gold)">{formatCount(view.gold)} gold</Chip>}
    >
      <p className="fineprint">
        Gold cosmetics are paid for with gold earned in play or claimed free from the season pass. New premium
        cosmetics cost Aether Shards in the Premium Store tab. Nothing here changes a stat.
      </p>

      <Group
        label="How others see you"
        count={previewEquipped.length}
        open={groups.isOpen('preview')}
        onToggle={() => groups.toggle('preview')}
      >
        <div className="avatar-preview">
          {/* fit-content keeps a wide look from stretching across the panel */}
          <AvatarCard avatar={ownCharacter ? selfAvatar(ownCharacter, previewEquipped) : null} size="lg" />
          <p className="fineprint">
            Seen in party, guild, rankings, arena and on your character sheet. Nothing here changes a stat.
          </p>
        </div>
      </Group>

      <div className="chips">
        <Chip color="var(--ink-2)">
          {counts.worn} of {view.slots.length} slots worn
        </Chip>
        <Chip color="var(--good)">{counts.owned} owned</Chip>
        <Chip>{counts.store} for gold</Chip>
      </div>

      <Group label="Worn now" count={worn.length} open={groups.isOpen('worn')} onToggle={() => groups.toggle('worn')}>
        <div className="shop-grid">
          {worn.length === 0 && <Empty>Nothing is worn. Pick a piece below.</Empty>}
          {worn.map((slot) => {
            const item = view.items.find((entry) => entry.id === view.equipped[slot.id]);
            return (
              <div key={slot.id} className="shop-entry">
                <div
                  className="sigil"
                  style={{
                    background: item
                      ? `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})`
                      : 'var(--panel-2, #1a1d26)',
                  }}
                />
                <div className="shop-meta">
                  <strong>{slot.label}</strong>
                  <small>{item ? item.name : slot.description}</small>
                  {item && <small className="fineprint">Seen in party, guild, rankings, arena</small>}
                </div>
                <button
                  className="btn tiny"
                  disabled={game.busy}
                  onClick={() => act('/api/cosmetics/unequip', { slot: slot.id })}
                >
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      </Group>

      <Toolbar right={<SortSelect value={sort} onChange={setSort} options={SORTS} label="Sort by" />}>
        <SearchInput value={search} onChange={setSearch} placeholder="search cosmetics" label="Search cosmetics" />
        <Segmented value={ownFilter} onChange={setOwnFilter} options={ownOptions} label="Ownership" />
      </Toolbar>
      <FilterChips value={slotFilter} onChange={setSlotFilter} options={slotOptions} label="Filter by slot" />

      {visible.length === 0 && (
        <Empty
          action={
            filtersOn ? (
              <button className="btn tiny" onClick={clearFilters}>
                Clear filters
              </button>
            ) : (
              <button className="btn tiny" onClick={() => navigate('pass')}>
                See season rewards
              </button>
            )
          }
        >
          {filtersOn
            ? 'No cosmetic matches these filters.'
            : 'The wardrobe is empty. Claim free season rewards and buy pieces with gold.'}
        </Empty>
      )}

      {ownedRows.length > 0 && (
        <Group
          label="Owned"
          count={ownedRows.length}
          open={groups.isOpen('owned')}
          onToggle={() => groups.toggle('owned')}
        >
          <div className="shop-grid">{ownedRows.map(row)}</div>
        </Group>
      )}

      {storeRows.length > 0 && (
        <Group
          label="Not owned yet"
          count={storeRows.length}
          open={groups.isOpen('store')}
          onToggle={() => groups.toggle('store')}
        >
          <div className="shop-grid">{storeRows.map(row)}</div>
        </Group>
      )}

      <p className="fineprint">Owned pieces stay on the account. Equipping one slot never removes another slot.</p>
      </Panel>
    </div>
  );
}
