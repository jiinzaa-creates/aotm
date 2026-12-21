import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { http } from '../api.ts';
import { readErrorCopy } from '../errors.ts';
import { localText, relativeText } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';
import {
  Bar,
  Chip,
  Empty,
  FilterChips,
  Group,
  Panel,
  SearchInput,
  Toolbar,
  makeMatcher,
  useCollapse,
  useUiPref,
} from '../ui.tsx';

export default function FactionsPanel({ game }: PanelProps) {
  const state = game.state!;
  const sworn = state.character.faction;
  const war = state.factionWar;
  const vendor = war?.vendor;
  const now = useServerNow();
  // A war window opens and closes at fixed instants; the state reloads at each.
  useResetRefresh(
    [war?.nextWindowAt, ...(war?.worlds ?? []).map((world) => (world.open ? world.endsAt : world.nextOpensAt))],
    () => void game.refresh(),
  );
  const [search, setSearch] = useUiPref<string>('factions.search', '');
  const [alignment, setAlignment] = useUiPref<string>('factions.alignment', 'all');
  const { isOpen, toggle } = useCollapse('factions', {});
  const match = useMemo(() => makeMatcher(search), [search]);

  const alignments = useMemo(() => {
    const counts = new Map<string, number>();
    for (const faction of state.factions) counts.set(faction.alignment, (counts.get(faction.alignment) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [state.factions]);

  const factions = useMemo(() => {
    return state.factions
      .filter((faction) => alignment === 'all' || faction.alignment === alignment)
      .filter((faction) =>
        match(
          faction.name,
          faction.alignment,
          faction.description,
          faction.rankName,
          ...faction.ranks.map((rank) => `${rank.name} ${rank.perk}`),
        ),
      )
      .slice()
      .sort((a, b) => Number(b.joined) - Number(a.joined) || a.name.localeCompare(b.name));
  }, [state.factions, alignment, match]);

  const vendorItems = (vendor?.items ?? []).filter((item) => match(item.name, item.kind, item.desc, item.rankName));
  const worlds = useMemo(
    () => (war?.worlds ?? []).slice().sort((a, b) => Number(b.open) - Number(a.open) || a.name.localeCompare(b.name)),
    [war],
  );
  const [expandedStandings, setExpandedStandings] = useState<Set<string>>(new Set());
  const [extraHistory, setExtraHistory] = useState<any[]>([]);
  const [historyExhausted, setHistoryExhausted] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [baseHistory, setBaseHistory] = useState<any[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const page: any = await http('/api/faction/war/history');
        const rows = page?.history ?? page?.entries ?? page?.items ?? page?.rows ?? [];
        if (!cancelled && Array.isArray(rows)) setBaseHistory(rows);
      } catch {
        /* keep empty */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [war?.historyTotal]);
  const historyRows = useMemo(() => [...baseHistory, ...extraHistory], [baseHistory, extraHistory]);
  const historyTotal = war?.historyTotal ?? war?.totalHistory ?? war?.settlementsTotal ?? war?.totalSettlements ?? historyRows.length;

  const loadMoreHistory = useCallback(async () => {
    if (loadingHistory || historyExhausted) return;
    const last = historyRows[historyRows.length - 1];
    const cursor = last?.cursor ?? (last ? `${last.settledAt}:${last.worldId}-${last.cycle}` : null);
    if (!cursor) {
      setHistoryExhausted(true);
      return;
    }
    setLoadingHistory(true);
    setHistoryError('');
    try {
      const page: any = await http(`/api/faction/war/history?before=${encodeURIComponent(cursor)}`);
      const rows = page?.history ?? page?.entries ?? page?.items ?? page?.rows ?? [];
      if (!Array.isArray(rows) || rows.length === 0) {
        setHistoryExhausted(true);
      } else {
        setExtraHistory((prev) => [...prev, ...rows]);
      }
    } catch (err) {
      // A failed read is not the end of history: keep the button and say so.
      setHistoryError(readErrorCopy(err, 'Could not read older settlements. Try again.'));
    } finally {
      setLoadingHistory(false);
    }
  }, [historyRows, loadingHistory, historyExhausted]);

  // Reset paging when the war view refreshes.
  // (kept simple: extra pages persist; total from server)

  const toggleStandings = (worldId: string) =>
    setExpandedStandings((prev) => {
      const next = new Set(prev);
      if (next.has(worldId)) next.delete(worldId);
      else next.add(worldId);
      return next;
    });

  return (
    <div className="factions-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">organisations with opinions</p>
          <h1 className="display">Factions</h1>
          <p className="lede">
            Reputation is earned through their quests and their enemies. Rank unlocks vendors, trainers and doors that
            do not open for strangers. The eight faction worlds are also the ground the war is fought over.
          </p>
        </div>
        {sworn && (
          <div className="map-power">
            <span className="kicker">sworn to</span>
            <strong style={{ color: sworn.color }}>{sworn.name}</strong>
            <span className="fineprint">
              {sworn.rankName} · {sworn.reputation} rep
            </span>
          </div>
        )}
      </header>

      {war && (
        <Panel
          title="War for the worlds"
          kicker={
            war.openWorlds > 0 ? `${war.openWorlds} front${war.openWorlds === 1 ? '' : 's'} open` : 'all windows closed'
          }
          className="span-2"
        >
          <div className="war-summary">
            <p>
              Kills in a faction world and gold sent as supply earn contribution while its window is open. At the close
              of the window the faction with the most contribution takes the world, provided it reaches{' '}
              {war.worlds[0]?.minPointsToClaim ?? 20} points. Each character can add at most{' '}
              {war.maxPointsPerWar} contribution per world in one window; kills and supply past it add nothing until
              the next window.
            </p>
            {war.me ? (
              <Chip color={state.factions.find((f) => f.id === war.me!.id)?.color ?? '#8fb4ff'}>
                {war.me.name}: {war.me.points} contribution
              </Chip>
            ) : (
              <Chip>Swear to a faction to fight for a world</Chip>
            )}
          </div>

          <div className="war-grid">
            {worlds.map((world) => (
              <article key={world.id} className={`war-card ${world.open ? 'open' : ''}`}>
                <header>
                  <div>
                    <p className="kicker">{world.open ? 'window open' : 'window closed'}</p>
                    <h4>{world.name}</h4>
                  </div>
                  {world.owner ? (
                    <Chip color={world.owner.color}>{world.owner.name} holds</Chip>
                  ) : (
                    <Chip>unclaimed</Chip>
                  )}
                </header>
                <p className={`fineprint ${world.open ? 'war-open' : ''}`}>
                  {world.open
                    ? `${relativeText(world.endsAt, now, 'window closes', 'window closing now')}`
                    : `${relativeText(world.nextOpensAt, now, 'next window opens', 'window opening now')}`}
                  {' · '}
                  {localText(world.open ? world.endsAt : world.nextOpensAt, now)}
                  {world.open
                    ? ` · your contribution ${world.myPoints}/${war.maxPointsPerWar}`
                    : world.myPoints > 0
                      ? ` · your contribution ${world.myPoints}`
                      : ''}
                </p>
                <div className="war-standings">
                  {world.standings.length === 0 && <span className="fineprint">No contribution yet.</span>}
                  {world.standings.slice(0, 5).map((standing) => (
                    <div key={standing.id} className="war-standing">
                      <span style={{ color: standing.color }}>{standing.name}</span>
                      <span className="mono">{standing.points}</span>
                    </div>
                  ))}
                  {expandedStandings.has(world.id) &&
                    world.standings.slice(5).map((standing) => (
                      <div key={standing.id} className="war-standing">
                        <span style={{ color: standing.color }}>{standing.name}</span>
                        <span className="mono">{standing.points}</span>
                      </div>
                    ))}
                  {world.standings.length > 5 && (
                    <button
                      type="button"
                      className="btn tiny ghost war-standings-more"
                      aria-expanded={expandedStandings.has(world.id)}
                      onClick={() => toggleStandings(world.id)}
                    >
                      {expandedStandings.has(world.id)
                        ? 'Show fewer'
                        : `+${world.standings.length - 5} more factions`}
                    </button>
                  )}
                  {(() => {
                    const ownId = war.me?.id;
                    if (!ownId) return null;
                    const ownRank = world.standings.findIndex((standing) => standing.id === ownId) + 1;
                    if (ownRank <= 0 || ownRank <= 5) return null;
                    const ownStanding = world.standings[ownRank - 1];
                    const shown = expandedStandings.has(world.id);
                    if (shown) return null;
                    return (
                      <div className="war-standing war-standing-you" aria-label="Your faction's place">
                        <span style={{ color: ownStanding.color }}>
                          Your faction #{ownRank} of {world.standings.length} — {ownStanding.points} points
                        </span>
                      </div>
                    );
                  })()}
                </div>
                <button
                  className="btn small"
                  disabled={
                    game.busy ||
                    !war.me ||
                    !world.open ||
                    state.character.gold < 100 ||
                    world.myPoints + 10 > war.maxPointsPerWar
                  }
                  onClick={() => game.act('/api/faction/war/supply', { worldId: world.id, gold: 100 })}
                  title={
                    !world.open
                      ? 'This war window is closed'
                      : world.myPoints >= war.maxPointsPerWar
                        ? `You have reached the ${war.maxPointsPerWar}-point limit for this window`
                        : world.myPoints + 10 > war.maxPointsPerWar
                          ? `Only ${war.maxPointsPerWar - world.myPoints} point(s) of room left; a supply adds 10`
                          : 'Send 100 gold for 10 contribution'
                  }
                >
                  {state.character.gold < 100
                    ? 'Need 100 gold'
                    : world.myPoints >= war.maxPointsPerWar
                      ? 'Window limit reached'
                      : world.myPoints + 10 > war.maxPointsPerWar
                        ? `${war.maxPointsPerWar - world.myPoints} point(s) of room left`
                        : 'Supply 100g · +10'}
                </button>
              </article>
            ))}
          </div>
          {historyRows.length > 0 && (
            <div className="war-history">
              <p className="kicker">
                settlements · showing {historyRows.length} of {historyTotal}
              </p>
              {historyRows.map((entry) => (
                <p key={`${entry.worldId}-${entry.cycle}`} className="fineprint">
                  {entry.worldName}: {entry.winner ? `${entry.winner.name} took it` : 'no claimant'} ·{' '}
                  {new Date(entry.settledAt).toLocaleDateString()}
                  {entry.myPoints ? ` · you ${entry.myPoints}` : ''}
                </p>
              ))}
              {!historyExhausted && historyRows.length < historyTotal && (
                <div className="ui-toolbar">
                  <button className="btn small" onClick={() => void loadMoreHistory()} disabled={loadingHistory}>
                    {loadingHistory ? 'Reading…' : 'Show more'}
                  </button>
                </div>
              )}
              {historyError && <p className="fineprint ladder-note">{historyError}</p>}
              {historyExhausted && (
                <p className="fineprint ladder-note">You have reached the last settlement.</p>
              )}
            </div>
          )}
          {historyRows.length === 0 && (
            <div className="war-history">
              <p className="kicker">settlements · 0 of {historyTotal}</p>
              <p className="fineprint">No settlement recorded yet.</p>
            </div>
          )}
        </Panel>
      )}

      {vendor && (
        <Panel
          title={vendor.title}
          kicker={`${vendor.npcName} · ${vendor.location.name} · ${vendorItems.length} of ${vendor.items.length} item${vendor.items.length === 1 ? '' : 's'}`}
          className="span-2"
        >
          <div className="vendor-head">
            <p className="faction-desc">“{vendor.greeting}”</p>
            <div>
              <Chip color={vendor.color}>{vendor.factionName} quartermaster</Chip>
              {vendor.discount && <Chip color="var(--good)">territory discount −10%</Chip>}
              {vendor.rankDiscount && <Chip color="var(--gold)">rank perk −5%</Chip>}
            </div>
          </div>
          <p className={`fineprint ${vendor.accessible ? 'war-open' : ''}`}>{vendor.reason}</p>
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="search factions and stock" />
          </Toolbar>
          {vendorItems.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={() => setSearch('')}>
                  Clear search
                </button>
              }
            >
              No quartermaster item matches “{search}”.
            </Empty>
          )}
          <div className="vendor-grid">
            {vendorItems.map((item) => {
              const markedDown = item.basePrice > item.price;
              return (
                <article key={item.templateId} className="vendor-item">
                  <header>
                    <div>
                      <p className="kicker">
                        tier {item.tier} · {item.kind} · {item.slot}
                      </p>
                      <h4>{item.name}</h4>
                    </div>
                    <span className="mono">
                      {markedDown && <s className="fineprint">{item.basePrice}g </s>}
                      {item.price}g
                    </span>
                  </header>
                  <p className="fineprint">{item.desc}</p>
                  <p className="fineprint">
                    Requires level {item.minLevel} · {item.repRequired} rep ({item.rankName})
                  </p>
                  <button
                    className="btn small"
                    disabled={
                      game.busy ||
                      !vendor.accessible ||
                      !item.unlocked ||
                      !item.affordable ||
                      state.character.level < item.minLevel
                    }
                    onClick={() =>
                      game.act('/api/faction/vendor/buy', {
                        factionId: vendor.factionId,
                        templateId: item.templateId,
                      })
                    }
                  >
                    {!vendor.accessible
                      ? 'Travel required'
                      : !item.unlocked
                        ? `${item.repRequired} rep`
                        : !item.affordable
                          ? state.character.gold < item.price
                            ? `${item.price - state.character.gold} gold short`
                            : 'Cannot afford'
                          : `Requisition · ${item.price}g`}
                  </button>
                </article>
              );
            })}
          </div>
        </Panel>
      )}

      {state.factions.length === 0 && <Empty>No factions are charted yet.</Empty>}

      {state.factions.length > 0 && (
        <Toolbar>
          <FilterChips
            label="Alignment"
            value={alignment}
            onChange={setAlignment}
            options={[
              { id: 'all', label: 'All', count: state.factions.length },
              ...alignments.map(([name, count]) => ({ id: name, label: name, count })),
            ]}
          />
          <SearchInput value={search} onChange={setSearch} placeholder="search factions" />
        </Toolbar>
      )}

      {state.factions.length > 0 && factions.length === 0 && (
        <Empty
          action={
            <button
              className="btn small"
              onClick={() => {
                setSearch('');
                setAlignment('all');
              }}
            >
              Clear filters
            </button>
          }
        >
          No faction matches this filter.
        </Empty>
      )}

      <div className="faction-grid">
        {factions.map((faction) => (
          <article
            key={faction.id}
            className={`faction-card ${faction.joined ? 'joined' : ''}`}
            style={{ borderColor: `${faction.color}55` }}
          >
            <header>
              <div>
                <p className="kicker">{faction.alignment}</p>
                <h3 style={{ color: faction.color }}>{faction.name}</h3>
                {faction.joined && <Chip color={faction.color}>joined · {faction.rankName}</Chip>}
              </div>
              {!faction.joined && (
                <button
                  className="btn small"
                  disabled={game.busy || Boolean(sworn) || state.character.level < 3}
                  onClick={() => game.act('/api/faction/join', { factionId: faction.id })}
                  title={
                    sworn
                      ? 'You are already sworn'
                      : state.character.level < 3
                        ? 'Requires level 3'
                        : 'Swear to this faction'
                  }
                >
                  {sworn ? 'Unavailable' : state.character.level < 3 ? 'Level 3' : 'Swear oath'}
                </button>
              )}
            </header>
            <p className="faction-desc">{faction.description}</p>

            {faction.joined && (
              <>
                <Bar
                  value={faction.reputation}
                  max={faction.nextRank?.rep ?? Math.max(1, faction.reputation)}
                  color={faction.color}
                  label={faction.nextRank ? `Next rank: ${faction.nextRank.name}` : 'Highest rank reached'}
                  right={`${faction.reputation} rep`}
                />
                {faction.nextRank && (
                  <p className="fineprint">
                    {faction.nextRank.rep - faction.reputation} more reputation to reach {faction.nextRank.name}.
                  </p>
                )}
                {!faction.nextRank && (
                  <p className="fineprint">Highest rank reached. Further reputation adds nothing.</p>
                )}
              </>
            )}

            <Group
              label="Ranks"
              count={faction.ranks.length}
              open={isOpen(`ladder.${faction.id}`)}
              onToggle={() => toggle(`ladder.${faction.id}`)}
            >
              <ol className="rank-list">
                {faction.ranks.map((rank, index) => {
                  const active = faction.joined && index === faction.rank;
                  const unlocked = faction.joined && index <= faction.rank;
                  return (
                    <li key={rank.name} className={`${active ? 'active' : ''} ${unlocked ? 'unlocked' : ''}`}>
                      <span className="rank-name">{rank.name}</span>
                      <span className="rank-rep mono">{rank.rep}</span>
                      <span className="rank-perk">{rank.perk}</span>
                    </li>
                  );
                })}
              </ol>
            </Group>

            {faction.rivals.length > 0 && (
              <p className="fineprint">
                Rivals: {faction.rivals.map((id) => state.factions.find((f) => f.id === id)?.name ?? id).join(', ')}
              </p>
            )}
          </article>
        ))}
      </div>

      <Panel title="Faction rules" kicker="why this matters" className="span-2">
        <div className="rules-grid">
          <div>
            <h4>One oath</h4>
            <p>
              A character belongs to one faction. The choice is not cosmetic: rank gates trainers, vendors and the war.
            </p>
          </div>
          <div>
            <h4>Reputation</h4>
            <p>
              Quests give full reputation to members of the relevant faction and 40% to everyone else. Rival reputations
              move the other way.
            </p>
          </div>
          <div>
            <h4>Ranks</h4>
            <p>
              Each faction has five ranks with their own perks. Rank is recalculated on the server from stored
              reputation.
            </p>
          </div>
          <div>
            <h4>War and territory</h4>
            <p>
              Every faction world opens a six-hour war window each day, from 00:00 to 06:00 UTC; the card above shows
              those moments in your own time. Kills there and supplied gold earn contribution; the leading faction takes
              the world when the window closes. Holding a world gives its members +10% experience there and 10% off
              their quartermaster.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
