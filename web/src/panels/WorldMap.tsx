import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import type { CadenceView } from '../types.ts';
import {
  Chip,
  Empty,
  FilterChips,
  Group,
  Panel,
  SearchInput,
  SortSelect,
  Toolbar,
  makeMatcher,
  useCollapse,
  useUiPref,
} from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { http } from '../api.ts';
import { localText, syncClock } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';

type StatusId = 'all' | 'open' | 'locked' | 'here' | 'closed';
type SortId = 'tier' | 'power' | 'name';

const STATUS_OPTIONS: { id: StatusId; label: string }[] = [
  { id: 'all', label: 'All worlds' },
  { id: 'open', label: 'Open' },
  { id: 'locked', label: 'Locked' },
  { id: 'here', label: 'Here' },
  { id: 'closed', label: 'Closed' },
];

const SORT_OPTIONS: { id: SortId; label: string }[] = [
  { id: 'tier', label: 'Tier' },
  { id: 'power', label: 'Power gate' },
  { id: 'name', label: 'Name' },
];

export default function WorldMapPanel({ game, boot, me }: PanelProps) {
  const state = game.state!;
  const { location, world, character } = state;
  const dungeonLocked = state.dungeon?.run?.status === 'active';
  const hubId = boot.worlds.find((meta) => meta.id === world.id)?.hubLocation;
  const [cadence, setCadence] = useState<CadenceView | null>(null);
  const [cadenceError, setCadenceError] = useState('');
  const [search, setSearch] = useUiPref<string>('map.search', '');
  const [status, setStatus] = useUiPref<StatusId>('map.status', 'all');
  const [sort, setSort] = useUiPref<SortId>('map.sort', 'tier');
  const { isOpen, toggle } = useCollapse('map', { calendar: false });
  const admin = me.user.role === 'admin';

  const loadCadence = useCallback(async () => {
    try {
      const view = await http<CadenceView>('/api/cadence');
      // The calendar names its own "now"; the shared clock follows it.
      syncClock(view.now);
      setCadence(view);
      setCadenceError('');
    } catch (err) {
      setCadenceError(err instanceof Error ? err.message : 'The calendar is closed.');
    }
  }, []);

  useEffect(() => {
    void loadCadence();
  }, [loadCadence]);

  const now = useServerNow();
  // A window that arrives opens the world; the calendar reloads at that instant.
  useResetRefresh(
    (cadence?.windows ?? []).map((entry) => entry.opensAt),
    loadCadence,
  );

  async function operator(path: string, body: Record<string, unknown> = {}) {
    const result = await game.act(path, body);
    if (result) await loadCadence();
  }

  const match = useMemo(() => makeMatcher(search), [search]);

  const worlds = useMemo(() => {
    const rows = boot.worlds
      .map((meta) => {
        const here = state.world.id === meta.id;
        const locked = meta.minPower > character.power;
        const gate = cadence?.windows.find((entry) => entry.worldId === meta.id) ?? null;
        const closed = Boolean(gate && !gate.open);
        const door = location.portals.find((portal) => portal.to === meta.gateLocation) ?? null;
        const phase: Exclude<StatusId, 'all'> = here ? 'here' : locked ? 'locked' : closed ? 'closed' : 'open';
        return { meta, here, locked, gate, closed, door, phase };
      })
      .filter((row) => {
        if (status !== 'all' && row.phase !== status) return false;
        return match(row.meta.name, row.meta.tagline);
      });
    return rows.sort((a, b) => {
      if (sort === 'name') return a.meta.name.localeCompare(b.meta.name);
      if (sort === 'power') return a.meta.minPower - b.meta.minPower || a.meta.name.localeCompare(b.meta.name);
      return a.meta.tier - b.meta.tier || a.meta.name.localeCompare(b.meta.name);
    });
  }, [boot.worlds, cadence, character.power, location.portals, match, sort, state.world.id, status]);

  const statusCounts: Record<StatusId, number> = { all: boot.worlds.length, open: 0, locked: 0, here: 0, closed: 0 };
  for (const meta of boot.worlds) {
    if (state.world.id === meta.id) statusCounts.here += 1;
    else if (meta.minPower > character.power) statusCounts.locked += 1;
    else if (cadence?.windows.find((entry) => entry.worldId === meta.id)?.open === false) statusCounts.closed += 1;
    else statusCounts.open += 1;
  }

  const locations = world.locations.filter((place) => match(place.name, place.kind));
  const exits = location.exits;
  const portals = location.portals;

  return (
    <div className="map-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">
            World Map · {world.name} · tier {world.tier}
          </p>
          <h1 className="display">The map has edges. The doors do not.</h1>
          <p className="lede">{world.lore}</p>
        </div>
        <div className="map-power">
          <span className="kicker" title="Power counts your level, attributes, gear and mastery. Every gate compares it to this number.">
            your power
          </span>
          <strong className="mono">{character.power}</strong>
        </div>
      </header>

      <div className="map-columns">
        <Panel title="Local routes" kicker={`from ${location.name} · ${exits.length} exits · ${portals.length} gates`}>
          {dungeonLocked && (
            <p className="fineprint">
              Exits are locked while a dungeon run is active. Clear the mini-boss or abandon the run.
            </p>
          )}
          <div className="route-list">
            {exits.map((exit) => {
              const tired = character.stamina < exit.staminaCost;
              return (
                <button
                  key={exit.id}
                  className="route"
                  disabled={game.busy || tired || dungeonLocked}
                  title={
                    dungeonLocked
                      ? 'Exits are locked while a dungeon run is active'
                      : tired
                        ? `Needs ${exit.staminaCost} stamina; you have ${character.stamina}`
                        : undefined
                  }
                  onClick={() => game.act('/api/travel', { locationId: exit.id })}
                >
                  <span>
                    <strong>{exit.name}</strong>
                    <small>
                      exit · {exit.kind} · danger {exit.danger} · {exit.staminaCost} stamina
                      {tired ? ' · too tired' : ''}
                      {dungeonLocked ? ' · locked by dungeon run' : ''}
                    </small>
                  </span>
                  <span className="route-go">→</span>
                </button>
              );
            })}
            {portals.map((portal) => {
              const short = portal.toll > character.gold;
              const tired = character.stamina < portal.staminaCost;
              return (
                <button
                  key={portal.id}
                  className={`route portal ${portal.locked ? 'locked' : ''}`}
                  disabled={game.busy || Boolean(portal.locked) || short || tired || dungeonLocked}
                  title={
                    dungeonLocked
                      ? 'Exits are locked while a dungeon run is active'
                      : portal.flavor
                  }
                  onClick={() => game.act('/api/travel', { locationId: portal.to })}
                >
                  <span>
                    <strong>{portal.name}</strong>
                    <small>
                      gate · {portal.toName} · {portal.staminaCost} stamina
                      {portal.locked
                        ? ` · ${portal.locked}`
                        : portal.toll
                          ? ` · toll ${portal.toll} gold${short ? ` · you are ${portal.toll - character.gold} gold short` : ''}`
                          : ' · free passage'}
                      {tired ? ' · too tired' : ''}
                      {dungeonLocked ? ' · locked by dungeon run' : ''}
                    </small>
                  </span>
                  <span className="route-go">✦</span>
                </button>
              );
            })}
            {exits.length === 0 && portals.length === 0 && (
              <Empty>Nothing connects here. That is either a bug or a very good hiding place.</Empty>
            )}
          </div>
          <p className="fineprint mt">
            Hidden places are not listed until you scout them. Perception improves the odds.
          </p>
        </Panel>

        <Panel
          title="This world"
          kicker={`${locations.length} of ${world.locations.length} locations`}
          actions={
            <SearchInput value={search} onChange={setSearch} placeholder="find a location" label="Find a location" />
          }
        >
          {locations.length === 0 ? (
            <Empty
              action={
                <button className="btn small" onClick={() => setSearch('')}>
                  Clear search
                </button>
              }
            >
              No location in {world.name} matches “{search}”.
            </Empty>
          ) : (
            <div className="location-grid">
              {locations
                .slice()
                .sort((a, b) => a.danger - b.danger || a.name.localeCompare(b.name))
                .map((place) => {
                  const here = place.id === location.id;
                  return (
                    <div key={place.id} className={`location-tile ${place.reached ? 'reached' : 'unknown'}`}>
                      <span className="kicker">{place.kind}</span>
                      <strong>{place.name}</strong>
                      <small>
                        danger {place.danger}
                        {place.id === hubId ? ' · hub' : ''}
                        {here ? ' · you are here' : place.reached ? ' · charted' : ' · uncharted'}
                        {dungeonLocked && !here ? ' · locked by dungeon run' : ''}
                      </small>
                      {place.reached && !here && (
                        <button
                          className="btn tiny ghost"
                          disabled={game.busy || dungeonLocked}
                          title={
                            dungeonLocked
                              ? 'Exits are locked while a dungeon run is active'
                              : `Travel to ${place.name}`
                          }
                          onClick={() => game.act('/api/travel', { locationId: place.id })}
                        >
                          {dungeonLocked ? 'Run active' : 'Travel'}
                        </button>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="The multiverse" kicker="every gate checks your power rating server-side">
        <Toolbar right={<SortSelect value={sort} onChange={setSort} options={SORT_OPTIONS} />}>
          <FilterChips
            label="World status"
            value={status}
            onChange={setStatus}
            options={STATUS_OPTIONS.map((option) => ({ ...option, count: statusCounts[option.id] }))}
          />
        </Toolbar>

        {worlds.length === 0 && (
          <Empty
            action={
              <button
                className="btn small"
                onClick={() => {
                  setSearch('');
                  setStatus('all');
                }}
              >
                Clear filters
              </button>
            }
          >
            No world matches this filter{search ? ` and “${search}”` : ''}.
          </Empty>
        )}

        <div className="world-grid">
          {worlds.map(({ meta, here, locked, gate, closed, door }) => {
            const tired = door ? character.stamina < door.staminaCost : false;
            const canTravel = Boolean(
              door &&
                !door.locked &&
                !locked &&
                !here &&
                !closed &&
                !dungeonLocked &&
                character.gold >= door.toll &&
                !tired,
            );
            const needPower = Math.max(0, meta.minPower - character.power);
            const shortGold = door ? Math.max(0, door.toll - character.gold) : 0;
            const hint = dungeonLocked
              ? 'Exits are locked while a dungeon run is active. Clear the mini-boss or abandon the run.'
              : closed
                ? `${meta.name} opens ${gate ? localText(gate.opensAt, now) : 'later'} — ${gate?.daysLeft} day${gate?.daysLeft === 1 ? '' : 's'} to wait.`
                : door
                  ? (door.locked ??
                    (shortGold > 0
                      ? `The toll is ${door.toll} gold. You are ${shortGold} gold short.`
                      : tired
                        ? `The step costs ${door.staminaCost} stamina; you have ${character.stamina}. Rest first.`
                        : `${door.toName} is open. The toll is ${door.toll} gold and ${door.staminaCost} stamina.`))
                  : 'No door stands here. The doors into this world open in Nexus Plaza.';
            const style = meta.image
              ? { backgroundImage: `url(${meta.image})` }
              : { background: `linear-gradient(140deg, ${meta.palette[0]}44, ${meta.palette[1]})` };
            return (
              <article key={meta.id} className={`world-card ${locked ? 'locked' : ''} ${here ? 'current' : ''}`}>
                <div className="world-card-art" style={style} />
                <div className="world-card-body">
                  <p className="kicker">tier {meta.tier}</p>
                  <h3>{meta.name}</h3>
                  <p className="fineprint">{meta.tagline}</p>
                  <div className="chips">
                    <Chip color={here ? 'var(--accent)' : locked || closed ? 'var(--stamina)' : 'var(--good)'}>
                      {here ? 'Here' : locked ? 'Locked' : closed ? 'Closed' : 'Open'}
                    </Chip>
                    <Chip title="Power needed to enter. Power counts your level, attributes, gear and mastery.">
                      gate {meta.minPower} power
                    </Chip>
                    {needPower > 0 && <Chip color="var(--danger)">need +{needPower}</Chip>}
                    {closed && <Chip color="var(--stamina)">opens {gate?.opensOn}</Chip>}
                  </div>
                  {canTravel && door ? (
                    <button
                      className="btn tiny primary"
                      style={{ marginTop: 10 }}
                      disabled={game.busy}
                      onClick={() => game.act('/api/travel', { locationId: door.to })}
                    >
                      Travel to {door.toName}
                    </button>
                  ) : !here ? (
                    <p className="fineprint" style={{ marginTop: 10 }}>
                      {hint}
                    </p>
                  ) : (
                    <p className="fineprint" style={{ marginTop: 10 }}>
                      You are standing in this world.
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        <p className="fineprint mt">
          <Glyph name="orb" size={12} /> Returning to the Crossroads is always free — look for the return doors in any
          hub. Order runs by tier, then by name.
        </p>
      </Panel>

      <Group
        label="World calendar"
        count={cadence?.windows.length}
        open={isOpen('calendar')}
        onToggle={() => toggle('calendar')}
        right={
          <button className="btn tiny" disabled={game.busy} onClick={() => void loadCadence()}>
            Refresh
          </button>
        }
      >
        {cadenceError && <Empty>{cadenceError}</Empty>}
        {!cadence && !cadenceError && <Empty>Reading the windows…</Empty>}
        {cadence && (
          <>
            <p className="lede">
              A world opens on its window and stays open. The next window is{' '}
              <strong>{cadence.cadence.nextWindowOn}</strong> — {cadence.cadence.daysToNextWindow} day
              {cadence.cadence.daysToNextWindow === 1 ? '' : 's'} away. The newest window is at the top.
            </p>
            <div className="route-list mt">
              {cadence.windows.map((entry) => (
                <div
                  key={entry.worldId}
                  className="row-between"
                  style={{ padding: '7px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
                >
                  <span>
                    <strong>{entry.worldName}</strong>
                    <small className="fineprint" style={{ display: 'block' }}>
                      {entry.opensOn} · {entry.headline}
                    </small>
                  </span>
                  <span className="row-between" style={{ gap: 8, alignItems: 'center' }}>
                    <Chip color={entry.open ? 'var(--good)' : 'var(--stamina)'}>
                      {entry.open ? 'open' : `${entry.daysLeft} day${entry.daysLeft === 1 ? '' : 's'}`}
                    </Chip>
                    {!entry.onSchedule && <Chip color="var(--stamina)">{entry.reason}</Chip>}
                    {admin && (
                      <>
                        <button
                          className="btn tiny ghost"
                          disabled={game.busy}
                          onClick={() => void operator(`/api/admin/worlds/${entry.worldId}/open`)}
                        >
                          Open now
                        </button>
                        <button
                          className="btn tiny ghost"
                          disabled={game.busy || entry.onSchedule}
                          onClick={() => void operator(`/api/admin/worlds/${entry.worldId}/reset`)}
                        >
                          Reset
                        </button>
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
            <p className="fineprint mt">
              A closed world refuses entry from another world. A character already inside keeps playing and travelling
              inside it.
            </p>
          </>
        )}
      </Group>
    </div>
  );
}
