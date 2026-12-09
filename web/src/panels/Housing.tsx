import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, Panel } from '../ui.tsx';
import { http } from '../api.ts';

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

interface HouseView {
  owned: boolean;
  gold: number;
  types: HouseType[];
  house: { typeId: string; name: string; slots: number; storageCapacity: number; purchasedAt: number } | null;
  placed: Placed[];
  ownedFurniture: OwnedFurniture[];
  catalog: CatalogItem[];
  storage: StorageItem[];
  storageUsed: number;
}

interface VisitView {
  owner: { name: string; level: number };
  house: { typeId: string; name: string; slots: number };
  placed: Placed[];
  storageUsed: number;
  storageCapacity: number;
}

export default function HousingPanel({ game }: PanelProps) {
  const [view, setView] = useState<HouseView | null>(null);
  const [error, setError] = useState('');
  const [visitName, setVisitName] = useState('');
  const [visit, setVisit] = useState<VisitView | null>(null);
  const [visitError, setVisitError] = useState('');

  const load = useCallback(async () => {
    try {
      setView(await http<HouseView>('/api/house'));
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
    try {
      setVisit(await http<VisitView>(`/api/house/visit/${encodeURIComponent(name)}`));
      setVisitError('');
    } catch (err) {
      setVisit(null);
      setVisitError(err instanceof Error ? err.message : 'Nobody answers that door.');
    }
  }

  if (error) {
    return (
      <Panel title="Housing" kicker="a place of your own">
        <Empty>{error}</Empty>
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
      <Panel title="Housing" kicker="a place of your own" actions={<Chip color="#e8c15a">{view.gold} gold</Chip>}>
        <p className="lede">
          A house is bought once, for gold. It gives you decoration slots and a chest that keeps items safe. It changes
          no stat and pays no rent.
        </p>
        <div className="shop-grid">
          {view.types.map((type) => (
            <div key={type.id} className="shop-entry">
              <div
                className="sigil"
                style={{ background: `linear-gradient(135deg, ${type.colors[0]}, ${type.colors[1]})` }}
              />
              <div className="shop-meta">
                <strong>{type.name}</strong>
                <small>{type.desc}</small>
                <Chip color="#9aa4b2">
                  {type.slots} slots · {type.storage} chest stacks
                </Chip>
              </div>
              <button
                className="btn tiny primary"
                disabled={game.busy || view.gold < type.price}
                onClick={() => act('/api/house/buy', { houseType: type.id })}
              >
                {type.price.toLocaleString()} g
              </button>
            </div>
          ))}
        </div>
      </Panel>
    );
  }

  const house = view.house;
  const freeSlots: number[] = [];
  for (let slot = 1; slot <= house.slots; slot++) {
    if (!view.placed.some((item) => item.slot === slot)) freeSlots.push(slot);
  }
  const stowable = (game.state?.inventory.items ?? []).filter((item) => !item.equipped);

  return (
    <Panel
      title={house.name}
      kicker={`${view.placed.length} of ${house.slots} slots used · chest ${view.storageUsed} of ${house.storageCapacity}`}
      actions={<Chip color="#e8c15a">{view.gold} gold</Chip>}
    >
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

      {view.ownedFurniture.length > 0 && (
        <section style={{ marginTop: 20 }}>
          <h3 className="panel-title" style={{ fontSize: 16 }}>
            Your furniture
          </h3>
          <div className="shop-grid">
            {view.ownedFurniture.map((item) => (
              <div key={item.id} className="shop-entry">
                <div
                  className="sigil"
                  style={{ background: `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})` }}
                />
                <div className="shop-meta">
                  <strong>{item.name}</strong>
                  <small>
                    {item.placed} of {item.qty} placed · {item.category}
                  </small>
                </div>
                {freeSlots.length > 0 && item.placed < item.qty ? (
                  <button
                    className="btn tiny"
                    disabled={game.busy}
                    onClick={() => act('/api/house/furniture/place', { furnitureId: item.id, slot: freeSlots[0] })}
                  >
                    Place in {freeSlots[0]}
                  </button>
                ) : (
                  <Chip color="#9aa4b2">{freeSlots.length === 0 ? 'no free slot' : 'all placed'}</Chip>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section style={{ marginTop: 20 }}>
        <h3 className="panel-title" style={{ fontSize: 16 }}>
          Furniture shop
        </h3>
        <div className="shop-grid">
          {view.catalog.map((item) => (
            <div key={item.id} className="shop-entry">
              <div
                className="sigil"
                style={{ background: `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})` }}
              />
              <div className="shop-meta">
                <strong>{item.name}</strong>
                <small>{item.desc}</small>
                <Chip color="#9aa4b2">{item.category}</Chip>
              </div>
              <button
                className="btn tiny"
                disabled={game.busy || view.gold < item.price}
                onClick={() => act('/api/house/furniture/buy', { furnitureId: item.id })}
              >
                {item.price.toLocaleString()} g
              </button>
            </div>
          ))}
        </div>
      </section>

      <section style={{ marginTop: 20 }}>
        <h3 className="panel-title" style={{ fontSize: 16 }}>
          Chest · {view.storageUsed} of {house.storageCapacity}
        </h3>
        {view.storage.length === 0 && <p className="fineprint">The chest is empty.</p>}
        <div className="shop-grid">
          {view.storage.map((item) => (
            <div key={item.inventoryId} className="shop-entry">
              <div className="shop-meta">
                <strong>
                  {item.name}
                  {item.qty > 1 ? ` ×${item.qty}` : ''}
                </strong>
                <small>{item.rarity}</small>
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
      </section>

      <section style={{ marginTop: 20 }}>
        <h3 className="panel-title" style={{ fontSize: 16 }}>
          Put something in the chest
        </h3>
        {stowable.length === 0 && <p className="fineprint">Nothing in your bag can be stowed right now.</p>}
        <div className="shop-grid">
          {stowable.slice(0, 12).map((item) => (
            <div key={item.inventoryId} className="shop-entry">
              <div className="shop-meta">
                <strong>
                  {item.name}
                  {item.qty > 1 ? ` ×${item.qty}` : ''}
                </strong>
                <small>{item.slotLabel}</small>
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
      </section>

      <section style={{ marginTop: 20 }}>
        <h3 className="panel-title" style={{ fontSize: 16 }}>
          Visit a house
        </h3>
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
              {visit.owner.name} · level {visit.owner.level} · {visit.house.name} · {visit.placed.length} of{' '}
              {visit.house.slots} slots used · chest {visit.storageUsed} of {visit.storageCapacity}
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
          </div>
        )}
      </section>
    </Panel>
  );
}
