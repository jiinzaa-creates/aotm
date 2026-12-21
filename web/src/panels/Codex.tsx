import { useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Chip,
  Empty,
  Group,
  Panel,
  RarityChip,
  SearchInput,
  Segmented,
  Sigil,
  SortSelect,
  Toolbar,
  makeMatcher,
  rarityColor,
  rarityRank,
  useCollapse,
  useUiPref,
} from '../ui.tsx';
import { ELEMENT_COLORS, TREE_COLORS } from '../glyphs.tsx';
import { http } from '../api.ts';
import type { Codex, CompanionRosterView, MentorshipView } from '../types.ts';
import { CompanionSigil } from '../components/CompanionChip.tsx';

type TabId =
  | 'worlds'
  | 'bestiary'
  | 'abilities'
  | 'items'
  | 'recipes'
  | 'quests'
  | 'factions'
  | 'companions'
  | 'mentorship';

const TABS: { id: TabId; label: string }[] = [
  { id: 'worlds', label: 'Worlds' },
  { id: 'bestiary', label: 'Bestiary' },
  { id: 'abilities', label: 'Abilities' },
  { id: 'items', label: 'Items' },
  { id: 'recipes', label: 'Recipes' },
  { id: 'quests', label: 'Quests' },
  { id: 'factions', label: 'Factions' },
  { id: 'companions', label: 'Companions' },
  { id: 'mentorship', label: 'Mentorship' },
];

const SORTS: Record<TabId, { id: string; label: string }[]> = {
  worlds: [
    { id: 'tier', label: 'Tier' },
    { id: 'power', label: 'Power gate' },
    { id: 'name', label: 'Name' },
  ],
  bestiary: [
    { id: 'level', label: 'Level' },
    { id: 'name', label: 'Name' },
    { id: 'boss', label: 'Bosses first' },
  ],
  abilities: [
    { id: 'tree', label: 'Tree' },
    { id: 'rarity', label: 'Rarity' },
    { id: 'power', label: 'Power' },
    { id: 'level', label: 'Level' },
    { id: 'name', label: 'Name' },
  ],
  items: [
    { id: 'tier', label: 'Tier' },
    { id: 'name', label: 'Name' },
    { id: 'kind', label: 'Kind' },
  ],
  recipes: [
    { id: 'level', label: 'Level' },
    { id: 'gold', label: 'Gold' },
    { id: 'name', label: 'Name' },
  ],
  quests: [
    { id: 'level', label: 'Level' },
    { id: 'world', label: 'World' },
    { id: 'name', label: 'Name' },
  ],
  factions: [
    { id: 'alignment', label: 'Alignment' },
    { id: 'name', label: 'Name' },
    { id: 'ranks', label: 'Rank count' },
  ],
  companions: [
    { id: 'bond', label: 'Bond' },
    { id: 'name', label: 'Name' },
    { id: 'world', label: 'World' },
  ],
  mentorship: [{ id: 'points', label: 'Honour' }],
};

