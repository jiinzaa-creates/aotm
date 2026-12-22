import { Fragment, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Chip,
  Empty,
  FilterChips,
  Group,
  Panel,
  ProgressRow,
  SearchInput,
  SortSelect,
  Toolbar,
  makeMatcher,
  useCollapse,
  useCounts,
  useUiPref,
} from '../ui.tsx';
import { http } from '../api.ts';
import type { Codex, QuestOffer, QuestView } from '../types.ts';
import './Quests.css';

const ACTIVE_FILTERS = [
  { id: 'all', label: 'All active' },
  { id: 'ready', label: 'Ready to claim' },
  { id: 'repeatable', label: 'Repeatable' },
] as const;
type ActiveFilter = (typeof ACTIVE_FILTERS)[number]['id'];

const OFFER_FILTERS = [
  { id: 'all', label: 'All offers' },
  { id: 'acceptable', label: 'Acceptable' },
  { id: 'locked', label: 'Locked' },
  { id: 'repeatable', label: 'Repeatable' },
] as const;
type OfferFilter = (typeof OFFER_FILTERS)[number]['id'];

const ACTIVE_SORTS = [
  { id: 'progress', label: 'Progress' },
  { id: 'world', label: 'World' },
  { id: 'name', label: 'Name' },
] as const;
type ActiveSort = (typeof ACTIVE_SORTS)[number]['id'];

const OFFER_SORTS = [
  { id: 'level', label: 'Level' },
  { id: 'reward', label: 'Reward' },
  { id: 'name', label: 'Name' },
] as const;
type OfferSort = (typeof OFFER_SORTS)[number]['id'];

function progressOf(quest: QuestView): number {
  const done = quest.objectives.reduce((sum, objective) => sum + objective.done, 0);
  const total = quest.objectives.reduce((sum, objective) => sum + objective.count, 0);
  return total > 0 ? done / total : 0;
}

function worldLabel(id: string, boot: PanelProps['boot']): string {
  if (!id) return 'Anywhere';
  const found = boot.worlds.find((world) => world.id === id);
  if (found) return found.name;
  return id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');
}

/** Reward chips share one component, so active and offer cards word rewards the same way. */
function RewardChips({
  rewards,
  resolve,
}: {
  rewards: QuestView['rewards'];
  resolve: (kind: 'item' | 'ability', id: string) => string;
}) {
  return (
    <div className="reward-chips">
      <Chip color="var(--gold)">{rewards.xp.toLocaleString()} XP</Chip>
      <Chip color="var(--gold)">{rewards.gold.toLocaleString()} gold</Chip>
      {rewards.item && <Chip color="var(--accent)">item: {resolve('item', rewards.item)}</Chip>}
      {rewards.ability && <Chip color="var(--energy)">technique: {resolve('ability', rewards.ability)}</Chip>}
      {rewards.title && <Chip color="var(--gold)">title: {rewards.title}</Chip>}
      {rewards.reputation ? <Chip color="var(--accent)">+{rewards.reputation.toLocaleString()} reputation</Chip> : null}
    </div>
  );
}

