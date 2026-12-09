import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, Panel } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';

export default function WorldMapPanel({ game, boot }: PanelProps) {
  const state = game.state!;
  const { location, world, character } = state;
  const returnDoor = location.portals.find((portal) => portal.to === 'nexus-plaza' && !portal.locked);
  const hubId = boot.worlds.find((meta) => meta.id === world.id)?.hubLocation ?? world.id;
  const hub = world.locations.find((place) => place.id === hubId);
  const atHub = location.id === hubId;
  // A door, an exit or a charted place is a route the server will accept, so only offer
  // the hub when one of those exists.
  const hubRoute =
    location.portals.some((portal) => portal.to === hubId) ||
    location.exits.some((exit) => exit.id === hubId) ||
    Boolean(hub?.reached);
  const canReturnToHub = !atHub && hubRoute;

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

      <Panel
        title="The multiverse"
        kicker="every gate checks your power rating server-side"
        actions={
          canReturnToHub || returnDoor ? (
            <>
              {canReturnToHub && (
                <button
                  className="btn tiny"
                  disabled={game.busy}
                  onClick={() => game.act('/api/travel', { locationId: hubId })}
                >
                  Back to {hub?.name ?? world.name}
                </button>
              )}
              {returnDoor && (
                <button
                  className="btn tiny"
                  disabled={game.busy}
                  onClick={() => game.act('/api/travel', { locationId: returnDoor.to })}
                >
                  Go to Nexus Plaza
                </button>
              )}
            </>
          ) : undefined
        }
      >
        <div className="world-grid">
          {boot.worlds.map((meta) => {
            const locked = meta.minPower > character.power;
            const here = state.world.id === meta.id;
            const gateId = meta.gateLocation ?? meta.hubLocation;
            const door = location.portals.find((portal) => portal.to === gateId);
            const canTravel = Boolean(door && !door.locked && !locked && !here);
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
                    <Chip color={locked ? '#ff8a5c' : '#7ff5b0'}>
                      {locked ? `needs power ${meta.minPower}` : 'open to you'}
                    </Chip>
                    {here && <Chip color="var(--accent)">you are here</Chip>}
                  </div>
                  {canTravel && door ? (
                    <button
                      className="btn tiny primary"
                      style={{ marginTop: 10 }}
                      disabled={game.busy}
                      onClick={() => game.act('/api/travel', { locationId: door.to })}
                    >
                      Travel
                    </button>
                  ) : !here && !locked ? (
                    <p className="fineprint" style={{ marginTop: 10 }}>
                      No door stands here. The doors into this world open in Nexus Plaza.
                    </p>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
        <p className="fineprint mt">
          <Glyph name="orb" size={12} /> Doors stand in Nexus Plaza. Returning to the Crossroads is always free — look
          for the return doors in any hub.
        </p>
      </Panel>
    </div>
  );
}