export default function CodexPanel({ boot, game }: PanelProps) {
  const [codex, setCodex] = useState<Codex | null>(null);
  const [roster, setRoster] = useState<CompanionRosterView | null>(null);
  const [mentorship, setMentorship] = useState<MentorshipView | null>(null);
  const [tab, setTab] = useUiPref<TabId>('codex.tab', 'worlds');
  const [search, setSearch] = useUiPref<string>('codex.search', '');
  const [markFilter, setMarkFilter] = useUiPref<string>('codex.bestiary.mark', 'all');
  const [sorts, setSorts] = useUiPref<Record<string, string>>('codex.sort', {});
  const [error, setError] = useState('');
  const { isOpen, toggle } = useCollapse('codex', { reference: false });
  const state = game.state;

  useEffect(() => {
    http<Codex>('/api/codex')
      .then(setCodex)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Codex unavailable.'));
    http<CompanionRosterView>('/api/companions')
      .then(setRoster)
      .catch(() => setRoster(null));
    http<MentorshipView>('/api/mentorship')
      .then(setMentorship)
      .catch(() => setMentorship(null));
  }, []);

  const sort = sorts[tab] ?? SORTS[tab][0]!.id;
  const match = useMemo(() => makeMatcher(search), [search]);

  const learned = useMemo(() => new Set((state?.abilities.known ?? []).map((a) => a.id)), [state]);
  const carried = useMemo(() => new Set((state?.inventory.items ?? []).map((item) => item.templateId)), [state]);

  const itemName = useMemo(() => {
    const names = new Map<string, string>();
    for (const item of codex?.items ?? []) names.set(item.id, item.name);
    return (id: string) => names.get(id) ?? id;
  }, [codex]);

  const worlds = useMemo(() => {
    const rows = (codex?.worlds ?? []).filter((w) =>
      match(w.name, w.tagline, w.lore, ...w.hazards, ...w.locations.map((l) => l.name)),
    );
    return rows.sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name)
        : sort === 'power'
          ? a.minPower - b.minPower
          : a.tier - b.tier || a.name.localeCompare(b.name),
    );
  }, [codex, match, sort]);

  const bestiary = useMemo(() => {
    const rows = (codex?.bestiary ?? []).filter((e) => {
      if (!match(e.name, e.archetype, e.lore)) return false;
      if (!codex?.summary) return true;
      const faced = e.faced ?? 0;
      const felled = e.felled ?? 0;
      if (markFilter === 'felled') return felled > 0;
      if (markFilter === 'faced') return faced > 0 && felled === 0;
      if (markFilter === 'unmet') return faced === 0;
      return true;
    });
    return rows.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'boss') return Number(b.isBoss) - Number(a.isBoss) || a.level - b.level;
      return a.level - b.level || a.name.localeCompare(b.name);
    });
  }, [codex, match, sort, markFilter]);

  const abilities = useMemo(() => {
    const rows = (codex?.abilities ?? []).filter((a) => match(a.name, a.tree, a.category, a.description));
    return rows.sort((a, b) => {
      if (sort === 'tree') return a.tree.localeCompare(b.tree) || a.name.localeCompare(b.name);
      if (sort === 'rarity') return rarityRank(b.rarity) - rarityRank(a.rarity) || a.name.localeCompare(b.name);
      if (sort === 'power') return b.power - a.power;
      if (sort === 'level') return a.minLevel - b.minLevel;
      return a.name.localeCompare(b.name);
    });
  }, [codex, match, sort]);

  const items = useMemo(() => {
    const rows = (codex?.items ?? []).filter((i) => match(i.name, i.kind, i.slot, i.desc));
    return rows.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'kind') return a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name);
      return a.tier - b.tier || a.name.localeCompare(b.name);
    });
  }, [codex, match, sort]);

  const recipes = useMemo(() => {
    const rows = (codex?.recipes ?? []).filter((r) =>
      match(r.name, r.description, itemName(r.output), ...r.materials.map((m) => itemName(m.id))),
    );
    return rows.sort((a, b) => {
      if (sort === 'gold') return a.gold - b.gold;
      if (sort === 'name') return a.name.localeCompare(b.name);
      return a.minLevel - b.minLevel || a.name.localeCompare(b.name);
    });
  }, [codex, match, sort, itemName]);

  const worldName = useMemo(() => {
    const names = new Map<string, string>();
    for (const world of codex?.worlds ?? []) names.set(world.id, world.name);
    return (id: string) => names.get(id) ?? id;
  }, [codex]);

  const quests = useMemo(() => {
    const rows = (codex?.quests ?? []).filter((q) => match(q.name, q.text, q.world, worldName(q.world), q.giverName));
    return rows.sort((a, b) => {
      if (sort === 'world') return worldName(a.world).localeCompare(worldName(b.world)) || a.name.localeCompare(b.name);
      if (sort === 'name') return a.name.localeCompare(b.name);
      return a.minLevel - b.minLevel || a.name.localeCompare(b.name);
    });
  }, [codex, match, sort, worldName]);

  const factions = useMemo(() => {
    const rows = (codex?.factions ?? []).filter((f) =>
      match(f.name, f.alignment, f.description, ...f.ranks.map((r) => `${r.name} ${r.perk}`)),
    );
    return rows.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'ranks') return b.ranks.length - a.ranks.length;
      return a.alignment.localeCompare(b.alignment) || a.name.localeCompare(b.name);
    });
  }, [codex, match, sort]);

  const companions = useMemo(() => {
    const rows = (roster?.companions ?? []).filter((entry) =>
      match(entry.name, entry.species, entry.worldName, entry.condition, ...entry.lore),
    );
    return rows.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'world') return a.worldName.localeCompare(b.worldName) || a.name.localeCompare(b.name);
      return b.bondPoints - a.bondPoints || a.name.localeCompare(b.name);
    });
  }, [roster, match, sort]);

  const counts: Record<TabId, number> = {
    worlds: codex?.worlds.length ?? 0,
    bestiary: codex?.bestiary.length ?? 0,
    abilities: codex?.abilities.length ?? 0,
    items: codex?.items.length ?? 0,
    recipes: codex?.recipes.length ?? 0,
    quests: codex?.quests.length ?? 0,
    factions: codex?.factions.length ?? 0,
    companions: roster?.companions.length ?? 0,
    mentorship: mentorship?.catalog.milestones.length ?? 0,
  };

  const clearSearch = () => setSearch('');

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
      </header>

      {error && <p className="error-banner">{error}</p>}

      <Segmented
        label="Codex sections"
        small={false}
        value={tab}
        onChange={setTab}
        options={TABS.map((entry) => ({ ...entry, count: counts[entry.id] }))}
      />

      <Toolbar
        right={
          <SortSelect
            value={sort}
            onChange={(next) => setSorts((prev) => ({ ...prev, [tab]: next }))}
            options={SORTS[tab]}
          />
        }
      >
        <SearchInput value={search} onChange={setSearch} placeholder={`search ${tab}`} />
        {search && <span className="fineprint">{search.trim() ? 'filtered' : ''}</span>}
      </Toolbar>

      {!codex && !error && <Empty>Opening the archive…</Empty>}

      {codex && tab === 'worlds' && (
        <>
          {worlds.length === 0 ? (
            <Empty
              action={
                <button className="btn small" onClick={clearSearch}>
                  Clear search
                </button>
              }
            >
              No world matches “{search}”.
            </Empty>
          ) : (
            <div className="codex-worlds">
              {worlds.map((world) => (
                <Panel
                  key={world.id}
                  title={world.name}
                  kicker={`tier ${world.tier} · needs power ${world.minPower} · ${world.locations.length} locations`}
                >
                  <p className="lede">{world.tagline}</p>
                  <p className="fineprint">{world.lore}</p>
                  {world.hazards.length > 0 && (
                    <div className="chips mt">
                      {world.hazards.map((hazard) => (
                        <Chip key={hazard} color="#ff8a5c">
                          {hazard}
                        </Chip>
                      ))}
                    </div>
                  )}
                  <ul className="place-list">
                    {world.locations.map((place) => (
                      <li key={place.id}>
                        <span className="mono">danger {place.danger}</span>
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

          <Group
            label="Rarities and experience curve"
            open={isOpen('reference')}
            onToggle={() => toggle('reference')}
            count={(codex.rarities.length ?? 0) + (codex.xpCurve.length ?? 0)}
          >
            <div className="rules-grid">
              <div>
                <h4>Rarities</h4>
                <p className="fineprint">Higher rarity means more affixes and a larger value multiplier.</p>
                <div className="chips mt">
                  {codex.rarities.map((rarity) => (
                    <Chip key={rarity.id} color={rarityColor(rarity.id)}>
                      {rarity.name} · {rarity.affixes} affixes
                    </Chip>
                  ))}
                </div>
              </div>
              <div>
                <h4>Experience</h4>
                <p className="fineprint">Total experience needed at each level, from the same curve the server uses.</p>
                <div className="chips mt">
                  {codex.xpCurve.map((step) => (
                    <Chip key={step.level}>
                      L{step.level} · {step.xp.toLocaleString()}
                    </Chip>
                  ))}
                </div>
              </div>
            </div>
          </Group>
        </>
      )}

      {codex && tab === 'bestiary' && (
        <div className="codex-grid">
          {codex.summary && (
            <div className="codex-card" style={{ gridColumn: '1 / -1' }}>
              <div>
                <p className="kicker">your record</p>
                <p className="lede">
                  You have felled {codex.summary.distinctFelled} of {codex.summary.total} creatures, and{' '}
                  {codex.summary.bossesFelled} of {codex.summary.bossesTotal} bosses.
                </p>
                <p className="fineprint">
                  Your record begins when the ledger opens. Nothing you faced before this day is written here.
                </p>
                <div className="chips mt">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'felled', label: 'Felled' },
                    { id: 'faced', label: 'Faced, not felled' },
                    { id: 'unmet', label: 'Never met' },
                  ].map((entry) => (
                    <button
                      key={entry.id}
                      className={markFilter === entry.id ? 'btn small' : 'btn small ghost'}
                      onClick={() => setMarkFilter(entry.id)}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
          {bestiary.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={clearSearch}>
                  Clear search
                </button>
              }
            >
              No creature matches “{search}”.
            </Empty>
          )}
          {bestiary.map((enemy) => {
            const faced = enemy.faced ?? 0;
            const felled = enemy.felled ?? 0;
            const firstFelled = enemy.firstFelledAt ?? null;
            return (
            <article key={enemy.id} className="codex-card">
              <Sigil icon={enemy.icon} size={40} color={enemy.isBoss ? 'var(--danger)' : 'var(--accent)'} />
              <div>
                <h3>
                  {enemy.name} {enemy.isBoss && <Chip color="var(--danger)">boss</Chip>}
                </h3>
                <p className="fineprint">
                  level {enemy.level} · {enemy.archetype}
                </p>
                {codex.summary && (faced > 0 || felled > 0) && (
                  <div className="chips mt">
                    {faced > 0 && <Chip color="var(--accent)">Faced ×{faced}</Chip>}
                    {felled > 0 && (
                      <Chip color="var(--good)">
                        Felled ×{felled}
                        {firstFelled ? ` · ${new Date(firstFelled).toLocaleDateString()}` : ''}
                      </Chip>
                    )}
                  </div>
                )}
                <p>{enemy.lore}</p>
                <div className="chips">
                  {enemy.weak.map((element) => (
                    <Chip key={`w-${element}`} color={ELEMENT_COLORS[element]}>
                      weak {element}
                    </Chip>
                  ))}
                  {enemy.resist.map((element) => (
                    <Chip key={`r-${element}`} color="var(--muted)">
                      resists {element}
                    </Chip>
                  ))}
                </div>
              </div>
            </article>
            );
          })}
        </div>
      )}

      {codex && tab === 'abilities' && (
        <div className="codex-grid">
          {abilities.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={clearSearch}>
                  Clear search
                </button>
              }
            >
              No art matches “{search}”.
            </Empty>
          )}
          {abilities.map((ability) => {
            const cost = ability.cost.energy ? `${ability.cost.energy} energy` : `${ability.cost.stamina ?? 0} stamina`;
            return (
              <article
                key={ability.id}
                className="codex-card"
                style={{ borderColor: `${TREE_COLORS[ability.tree]}44` }}
              >
                <Sigil icon={ability.icon} size={40} color={TREE_COLORS[ability.tree]} />
                <div>
                  <h3>
                    {ability.name}
                    {learned.has(ability.id) && <Chip color="var(--good)">known</Chip>}
                  </h3>
                  <p className="fineprint">
                    {ability.tree} · {ability.category} · element {ability.element}
                  </p>
                  <div className="chips">
                    <RarityChip rarity={ability.rarity} />
                    <Chip>level {ability.minLevel}</Chip>
                    <Chip>{cost}</Chip>
                    <Chip>{ability.cooldown ? `${ability.cooldown} cooldown` : 'no cooldown'}</Chip>
                    {ability.power > 0 && <Chip color="var(--accent)">power {ability.power}</Chip>}
                    {ability.questOnly && <Chip color="var(--gold)">quest only</Chip>}
                  </div>
                  <p className="mt">{ability.description}</p>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {codex && tab === 'items' && (
        <div className="codex-items">
          <p className="fineprint codex-loadout-note">
            Loadouts in the Inventory remember which owned item sat in each slot. They are free, there are four,
            and they never copy an item or change how it looks. Missing gear is shown by name only and is never
            equipped in its place.
          </p>
          {items.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={clearSearch}>
                  Clear search
                </button>
              }
            >
              No item matches “{search}”.
            </Empty>
          )}
          {items.map((item) => (
            <div key={item.id} className="codex-item">
              <Sigil icon={item.icon} size={28} color="var(--accent)" />
              <span className="item-name">{item.name}</span>
              <span className="fineprint">
                tier {item.tier} · {item.kind} · {item.slot} · level {item.minLevel}
              </span>
              {carried.has(item.id) && <Chip color="var(--good)">carried</Chip>}
              <span className="fineprint codex-item-desc">{item.desc}</span>
            </div>
          ))}
        </div>
      )}

      {codex && tab === 'recipes' && (
        <div className="codex-grid">
          {recipes.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={clearSearch}>
                  Clear search
                </button>
              }
            >
              No recipe matches “{search}”.
            </Empty>
          )}
          {recipes.map((recipe) => (
            <article key={recipe.id} className="codex-card">
              <div>
                <h3>{recipe.name}</h3>
                <p className="fineprint">
                  level {recipe.minLevel} · {recipe.gold} gold · makes {itemName(recipe.output)} ×{recipe.qty}
                </p>
                <p>{recipe.description}</p>
                <div className="chips">
                  <Chip color="var(--muted)">
                    {recipe.profession} · tier {recipe.tier}
                  </Chip>
                  {recipe.materials.map((material) => (
                    <Chip key={material.id} title={material.id}>
                      {itemName(material.id)} ×{material.qty}
                    </Chip>
                  ))}
                </div>
                {recipe.locked && <p className="fineprint">Locked for you — {recipe.unlock}</p>}
              </div>
            </article>
          ))}
        </div>
      )}

      {codex && tab === 'quests' && (
        <div className="codex-grid">
          {quests.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={clearSearch}>
                  Clear search
                </button>
              }
            >
              No quest matches “{search}”.
            </Empty>
          )}
          {quests.map((quest) => (
            <article key={quest.id} className="codex-card">
              <div>
                <h3>{quest.name}</h3>
                <p className="fineprint">
                  level {quest.minLevel} · {quest.giverName} · {worldName(quest.world)}
                </p>
                <p>{quest.text}</p>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'companions' && (
        <div className="codex-grid">
          {!roster && <Empty>Reading the roster…</Empty>}
          {roster && companions.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={clearSearch}>
                  Clear search
                </button>
              }
            >
              No companion matches “{search}”.
            </Empty>
          )}
          {companions.map((entry) => (
            <article key={entry.id} className="codex-card companion-codex-card">
              <CompanionSigil palette={entry.palette} art={entry.art} name={entry.name} size={44} />
              <div>
                <h3>
                  {entry.name} <Chip color="var(--accent)">{entry.species}</Chip>
                  {entry.claimed && <Chip color="var(--good)">{entry.tierName}</Chip>}
                </h3>
                <p className="fineprint">
                  {entry.worldName} · {entry.condition}
                </p>
                <div className="chips">
                  <Chip color="var(--accent)">
                    +{entry.bonus.currentPct}% {entry.bonus.label.toLowerCase()}
                  </Chip>
                  <Chip>
                    {entry.bonus.nextTier
                      ? `next +${entry.bonus.nextPct}% at tier ${entry.bonus.nextTier}`
                      : `cap +${entry.bonus.nextPct}%`}
                  </Chip>
                </div>
                <p className="fineprint">{entry.bonus.description}</p>
                {entry.lore.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
                <div className="companion-codex-lines">
                  {entry.codex.map((line) => (
                    <p key={line.tier} className={line.unlocked ? '' : 'fineprint'}>
                      <span className="mono">tier {line.tier}</span> {line.unlocked ? line.text : 'Not yet known.'}
                    </p>
                  ))}
                </div>
                <div className="chips">
                  {entry.favouriteFoods.map((food) => (
                    <Chip
                      key={food.id}
                      title={food.vendorSold ? 'A trader sells this, so it pays +1' : 'Found, not sold'}
                    >
                      {food.name} · +{food.value}
                    </Chip>
                  ))}
                  <Chip color="var(--muted)">{entry.pose.label} at tier 3</Chip>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {codex && tab === 'factions' && (
        <div className="codex-grid">
          {factions.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={clearSearch}>
                  Clear search
                </button>
              }
            >
              No faction matches “{search}”.
            </Empty>
          )}
          {factions.map((faction) => (
            <article key={faction.id} className="codex-card">
              <div>
                <h3>
                  {faction.name} <Chip>{faction.alignment}</Chip>
                </h3>
                <p>{faction.description}</p>
                <div className="chips">
                  {faction.ranks.map((rank) => (
                    <Chip key={rank.name} title={rank.perk}>
                      {rank.name} · {rank.rep} rep
                    </Chip>
                  ))}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'mentorship' && (
        <div className="codex-grid">
          {!mentorship && <Empty>Reading the road…</Empty>}
          {mentorship && (
            <Panel
              title="A hand on the road"
              kicker={`mentor level ${mentorship.catalog.caps.mentorMinLevel}+ or a Second Journey · mentee level ${mentorship.catalog.caps.menteeMaxLevel} or below`}
            >
              <p className="lede">
                One established character walks with one new character. The mentee earns a small purse and an ordinary
                potion at each milestone. The mentor earns honour and titles only: no gold, no item, no stat, no
                experience and no better drop.
              </p>
              <p className="fineprint">
                A mentor holds at most {mentorship.catalog.caps.maxMentees} active mentees and takes at most{' '}
                {mentorship.catalog.caps.maxNewPerDay} new pair per UTC day. A request waits{' '}
                {mentorship.catalog.caps.requestTtlDays} days. Either side may end a pair at any time; claimed
                milestones are kept and unclaimed ones are forfeited. A mentor who ends a pair waits until the next UTC
                day to take another.
              </p>
              <div className="chips mt">
                <Chip color="var(--gold)">{mentorship.catalog.caps.goldTotal} gold total to a mentee</Chip>
                <Chip color="var(--accent)">{mentorship.catalog.caps.pointsTotal} honour total to a mentor</Chip>
                <Chip>graduation at level {mentorship.catalog.caps.graduationLevel}</Chip>
              </div>
              <div className="codex-grid mt">
                {mentorship.catalog.milestones
                  .filter((milestone) => match(milestone.label, milestone.description, milestone.itemName))
                  .map((milestone) => (
                    <article key={milestone.id} className="codex-card">
                      <div>
                        <h3>{milestone.label}</h3>
                        <p>{milestone.description}</p>
                        <div className="chips">
                          <Chip color="var(--gold)">{milestone.gold} gold</Chip>
                          <Chip color="var(--accent)">{milestone.itemName}</Chip>
                          <Chip>{milestone.points} honour</Chip>
                        </div>
                      </div>
                    </article>
                  ))}
              </div>
              <p className="kicker mt">mentor titles</p>
              <div className="chips">
                {mentorship.catalog.mentorMilestoneTitles.map((entry) => (
                  <Chip key={entry.title} color="var(--gold)">
                    {entry.title} · {entry.at} milestones
                  </Chip>
                ))}
                {mentorship.catalog.lifetimeTitles.map((entry) => (
                  <Chip key={entry.title}>
                    {entry.title} · {entry.points} lifetime honour
                  </Chip>
                ))}
              </div>
              <p className="fineprint mt">
                No clean free cosmetic exists to grant, so the mentor's cosmetic-side reward is a title at each lifetime
                threshold. Honour never buys a stat, gold, experience, a drop or a price.
              </p>
            </Panel>
          )}
        </div>
      )}

      {codex && (
        <p className="fineprint mt">
          {TABS.find((entry) => entry.id === tab)?.label}: {search ? 'filtered view' : 'full index'} · {counts[tab]}{' '}
          entries.
        </p>
      )}
    </div>
  );
}
