import { useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, ItemCard, Panel, Sigil } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';

export default function ExplorePanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const [selectedNpc, setSelectedNpc] = useState<string | null>(null);
  const { location, world, character, worldBoss, nearby } = state;
  const npc = location.npcs.find((n) => n.id === selectedNpc) ?? location.npcs[0];

  return (
    <div className="explore">
      <article
        className="location-hero"
        style={{
          backgroundImage: world.image ? `url(${world.image})` : undefined,
          ['--p1' as string]: world.palette[0],
          ['--p2' as string]: world.palette[1],
        }}
      >
        <div className="location-hero-veil" />
        <div className="location-hero-copy">
          <p className="kicker">
            {world.name} · tier {world.tier} · danger {location.danger}
          </p>
          <h1 className="display">{location.name}</h1>
          <p className="lede">{location.description}</p>
          <div className="chips">
            <Chip color={world.palette[0]}>{world.tagline}</Chip>
            <Chip>{location.kind}</Chip>
            {location.resting && <Chip color="#7ff5b0">safe to rest</Chip>}
            {world.hazards.map((hazard) => (
              <Chip key={hazard} color="#ff8a5c" title="Environmental hazard">
                {hazard}
              </Chip>
            ))}
          </div>
        </div>
        <div className="location-hero-side">
          <div className="hero-stat">
            <span className="kicker">power rating</span>
            <strong className="mono">{character.power}</strong>
          </div>
          <div className="hero-vitals">
            <Bar value={character.hp} max={character.maxHp} color="var(--hp)" label="Health" thin />
            <Bar value={character.energy} max={character.maxEnergy} color="var(--energy)" label="Energy" thin />
            <Bar value={character.stamina} max={character.maxStamina} color="var(--stamina)" label="Stamina" thin />
          </div>
        </div>
      </article>

      {worldBoss && (
        <article className="world-boss-banner">
          <div className="wb-info">
            <p className="kicker">shared world boss · {worldBoss.contributors} combatant(s)</p>
            <h2>{worldBoss.name}</h2>
            <Bar value={worldBoss.hp} max={worldBoss.maxHp} color="var(--danger)" label="World health" />
            {worldBoss.top.length > 0 && (
              <p className="fineprint">
                Top contribution: {worldBoss.top[0]!.name} — {worldBoss.top[0]!.damage.toLocaleString()} damage
              </p>
            )}
          </div>
          <button className="btn danger" disabled={game.busy} onClick={() => game.act('/api/combat/worldboss', {})}>
            Join the assault
          </button>
        </article>
      )}

      <div className="explore-grid">
        <Panel title="Actions" kicker="what this place allows">
          <div className="action-list">
            <button className="btn" disabled={game.busy} onClick={() => game.act('/api/world/scout')}>
              <Glyph name="eye" size={16} /> Scout the area
              <small>8 stamina · finds hidden paths and caches</small>
            </button>
            {location.resting && (
              <button className="btn" disabled={game.busy} onClick={() => game.act('/api/world/rest')}>
                <Glyph name="mend" size={16} /> Rest
                <small>restores health, energy and stamina</small>
              </button>
            )}
            {location.boss && !location.boss.worldBoss && (
              <button className="btn danger" disabled={game.busy} onClick={() => game.act('/api/combat/boss')}>
                <Glyph name="blade" size={16} /> Challenge {location.boss.name}
                <small>level {location.boss.level} boss · guaranteed loot</small>
              </button>
            )}
            {location.hiddenHint && <p className="fineprint">{location.hiddenHint}</p>}
          </div>

          {location.resources.length > 0 && (
            <>
              <p className="kicker mt">Gather</p>
              <div className="resource-list">
                {location.resources.map((resource) => (
                  <button
                    key={resource.id}
                    className="resource"
                    disabled={game.busy}
                    onClick={() => game.act('/api/world/gather', { itemId: resource.id })}
                  >
                    <Glyph name={resource.id} size={16} />
                    {resource.name}
                  </button>
                ))}
              </div>
              <p className="fineprint">6 stamina per attempt. Mastery of gathering is tracked under Character.</p>
            </>
          )}
        </Panel>

        <Panel title="Bestiary" kicker={`${location.enemies.length} species present`}>
          {location.enemies.length === 0 && (
            <Empty>Nothing here wants to fight you. That is rarer than it sounds.</Empty>
          )}
          <div className="enemy-list">
            {location.enemies.map((enemy) => (
              <div key={enemy.id} className="enemy-row">
                <Sigil icon={enemy.icon} size={38} color="var(--danger)" />
                <div className="enemy-meta">
                  <strong>{enemy.name}</strong>
                  <small>
                    level {enemy.level} · {enemy.archetype} · {enemy.hp} health
                  </small>
                </div>
                <button
                  className="btn small"
                  disabled={game.busy}
                  onClick={() => game.act('/api/combat/start', { enemyId: enemy.id })}
                >
                  Engage
                </button>
              </div>
            ))}
          </div>
          {location.boss && location.boss.worldBoss && (
            <p className="fineprint mt">
              {location.boss.name} is a shared world boss: everyone online fights the same health pool. Damage is
              credited by contribution.
            </p>
          )}
        </Panel>

        <Panel title="People" kicker={location.npcs.length ? `${location.npcs.length} present` : 'nobody here'}>
          {location.npcs.length === 0 && <Empty>Only the place itself, and it is not talkative.</Empty>}
          <div className="npc-tabs">
            {location.npcs.map((person) => (
              <button
                key={person.id}
                className={npc?.id === person.id ? 'active' : ''}
                onClick={() => setSelectedNpc(person.id)}
              >
                {person.name}
              </button>
            ))}
          </div>
          {npc && (
            <div className="npc-card">
              <p className="kicker">{npc.title}</p>
              <h3>{npc.name}</h3>
              <p className="npc-greeting">“{npc.greeting}”</p>
              <div className="button-row">
                {npc.role === 'trainer' && (
                  <button className="btn small" onClick={() => navigate('abilities')}>
                    Study under them
                  </button>
                )}
                {npc.quests.length > 0 && (
                  <button className="btn small" onClick={() => navigate('quests')}>
                    Ask about work
                  </button>
                )}
                {npc.role === 'merchant' && (
                  <button className="btn small" onClick={() => navigate('market')}>
                    See the market
                  </button>
                )}
              </div>
            </div>
          )}
        </Panel>

        <Panel
          title="Routes"
          kicker="exits and gates"
          actions={
            <button className="btn ghost small" onClick={() => navigate('map')}>
              Open map
            </button>
          }
        >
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
                  <small>{portal.locked ?? `${portal.toName}${portal.toll ? ` · ${portal.toll} gold` : ''}`}</small>
                </span>
                <span className="route-go">✦</span>
              </button>
            ))}
          </div>
        </Panel>

        <Panel title="Nearby" kicker={`${state.onlineCount} in ${world.name}`} className="span-2">
          {nearby.length === 0 && (
            <Empty>You are the only one here. The multiverse is large; the plaza is not always busy.</Empty>
          )}
          <div className="nearby-list">
            {nearby.map((player) => (
              <div key={player.name} className="nearby-row">
                <span className={`presence ${player.locationId === location.id ? 'here' : ''}`} />
                <div>
                  <strong>{player.name}</strong>
                  <small>
                    level {player.level} · power {player.power} · {player.locationName}
                  </small>
                </div>
                <div className="nearby-actions">
                  <button className="btn ghost small" onClick={() => navigate('social')}>
                    Profile
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Carried kit" kicker="quick access" className="span-2">
          {state.consumables.length === 0 && <Empty>No consumables. Visit a merchant in a town.</Empty>}
          <div className="quick-items">
            {state.consumables.map((item) => (
              <button
                key={item.id}
                className="quick-item"
                disabled={game.busy}
                onClick={() => game.act('/api/inventory/use', { itemId: item.id })}
              >
                <Glyph name="potion" size={18} />
                <span>
                  <strong>
                    {item.name} ×{item.qty}
                  </strong>
                  <small>
                    {item.effect?.heal ? `heals ${item.effect.heal}` : ''}
                    {item.effect?.energy ? `restores ${item.effect.energy} energy` : ''}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </Panel>
      </div>

      {state.inventory.items.length > 0 && (
        <Panel title="Recently carried" className="span-2">
          <div className="item-strip">
            {state.inventory.items.slice(0, 12).map((item) => (
              <ItemCard key={item.inventoryId} item={item} compact onClick={() => navigate('inventory')} />
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
