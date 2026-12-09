import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import type { CadenceView } from '../types.ts';
import { Chip, Empty, Panel } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { http } from '../api.ts';

export default function WorldMapPanel({ game, boot, me }: PanelProps) {
  const state = game.state!;
  const { location, world, character } = state;
  const hubId = boot.worlds.find((meta) => meta.id === world.id)?.hubLocation;
  const [cadence, setCadence] = useState<CadenceView | null>(null);
  const [cadenceError, setCadenceError] = useState('');
  const admin = me.user.role === 'admin';

  const loadCadence = useCallback(async () => {
    try {
      setCadence(await http<CadenceView>('/api/cadence'));
      setCadenceError('');
    } catch (err) {
      setCadenceError(err instanceof Error ? err.message : 'The calendar is closed.');
    }
  }, []);

  useEffect(() => {
    void loadCadence();
  }, [loadCadence]);

  async function operator(path: string, body: Record<string, unknown> = {}) {
    const result = await game.act(path, body);
    if (result) await loadCadence();
  }

  return (
    <div className="map-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">
            {world.name} · tier {world.tier}
          </p>
          <h1 className="display">The map has edges. The doors do not.</h1>
          <p className="lede">{world.lore}</p>
        </div>
        <div className="map-power">
          <span className="kicker">your power</span>
          <strong className="mono">{character.power}</strong>
        </div>
      </header>

      <div className="map-columns">
        <Panel title="Local routes" kicker={`from ${location.name}`}>
          <div className="route-list">
            {location.exits.map((exit) => (
              <button
                key={exit.id}
                className="route"
                disabled={game.busy}
                onClick={() => game.act('/api/travel', { locationId: exit.id })}
              >
                <span>
                  <strong>{exit.name}</strong>
                  <small>
                    {exit.kind} · danger {exit.danger}
                  </small>
                </span>
                <span className="route-go">→</span>
              </button>
            ))}
            {location.portals.map((portal) => (
              <button
                key={portal.id}
                className={`route portal ${portal.locked ? 'locked' : ''}`}
                disabled={game.busy || Boolean(portal.locked)}
                title={portal.flavor}
                onClick={() => game.act('/api/travel', { locationId: portal.to })}
              >
                <span>
                  <strong>{portal.name}</strong>
                  <small>
                    {portal.locked ??
                      `${portal.toName}${portal.toll ? ` · toll ${portal.toll} gold` : ' · free passage'}`}
                  </small>
                </span>
                <span className="route-go">✦</span>
              </button>
            ))}
            {location.exits.length === 0 && location.portals.length === 0 && (
              <Empty>Nothing connects here. That is either a bug or a very good hiding place.</Empty>
            )}
          </div>
          <p className="fineprint mt">
            Hidden places are not listed until you scout them. Perception improves the odds.
          </p>
        </Panel>

        <Panel title="This world" kicker={`${world.locations.length} locations charted`}>
          <div className="location-grid">
            {world.locations.map((place) => {
              const here = place.id === location.id;
              return (
                <div key={place.id} className={`location-tile ${place.reached ? 'reached' : 'unknown'}`}>
                  <span className="kicker">{place.kind}</span>
                  <strong>{place.name}</strong>
                  <small>
                    danger {place.danger}
                    {place.id === hubId ? ' · hub' : ''}
                    {here ? ' · you are here' : place.reached ? ' · charted' : ' · uncharted'}
                  </small>
                  {place.reached && !here && (
                    <button
                      className="btn tiny ghost"
                      disabled={game.busy}
                      onClick={() => game.act('/api/travel', { locationId: place.id })}
                    >
                      Travel
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>
      </div>

      <Panel title="The multiverse" kicker="every gate checks your power rating server-side">
        <div className="world-grid">
          {boot.worlds.map((meta) => {
            const locked = meta.minPower > character.power;
            const here = state.world.id === meta.id;
            const door = location.portals.find((portal) => portal.to === meta.gateLocation);
            const window = cadence?.windows.find((entry) => entry.worldId === meta.id);
            const closed = Boolean(window && !window.open);
            const canTravel = Boolean(
              door && !door.locked && !locked && !here && !closed && character.gold >= door.toll,
            );
            const hint = closed
              ? `${meta.name} opens on ${window?.opensOn} — ${window?.daysLeft} day${window?.daysLeft === 1 ? '' : 's'} to wait.`
              : door
                ? (door.locked ?? `The toll is ${door.toll} gold. You have ${character.gold}.`)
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
                    <Chip color={locked ? '#ff8a5c' : closed ? '#ffb27a' : '#7ff5b0'}>
                      {locked ? `needs power ${meta.minPower}` : closed ? 'closed' : 'open to you'}
                    </Chip>
                    {here && <Chip color="var(--accent)">you are here</Chip>}
                    {closed && <Chip color="#ffb27a">opens {window?.opensOn}</Chip>}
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
                  ) : !here && !locked ? (
                    <p className="fineprint" style={{ marginTop: 10 }}>
                      {hint}
                    </p>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
        <p className="fineprint mt">
          <Glyph name="orb" size={12} /> Returning to the Crossroads is always free — look for the return doors in any
          hub. The hub tile under This world leads back from anywhere in it.
        </p>
      </Panel>

      <Panel
        title="World calendar"
        kicker={cadence ? `one world every ${cadence.days} days` : 'reading the calendar'}
        actions={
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
              {cadence.cadence.daysToNextWindow === 1 ? '' : 's'} away.
              {cadence.nextRelease && ` ${cadence.nextRelease.worldName} opens on ${cadence.nextRelease.opensOn}.`}
            </p>
            <div className="route-list">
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
                    <Chip color={entry.open ? '#7ff5b0' : '#ffb27a'}>
                      {entry.open ? 'open' : `${entry.daysLeft} day${entry.daysLeft === 1 ? '' : 's'}`}
                    </Chip>
                    {!entry.onSchedule && <Chip color="#ffb27a">{entry.reason}</Chip>}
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
      </Panel>
    </div>
  );
}