export default function QuestsPanel({ game, boot }: PanelProps) {
  const state = game.state!;
  const { active, completed, available, counts } = state.quests;

  const [search, setSearch] = useUiPref('quests.search', '');
  const [world, setWorld] = useUiPref('quests.world', 'all');
  const [activeFilter, setActiveFilter] = useUiPref<ActiveFilter>('quests.activeFilter', 'all');
  const [offerFilter, setOfferFilter] = useUiPref<OfferFilter>('quests.offerFilter', 'all');
  const [activeSort, setActiveSort] = useUiPref<ActiveSort>('quests.activeSort', 'progress');
  const [offerSort, setOfferSort] = useUiPref<OfferSort>('quests.offerSort', 'level');
  const [pinned, setPinned] = useUiPref<string | null>('quests.pinned', null);
  const worldGroups = useCollapse('quests.worlds', {});

  const [codex, setCodex] = useState<Codex | null>(null);
  useEffect(() => {
    let alive = true;
    http<Codex>('/api/codex')
      .then((data) => {
        if (alive) setCodex(data);
      })
      .catch(() => {
        /* names fall back to raw ids */
      });
    return () => {
      alive = false;
    };
  }, []);

  const nameMaps = useMemo(() => {
    const items = new Map<string, string>();
    const abilities = new Map<string, string>();
    for (const item of codex?.items ?? []) {
      items.set(item.id.toLowerCase(), item.name);
      items.set(item.name.toLowerCase(), item.name);
    }
    for (const ability of codex?.abilities ?? []) {
      abilities.set(ability.id.toLowerCase(), ability.name);
      abilities.set(ability.name.toLowerCase(), ability.name);
    }
    return { items, abilities };
  }, [codex]);

  const resolve = (kind: 'item' | 'ability', id: string) => {
    const map = kind === 'item' ? nameMaps.items : nameMaps.abilities;
    return map.get(id.toLowerCase()) ?? id;
  };

  const worldCounts = useCounts(active, (quest) => [quest.world || 'anywhere']);
  const worldOptions = [
    { id: 'all', label: 'All worlds', count: active.length },
    ...Object.keys(worldCounts).map((id) => ({ id, label: worldLabel(id, boot), count: worldCounts[id] })),
  ];

  const filteredActive = useMemo(() => {
    const match = makeMatcher(search);
    const rows = active.filter((quest) => {
      if (world !== 'all' && (quest.world || 'anywhere') !== world) return false;
      if (activeFilter === 'ready' && quest.status !== 'complete') return false;
      if (activeFilter === 'repeatable' && !quest.repeatable) return false;
      return (
        match(quest.name, quest.giverName, quest.text, ...quest.objectives.map((objective) => objective.text)) || false
      );
    });
    return rows.sort((a, b) => {
      const ready = Number(b.status === 'complete') - Number(a.status === 'complete');
      if (ready !== 0) return ready;
      if (activeSort === 'name') return a.name.localeCompare(b.name);
      if (activeSort === 'world') return worldLabel(a.world, boot).localeCompare(worldLabel(b.world, boot));
      return progressOf(b) - progressOf(a) || a.name.localeCompare(b.name);
    });
  }, [active, search, world, activeFilter, activeSort, boot]);

  const activeSections = useMemo(() => {
    const map = new Map<string, QuestView[]>();
    for (const quest of filteredActive) {
      const key = quest.world || 'anywhere';
      const list = map.get(key);
      if (list) list.push(quest);
      else map.set(key, [quest]);
    }
    return [...map.entries()].sort((a, b) => worldLabel(a[0], boot).localeCompare(worldLabel(b[0], boot)));
  }, [filteredActive, boot]);

  const offerCounts = {
    all: available.length,
    acceptable: available.filter((quest) => !quest.locked).length,
    locked: available.filter((quest) => Boolean(quest.locked)).length,
    repeatable: available.filter((quest) => quest.repeatable).length,
  };

  const filteredOffers = useMemo(() => {
    const match = makeMatcher(search);
    return available
      .filter((quest: QuestOffer) => {
        if (offerFilter === 'acceptable' && quest.locked) return false;
        if (offerFilter === 'locked' && !quest.locked) return false;
        if (offerFilter === 'repeatable' && !quest.repeatable) return false;
        return match(quest.name, quest.giverName, quest.text, quest.locked, ...quest.objectives.map((o) => o.text));
      })
      .sort((a, b) => {
        if (offerSort === 'name') return a.name.localeCompare(b.name);
        if (offerSort === 'reward') return b.rewards.xp - a.rewards.xp || a.name.localeCompare(b.name);
        return a.minLevel - b.minLevel || a.name.localeCompare(b.name);
      });
  }, [available, offerFilter, offerSort, search]);

  const filteredCompleted = useMemo(() => {
    const match = makeMatcher(search);
    return completed.filter((quest) =>
      match(
        quest.name,
        quest.giverName,
        quest.text,
        quest.completion,
        ...quest.objectives.map((objective) => objective.text),
      ),
    );
  }, [completed, search]);

  const clearAll = () => {
    setSearch('');
    setWorld('all');
    setActiveFilter('all');
    setOfferFilter('all');
  };

  return (
    <div className="quests-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">journal</p>
          <h1 className="display">Quests</h1>
          <p className="lede">
            {counts.active} active · {counts.complete} ready to turn in · {counts.claimed} completed. Givers are in
            towns; turn-ins can be claimed from anywhere once objectives are done.
          </p>
        </div>
      </header>

      <Toolbar>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="search quests, givers, objectives"
          label="Search quests"
        />
      </Toolbar>

      <div className="quest-columns">
        <Panel
          title="Active"
          kicker={`${filteredActive.length} shown of ${active.length}`}
          actions={<SortSelect value={activeSort} onChange={setActiveSort} options={ACTIVE_SORTS} label="Sort" />}
        >
          <div className="ui-toolbar">
            <FilterChips
              value={activeFilter}
              onChange={setActiveFilter}
              options={ACTIVE_FILTERS.map((option) => ({
                ...option,
                count:
                  option.id === 'all'
                    ? active.length
                    : option.id === 'ready'
                      ? active.filter((quest) => quest.status === 'complete').length
                      : active.filter((quest) => quest.repeatable).length,
              }))}
              label="Filter active quests"
            />
            <FilterChips value={world} onChange={setWorld} options={worldOptions} label="Filter by world" />
          </div>
          <p className="fineprint">Grouped by world. Ready-to-claim quests come first inside each world, then the chosen sort.</p>

          {filteredActive.length === 0 ? (
            <Empty
              action={
                <button className="btn small ghost" onClick={clearAll}>
                  Clear filters
                </button>
              }
            >
              {active.length === 0
                ? 'No accepted quests. Talk to a quest giver — the People panel marks who has work.'
                : 'No active quest matches these filters. Clear them to see every quest you carry.'}
            </Empty>
          ) : (
            activeSections.map(([key, quests]) => (
              <Group
                key={key}
                label={worldLabel(key, boot)}
                count={quests.length}
                open={worldGroups.isOpen(key)}
                onToggle={() => worldGroups.toggle(key)}
              >
                <div className="quest-list">
                  {quests.map((quest) => (
                    <article key={quest.id} className={`quest-card ${quest.status}`}>
                      <header>
                        <div>
                          <h3>{quest.name}</h3>
                          <p className="fineprint">
                            {quest.giverName} · {worldLabel(quest.world, boot)} ·{' '}
                            {quest.repeatable ? 'repeatable' : 'one-time'}
                          </p>
                        </div>
                        <Chip color={quest.status === 'complete' ? 'var(--good)' : 'var(--accent)'}>
                          {quest.status === 'complete' ? 'ready to claim' : `${Math.round(progressOf(quest) * 100)}%`}
                        </Chip>
                      </header>
                      <p className="quest-text">{quest.text}</p>
                      <div className="objective-list">
                        {quest.objectives.map((objective) => (
                          <Fragment key={objective.id}>
                            <ProgressRow
                              label={objective.text}
                              value={objective.done}
                              max={objective.count}
                              color={objective.done >= objective.count ? 'var(--good)' : 'var(--accent)'}
                            />
                            {objective.hint && objective.done < objective.count && (
                              <p className="fineprint objective-hint">{objective.hint}</p>
                            )}
                            {objective.type === 'deliver' && objective.done < objective.count && (
                              <button
                                className="btn tiny objective-deliver"
                                disabled={game.busy || !objective.canDeliver}
                                title={
                                  objective.hint ??
                                  `Hand over ${objective.count} × ${objective.itemName} to ${objective.npcName} in ${objective.locationName}`
                                }
                                onClick={() => {
                                  const message = `Hand over ${objective.count} × ${objective.itemName} to ${objective.npcName} in ${objective.locationName}? These items will be taken from your bag.`;
                                  if (!window.confirm(message)) return;
                                  void game.act('/api/quests/deliver', {
                                    questId: quest.id,
                                    objectiveId: objective.id,
                                  });
                                }}
                              >
                                Hand over {objective.count} × {objective.itemName}
                              </button>
                            )}
                          </Fragment>
                        ))}
                      </div>
                      <footer>
                        <RewardChips rewards={quest.rewards} resolve={resolve} />
                        <button
                          className={`btn tiny ghost ${pinned === quest.id ? 'active' : ''}`}
                          aria-pressed={pinned === quest.id}
                          title={
                            pinned === quest.id ? 'Remove from the tracker' : 'Keep this quest on the side tracker'
                          }
                          onClick={() => setPinned(pinned === quest.id ? null : quest.id)}
                        >
                          {pinned === quest.id ? 'Pinned' : 'Pin to tracker'}
                        </button>
                        <button
                          className="btn tiny ghost"
                          disabled={game.busy}
                          onClick={() => {
                            const summary = [
                              `${quest.rewards.xp} XP`,
                              `${quest.rewards.gold} gold`,
                              quest.rewards.item ? `item: ${resolve('item', quest.rewards.item)}` : null,
                              quest.rewards.ability ? `technique: ${resolve('ability', quest.rewards.ability)}` : null,
                              quest.rewards.title ? `title: ${quest.rewards.title}` : null,
                              quest.rewards.reputation ? `+${quest.rewards.reputation} reputation` : null,
                            ]
                              .filter(Boolean)
                              .join(', ');
                            const message =
                              quest.status === 'complete'
                                ? `Set this quest down? You will forfeit: ${summary}. Progress on this quest will be lost. You can take it again from ${quest.giverName}.`
                                : `Set this quest down? Progress on this quest will be lost. You can take it again from ${quest.giverName}.`;
                            if (!window.confirm(message)) return;
                            void game.act('/api/quests/abandon', { questId: quest.id }).then((result) => {
                              if (result && pinned === quest.id) setPinned(null);
                            });
                          }}
                        >
                          Set this quest down
                        </button>
                        {quest.status === 'complete' && (
                          <button
                            className="btn primary small"
                            disabled={game.busy}
                            onClick={() => game.act('/api/quests/claim', { questId: quest.id })}
                          >
                            Claim rewards
                          </button>
                        )}
                      </footer>
                      {quest.status === 'complete' && <p className="quest-completion">{quest.completion}</p>}
                    </article>
                  ))}
                </div>
              </Group>
            ))
          )}
        </Panel>

        <Panel
          title="Available here"
          kicker={state.location.name}
          actions={<SortSelect value={offerSort} onChange={setOfferSort} options={OFFER_SORTS} label="Sort" />}
        >
          <div className="ui-toolbar">
            <FilterChips
              value={offerFilter}
              onChange={setOfferFilter}
              options={OFFER_FILTERS.map((option) => ({ ...option, count: offerCounts[option.id] }))}
              label="Filter offers"
            />
          </div>

          {filteredOffers.length === 0 ? (
            <Empty
              action={
                <button className="btn small ghost" onClick={clearAll}>
                  Clear filters
                </button>
              }
            >
              {available.length === 0
                ? 'Nobody here has work for you right now. Travel to another town, or finish what you already carry.'
                : 'No offer matches these filters. Clear them to see every giver in this place.'}
            </Empty>
          ) : (
            <div className="quest-list">
              {filteredOffers.map((quest) => (
                <article key={quest.id} className={`quest-card offer ${quest.locked ? 'locked' : ''}`}>
                  <header>
                    <div>
                      <h3>{quest.name}</h3>
                      <p className="fineprint">
                        {quest.giverName} · requires level {quest.minLevel} {quest.repeatable ? '· repeatable' : ''}
                      </p>
                    </div>
                    {quest.locked ? (
                      <Chip color="var(--muted)">{quest.locked}</Chip>
                    ) : (
                      <Chip color="var(--good)">available</Chip>
                    )}
                  </header>
                  {!quest.locked && <p className="quest-text">{quest.text}</p>}
                  {!quest.locked && quest.objectives.length > 0 && (
                    <ul className="objective-preview">
                      {quest.objectives.map((objective) => (
                        <li key={objective.id}>
                          {objective.text} <span className="mono">×{objective.count}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <footer>
                    <RewardChips rewards={quest.rewards} resolve={resolve} />
                    <button
                      className="btn small"
                      disabled={game.busy || Boolean(quest.locked)}
                      onClick={() => game.act('/api/quests/accept', { questId: quest.id })}
                    >
                      Accept
                    </button>
                  </footer>
                  {quest.locked && <p className="quest-completion">{quest.locked}</p>}
                </article>
              ))}
            </div>
          )}
          {!codex && <p className="fineprint mt">Resolving reward names…</p>}
        </Panel>
      </div>

      <Panel title="Completed" kicker={`${completed.length} turned in${completed.length > 1 ? ' · newest first' : ''}`}>
        {filteredCompleted.length === 0 ? (
          <Empty
            action={
              search ? (
                <button className="btn small ghost" onClick={() => setSearch('')}>
                  Clear search
                </button>
              ) : undefined
            }
          >
            {completed.length === 0
              ? 'No completed quests yet. Turn in a quest and its text stays here to re-read.'
              : 'No completed quest matches this search.'}
          </Empty>
        ) : (
          <div className="quest-list">
            {filteredCompleted.map((quest) => (
              <article key={quest.id} className="quest-card claimed">
                <header>
                  <div>
                    <h3>{quest.name}</h3>
                    <p className="fineprint">
                      {quest.giverName} · {worldLabel(quest.world, boot)}
                    </p>
                  </div>
                  <Chip color="var(--good)">completed</Chip>
                </header>
                <p className="quest-text">{quest.text}</p>
                <p className="quest-completion">{quest.completion}</p>
                <footer>
                  <RewardChips rewards={quest.rewards} resolve={resolve} />
                </footer>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
