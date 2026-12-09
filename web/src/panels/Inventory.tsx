import { useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, ItemCard, Panel, Sigil } from '../ui.tsx';
import { Glyph, RARITY_COLORS } from '../glyphs.tsx';
import type { ItemView } from '../types.ts';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'consumable', label: 'Consumables' },
  { id: 'material', label: 'Materials' },
  { id: 'manual', label: 'Manuals' },
] as const;

const SLOTS = ['weapon', 'head', 'chest', 'legs', 'hands', 'feet', 'ring', 'amulet', 'relic'];

export default function InventoryPanel({ game }: PanelProps) {
  const state = game.state!;
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [price, setPrice] = useState(100);

  const selected = useMemo(
    () => state.inventory.items.find((item) => item.inventoryId === selectedId) ?? null,
    [selectedId, state.inventory.items],
  );

  const filtered = state.inventory.items.filter((item) => {
    if (filter === 'all') return true;
    if (filter === 'equipment') return ['weapon', 'armor', 'accessory', 'relic'].includes(item.kind);
    return item.kind === filter;
  });

  const implemented = (item: ItemView) => ['weapon', 'armor', 'accessory', 'relic'].includes(item.kind);
  const enhanceCost = selected ? 40 * selected.tier * (selected.upgrade + 1) : 0;
  const enhanceDust = selected ? 1 + Math.floor(selected.upgrade / 2) + selected.tier : 0;
  const enhanceChance = selected ? Math.max(35, Math.round((0.95 - selected.upgrade * 0.06) * 100)) : 0;

  return (
    <div className="inventory-panel">
      <div className="inventory-top">
        <Panel
          title="Equipped"
          kicker={`${state.inventory.items.filter((i) => i.equipped).length} of 9 slots`}
          className="equip-panel"
        >
          <div className="equip-grid">
            {SLOTS.map((slot) => {
              const item = state.inventory.equipped[slot];
              return (
                <div key={slot} className={`equip-slot ${item ? 'filled' : ''}`}>
                  <span className="kicker">{slot}</span>
                  {item ? (
                    <button
                      className="equip-item"
                      style={{ color: RARITY_COLORS[item.rarity] }}
                      onClick={() => setSelectedId(item.inventoryId)}
                    >
                      <Glyph name={item.icon} size={22} />
                      <span>
                        {item.name}
                        {item.upgrade > 0 ? ` +${item.upgrade}` : ''}
                      </span>
                    </button>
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
          kicker={`${state.inventory.items.length} / ${state.inventory.capacity} carried`}
          className="bag-panel"
        >
          <div className="segmented small">
            {FILTERS.map((option) => (
              <button
                key={option.id}
                className={filter === option.id ? 'active' : ''}
                onClick={() => setFilter(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          {filtered.length === 0 ? (
            <Empty>Nothing here. Loot drops from fights, gathering and the market.</Empty>
          ) : (
            <div className="item-grid">
              {filtered.map((item) => (
                <ItemCard
                  key={item.inventoryId}
                  item={item}
                  selected={selectedId === item.inventoryId}
                  onClick={() => {
                    setSelectedId(item.inventoryId);
                    setPrice(Math.max(1, item.value));
                  }}
                />
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Item details"
        kicker={selected ? `${selected.rarity} · ${selected.slotLabel}` : 'select an item'}
        className="item-detail"
      >
        {!selected ? (
          <Empty>
            Select an item to inspect it. Every item instance has its own id — nothing is duplicated by the client.
          </Empty>
        ) : (
          <div className="detail-grid">
            <div className="detail-left">
              <div className="detail-head">
                <Sigil icon={selected.icon} size={52} color={RARITY_COLORS[selected.rarity]} />
                <div>
                  <h3 style={{ color: RARITY_COLORS[selected.rarity] }}>
                    {selected.name} {selected.upgrade > 0 ? `+${selected.upgrade}` : ''}
                  </h3>
                  <p className="fineprint">
                    tier {selected.tier} · requires level {selected.minLevel} · {selected.kind}
                  </p>
                  <div className="chips">
                    <Chip color={RARITY_COLORS[selected.rarity]}>{selected.rarity}</Chip>
                    {selected.element && <Chip color="var(--energy)">{selected.element}</Chip>}
                    {selected.qty > 1 && <Chip>×{selected.qty}</Chip>}
                    {selected.equipped && <Chip color="#7ff5b0">equipped</Chip>}
                  </div>
                </div>
              </div>
              <p className="item-desc">{selected.desc}</p>
              {(selected.power > 0 || selected.defense > 0) && (
                <div className="stat-list compact">
                  {selected.power > 0 && (
                    <div>
                      <span>Power</span>
                      <strong className="mono">{Math.round(selected.power * (1 + selected.upgrade * 0.08))}</strong>
                    </div>
                  )}
                  {selected.defense > 0 && (
                    <div>
                      <span>Defence</span>
                      <strong className="mono">{Math.round(selected.defense * (1 + selected.upgrade * 0.08))}</strong>
                    </div>
                  )}
                </div>
              )}
              {selected.affixes.length > 0 && (
                <ul className="affix-list">
                  {selected.affixes.map((affix, index) => (
                    <li key={`${affix.id}-${index}`}>{affix.label}</li>
                  ))}
                </ul>
              )}
              {selected.effect?.heal && <p className="fineprint">Restores {selected.effect.heal} health.</p>}
              {selected.effect?.energy && <p className="fineprint">Restores {selected.effect.energy} energy.</p>}
              {selected.effect?.xp && <p className="fineprint">Grants {selected.effect.xp} experience.</p>}
              {selected.effect?.teaches && <p className="fineprint">Teaches a technique when studied.</p>}
            </div>

            <div className="detail-actions">
              {implemented(selected) && !selected.equipped && (
                <button
                  className="btn"
                  disabled={game.busy}
                  onClick={() => game.act('/api/inventory/equip', { itemId: selected.inventoryId })}
                >
                  Equip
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
              {(selected.kind === 'consumable' || selected.kind === 'manual') && (
                <button
                  className="btn"
                  disabled={game.busy}
                  onClick={() => game.act('/api/inventory/use', { itemId: selected.inventoryId })}
                >
                  {selected.kind === 'manual' ? 'Study manual' : 'Use'}
                </button>
              )}
              {implemented(selected) && (
                <>
                  <button
                    className="btn"
                    disabled={game.busy}
                    onClick={() => game.act('/api/inventory/enhance', { itemId: selected.inventoryId })}
                  >
                    Enhance +{selected.upgrade + 1}
                    <small>
                      {enhanceCost} gold · {enhanceDust} dust · {enhanceChance}%
                    </small>
                  </button>
                  <button
                    className="btn ghost"
                    disabled={game.busy}
                    onClick={() => game.act('/api/inventory/salvage', { itemId: selected.inventoryId })}
                  >
                    Salvage
                  </button>
                </>
              )}
              <button
                className="btn ghost"
                disabled={game.busy}
                onClick={() => game.act('/api/inventory/sell', { itemId: selected.inventoryId })}
              >
                Sell for {selected.value * selected.qty} gold
              </button>

              <div className="market-form">
                <label>
                  <span>Market price (whole stack)</span>
                  <input type="number" min={1} value={price} onChange={(e) => setPrice(Number(e.target.value))} />
                </label>
                <button
                  className="btn small"
                  disabled={game.busy || selected.equipped}
                  onClick={() => game.act('/api/market/list', { itemId: selected.inventoryId, price })}
                >
                  List on market
                </button>
                <p className="fineprint">5% tax on sale. Listed items leave your bag until sold or cancelled.</p>
              </div>
            </div>
          </div>
        )}
      </Panel>

      <Panel title="Crafting bench" kicker="recipes known everywhere" className="span-2">
        <div className="recipe-list">
          {[
            { id: 'brew-minor', name: 'Minor Healing Draught ×2', cost: '2 aether dust · 10 gold' },
            { id: 'brew-greater', name: 'Greater Healing Draught', cost: '3 aether dust · 1 beast hide · 45 gold' },
            { id: 'brew-tonic', name: 'Energy Tonic ×2', cost: '1 spirit ember · 1 aether dust · 30 gold' },
            { id: 'forge-pendant', name: 'Aether Pendant', cost: '1 star metal · 2 aether dust · 120 gold' },
          ].map((recipe) => (
            <div key={recipe.id} className="recipe">
              <span>
                <strong>{recipe.name}</strong>
                <small>{recipe.cost}</small>
              </span>
              <button
                className="btn small"
                disabled={game.busy}
                onClick={() => game.act('/api/craft', { recipeId: recipe.id })}
              >
                Craft
              </button>
            </div>
          ))}
        </div>
        <p className="fineprint">
          Gathering ranks up as you collect; materials come from locations, enemies and the market.
        </p>
      </Panel>
    </div>
  );
}
