import { useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, ItemCard, Panel, Sigil } from '../ui.tsx';
import { http } from '../api.ts';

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

function MerchantShop({ game, npcId }: { game: PanelProps['game']; npcId: string }) {
  const [shop, setShop] = useState<Shop | null>(null);
  const [loading, setLoading] = useState(false);

  async function open() {
    setLoading(true);
    try {
      setShop(await http<Shop>(`/api/merchant/${npcId}`));
    } catch (err) {
      game.toast(err instanceof Error ? err.message : 'The merchant is not talking.', 'bad');
    } finally {
      setLoading(false);
    }
  }

  if (!shop) {
    return (
      <button className="btn small" disabled={loading} onClick={open}>
        {loading ? 'Opening the stall…' : 'Browse their stock'}
      </button>
    );
  }

  return (
    <div className="shop-grid">
      {shop.items.map((entry) => (
        <div key={entry.templateId} className="shop-entry">
          <Sigil icon={entry.icon} size={34} color="var(--accent)" />
          <div className="shop-meta">
            <strong>{entry.name}</strong>
            <small>{entry.desc}</small>
          </div>
          <button
            className="btn tiny"
            disabled={game.busy || game.state!.character.gold < entry.price}
            onClick={() => game.act('/api/merchant/buy', { npcId, templateId: entry.templateId, qty: 1 })}
          >
            {entry.price}g
          </button>
        </div>
      ))}
    </div>
  );
}

export default function MarketPanel({ game }: PanelProps) {
  const state = game.state!;
  const { listings, mine } = state.market;

  return (
    <div className="market-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">player-driven economy</p>
          <h1 className="display">The Bazaar of Ten Thousand Doors</h1>
          <p className="lede">
            Listings are posted by players and settled on the server inside a transaction. A 5% tax removes gold from
            the world with every sale; nothing here is generated from nothing.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">your gold</span>
          <strong className="mono gold">{state.character.gold.toLocaleString()}</strong>
        </div>
      </header>

      <div className="market-columns">
        <Panel title="Open listings" kicker={`${listings.length} on the board`}>
          {listings.length === 0 && (
            <Empty>No listings yet. Be the first to name a price — that is how markets begin.</Empty>
          )}
          <div className="listing-list">
            {listings.map((listing) => {
              const own = mine.some((m) => m.id === listing.id);
              const afford = state.character.gold >= listing.price;
              return (
                <article key={listing.id} className="listing">
                  <ItemCard item={listing.item} compact />
                  <div className="listing-meta">
                    <span className="fineprint">{listing.sellerName}</span>
                    <strong className="mono gold">{listing.price.toLocaleString()}g</strong>
                  </div>
                  <button
                    className="btn small"
                    disabled={game.busy || own || !afford}
                    onClick={() => game.act('/api/market/buy', { listingId: listing.id })}
                    title={own ? 'Your own listing' : afford ? 'Buy this item' : 'Not enough gold'}
                  >
                    {own ? 'Yours' : afford ? 'Buy' : 'Too costly'}
                  </button>
                </article>
              );
            })}
          </div>
        </Panel>

        <Panel title="Your listings" kicker="5% tax on sale">
          {mine.length === 0 && <Empty>Nothing of yours is on the board. List from the Inventory panel.</Empty>}
          <div className="listing-list">
            {mine.map((listing) => (
              <article key={listing.id} className="listing">
                <ItemCard item={listing.item} compact />
                <div className="listing-meta">
                  <span className="fineprint">asking</span>
                  <strong className="mono gold">{listing.price.toLocaleString()}g</strong>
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
        </Panel>
      </div>

      <Panel title="Local merchants" kicker={`${state.location.npcs.filter((n) => n.role === 'merchant').length} here`}>
        {state.location.npcs.filter((n) => n.role === 'merchant').length === 0 ? (
          <Empty>No merchants at this location. Try a town.</Empty>
        ) : (
          <div className="merchant-list">
            {state.location.npcs
              .filter((n) => n.role === 'merchant')
              .map((merchant) => (
                <div key={merchant.id} className="merchant">
                  <div>
                    <strong>{merchant.name}</strong>
                    <p className="fineprint">{merchant.greeting}</p>
                  </div>
                  <div className="merchant-side">
                    <Chip color="var(--accent)">fixed prices</Chip>
                    <MerchantShop game={game} npcId={merchant.id} />
                  </div>
                </div>
              ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
