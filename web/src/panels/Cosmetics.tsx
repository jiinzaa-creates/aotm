import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, Panel } from '../ui.tsx';
import { http } from '../api.ts';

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
  owned: boolean;
  equipped: boolean;
}

interface CosmeticsView {
  gold: number;
  slots: { id: string; label: string; description: string }[];
  items: CosmeticView[];
  equipped: Record<string, string | null>;
}

const RARITY_COLOR: Record<string, string> = {
  common: '#9aa4b2',
  rare: '#6fa8ff',
  epic: '#b07cff',
  legendary: '#e8c15a',
};

export default function CosmeticsPanel({ game, navigate }: PanelProps) {
  const [view, setView] = useState<CosmeticsView | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setView(await http<CosmeticsView>('/api/cosmetics'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The store is closed.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: string, body: unknown) {
    const result = await game.act(path, body);
    if (result) await load();
  }

  if (error) {
    return (
      <Panel title="Cosmetics" kicker="appearance only">
        <Empty>{error}</Empty>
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

  const worn = view.slots.filter((slot) => view.equipped[slot.id]);

  return (
    <Panel
      title="Cosmetics"
      kicker="appearance only — no stats, no advantage"
      actions={<Chip color="#e8c15a">{view.gold.toLocaleString()} gold</Chip>}
    >
      <div className="shop-grid">
        {view.slots.map((slot) => {
          const equippedId = view.equipped[slot.id];
          const equipped = view.items.find((item) => item.id === equippedId);
          return (
            <div key={slot.id} className="shop-entry">
              <div
                className="sigil"
                style={{
                  background: equipped
                    ? `linear-gradient(135deg, ${equipped.colors[0]}, ${equipped.colors[1]})`
                    : 'var(--panel-2, #1a1d26)',
                }}
              />
              <div className="shop-meta">
                <strong>{slot.label}</strong>
                <small>{equipped ? equipped.name : slot.description}</small>
              </div>
              {equipped && (
                <button
                  className="btn tiny"
                  disabled={game.busy}
                  onClick={() => act('/api/cosmetics/unequip', { slot: slot.id })}
                >
                  Remove
                </button>
              )}
            </div>
          );
        })}
      </div>

      <p className="kicker" style={{ marginTop: 18 }}>
        {worn.length} of {view.slots.length} slots worn
      </p>

      {view.slots.map((slot) => {
        const items = view.items.filter((item) => item.slot === slot.id);
        return (
          <section key={slot.id} style={{ marginTop: 18 }}>
            <h3 className="panel-title" style={{ fontSize: 16 }}>
              {slot.label}
            </h3>
            <div className="shop-grid">
              {items.map((item) => (
                <div key={item.id} className="shop-entry">
                  <div
                    className="sigil"
                    style={{ background: `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})` }}
                  />
                  <div className="shop-meta">
                    <strong>{item.name}</strong>
                    <small>{item.desc}</small>
                    <Chip color={RARITY_COLOR[item.rarity] ?? '#9aa4b2'}>{item.rarity}</Chip>
                  </div>
                  {item.equipped ? (
                    <Chip color="#7fd6d0">worn</Chip>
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
                  ) : (
                    <button
                      className="btn tiny"
                      disabled={game.busy || view.gold < item.price}
                      onClick={() => act('/api/cosmetics/buy', { cosmeticId: item.id })}
                    >
                      {item.price.toLocaleString()} g
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </Panel>
  );
}
