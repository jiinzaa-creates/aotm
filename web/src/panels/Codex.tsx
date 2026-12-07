import { useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, Panel, Sigil } from '../ui.tsx';
import { ELEMENT_COLORS, RARITY_COLORS, TREE_COLORS } from '../glyphs.tsx';
import { http } from '../api.ts';
import type { Codex } from '../types.ts';

const TABS = [
  { id: 'worlds', label: 'Worlds' },
  { id: 'bestiary', label: 'Bestiary' },
  { id: 'abilities', label: 'Arts' },
  { id: 'items', label: 'Items' },
  { id: 'recipes', label: 'Recipes' },
  { id: 'quests', label: 'Quests' },
] as const;

export default function CodexPanel({ boot }: PanelProps) {
  const [codex, setCodex] = useState<Codex | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('worlds');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    http<Codex>('/api/codex')
      .then(setCodex)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Codex unavailable.'));
  }, []);

  const needle = search.trim().toLowerCase();
  const match = (text: string) => !needle || text.toLowerCase().includes(needle);

  const worlds = useMemo(
    () => (codex?.worlds ?? []).filter((w) => match(w.name) || match(w.tagline) || match(w.lore)),
    [codex, needle],
  );
  const bestiary = useMemo(
    () => (codex?.bestiary ?? []).filter((e) => match(e.name) || match(e.archetype) || match(e.lore)),
    [codex, needle],
  );
  const abilities = useMemo(
    () => (codex?.abilities ?? []).filter((a) => match(a.name) || match(a.tree) || match(a.description)),
    [codex, needle],
  );
  const items = useMemo(
    () => (codex?.items ?? []).filter((i) => match(i.name) || match(i.kind) || match(i.desc)),
    [codex, needle],
  );
  const recipes = useMemo(() => (codex?.recipes ?? []).filter((r) => match(r.name)), [codex, needle]);
  const quests = useMemo(() => (codex?.quests ?? []).filter((q) => match(q.name) || match(q.text)), [codex, needle]);

  return (
    <div className="codex-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">content index · v{boot.contentVersion}</p>
          <h1 className="display">Codex</h1>
          <p className="lede">
            Everything the world is made of, including things you have not met yet. Numbers here are the same data the
            server enforces — the codex is not a marketing page.
          </p>
        </div>
        <input
          className="codex-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="search the codex"
        />
      </header>

      {error && <p className="error-banner">{error}</p>}

      <div className="segmented">
        {TABS.map((option) => (
          <button key={option.id} className={tab === option.id ? 'active' : ''} onClick={() => setTab(option.id)}>
            {option.label}
          </button>
        ))}
      </div>

      {!codex && !error && <Empty>Opening the archive…</Empty>}

      {codex && tab === 'worlds' && (
        <div className="codex-worlds">
          {worlds.map((world) => (
            <Panel key={world.id} title={world.name} kicker={`tier ${world.tier} · power ${world.minPower}`}>
              <p className="lede">{world.tagline}</p>
              <p className="fineprint">{world.lore}</p>
              <div className="chips">
                {world.hazards.map((hazard) => (
                  <Chip key={hazard} color="#ff8a5c">
                    {hazard}
                  </Chip>
                ))}
              </div>
              <ul className="place-list">
                {world.locations.map((place) => (
                  <li key={place.id}>
                    <span className="mono">{place.danger}</span>
                    <strong>{place.name}</strong>
                    <span className="fineprint">{place.kind}</span>
                    <p>{place.description}</p>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
      )}

      {codex && tab === 'bestiary' && (
        <div className="codex-grid">
          {bestiary.map((enemy) => (
            <article key={enemy.id} className="codex-card">
              <Sigil icon={enemy.icon} size={40} color={enemy.isBoss ? 'var(--danger)' : 'var(--accent)'} />
              <div>
                <h3>
                  {enemy.name} {enemy.isBoss && <Chip color="var(--danger)">boss</Chip>}
                </h3>
                <p className="fineprint">
                  level {enemy.level} · {enemy.archetype}
                </p>
                <p>{enemy.lore}</p>
                <div className="chips">
                  {enemy.weak.map((e) => (
                    <Chip key={`w-${e}`} color={ELEMENT_COLORS[e]}>
                      weak {e}
                    </Chip>
                  ))}
                  {enemy.resist.map((e) => (
                    <Chip key={`r-${e}`} color="#6b7280">
                      resists {e}
                    </Chip>
                  ))}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {codex && tab === 'abilities' && (
        <div className="codex-grid">
          {abilities.map((ability) => (
            <article key={ability.id} className="codex-card" style={{ borderColor: `${TREE_COLORS[ability.tree]}44` }}>
              <Sigil icon={ability.icon} size={40} color={TREE_COLORS[ability.tree]} />
              <div>
                <h3>{ability.name}</h3>
                <p className="fineprint">
                  {ability.tree} · {ability.category} ·{' '}
                  <span style={{ color: RARITY_COLORS[ability.rarity] }}>{ability.rarity}</span> · level{' '}
                  {ability.minLevel}
                  {ability.questOnly ? ' · quest only' : ''}
                </p>
                <p>{ability.description}</p>
              </div>
            </article>
          ))}
        </div>
      )}

      {codex && tab === 'items' && (
        <div className="codex-items">
          {items.map((item) => (
            <div key={item.id} className="codex-item">
              <Sigil icon={item.icon} size={28} color="var(--accent)" />
              <span className="item-name">{item.name}</span>
              <span className="fineprint">
                t{item.tier} · {item.kind} · {item.slot} · lvl {item.minLevel}
              </span>
            </div>
          ))}
        </div>
      )}

      {codex && tab === 'recipes' && (
        <div className="codex-grid">
          {recipes.map((recipe) => (
            <article key={recipe.id} className="codex-card">
              <div>
                <h3>{recipe.name}</h3>
                <p className="fineprint">
                  level {recipe.minLevel} · {recipe.gold} gold
                </p>
                <p>{recipe.description}</p>
                <div className="chips">
                  {recipe.materials.map((material) => (
                    <Chip key={material.id}>
                      {material.id} ×{material.qty}
                    </Chip>
                  ))}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {codex && tab === 'quests' && (
        <div className="codex-grid">
          {quests.map((quest) => (
            <article key={quest.id} className="codex-card">
              <div>
                <h3>{quest.name}</h3>
                <p className="fineprint">
                  level {quest.minLevel} · {quest.giverName} · {quest.world}
                </p>
                <p>{quest.text}</p>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
