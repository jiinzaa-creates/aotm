import { useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, FilterChips, Group, ItemCard, Panel, Sigil, useCollapse, useUiPref } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';

type ThreatId = 'all' | 'below' | 'even' | 'above';

const THREATS: { id: ThreatId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'below', label: 'Below you' },
  { id: 'even', label: 'At your level' },
  { id: 'above', label: 'Above you' },
];

interface DialogueNodeView {
  id: string;
  speaker: string;
  text: string;
  choices: { id: string; label: string }[];
}

const ROLE_LABEL: Record<string, string> = {
  trainer: 'trainer',
  merchant: 'merchant',
  quest: 'quest giver',
  questgiver: 'quest giver',
  healer: 'healer',
  guard: 'guard',
};

export default function ExplorePanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const [selectedNpc, setSelectedNpc] = useState<string | null>(null);
  const [talk, setTalk] = useState<{ npcId: string; dialogueId: string; node: DialogueNodeView } | null>(null);
  const [threat, setThreat] = useUiPref<ThreatId>('explore.threat', 'all');
  const [bagAll, setBagAll] = useUiPref<boolean>('explore.bagAll', false);
  const { isOpen, toggle } = useCollapse('explore', { heal: true, energy: true, recovery: true });
  const { location, world, character, worldBoss, nearby, dungeon } = state;
  const dungeonLocked = dungeon?.run?.status === 'active';
  const npc = location.npcs.find((n) => n.id === selectedNpc) ?? location.npcs[0];

  // Talk is server-authoritative: every step posts the choice, and the node in
  // the answer is the only node the panel shows. The current node lives on the
  // server, so a reload or a second Talk resumes where the character stood.
  const startTalk = async (personId: string) => {
    const result = await game.act('/api/dialogue/start', { npcId: personId });
    const node = result?.node as DialogueNodeView | undefined;
    if (!result || !node) return;
    setTalk({ npcId: personId, dialogueId: String(result.dialogueId), node });
  };
  const chooseLine = async (choiceId: string) => {
    if (!talk) return;
    const result = await game.act('/api/dialogue/choose', {
      dialogueId: talk.dialogueId,
      nodeId: talk.node.id,
      choiceId,
    });
    if (!result) return;
    // Asking the Oracle for the first step can bring a hidden card back. The
    // dialogue answer carries the signal; the card itself is read from state.
    if (result.reshown) void game.refresh();
    const questProgress = result.questProgress as
      | { questName: string; done: number; total: number }[]
      | undefined;
    if (questProgress?.length) {
      for (const entry of questProgress) game.toast(`Quest updated: ${entry.questName} (${entry.done}/${entry.total})`);
    }
    const node = result.node as DialogueNodeView | undefined;
    if (result.ended || !node) {
      setTalk(null);
      if (result.ended) void game.refresh();
      return;
    }
    setTalk({ ...talk, node });
  };

  const threatOf = (level: number): Exclude<ThreatId, 'all'> =>
    level < character.level - 1 ? 'below' : level > character.level + 1 ? 'above' : 'even';

  const threatCounts: Record<ThreatId, number> = { all: location.enemies.length, below: 0, even: 0, above: 0 };
  for (const enemy of location.enemies) threatCounts[threatOf(enemy.level)] += 1;

  const enemies = useMemo(() => {
    const bucket = (level: number) =>
      level < character.level - 1 ? 'below' : level > character.level + 1 ? 'above' : 'even';
    return location.enemies
      .filter((enemy) => threat === 'all' || bucket(enemy.level) === threat)
      .slice()
      .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  }, [location.enemies, threat, character.level]);

  const others = nearby.filter((player) => player.charId !== state.character.id);
  const hereOthers = others.filter((player) => player.locationId === location.id);

  const consumables = state.consumables;
  const healItems = consumables.filter((item) => item.effect?.heal && !item.effect.energy);
  const energyItems = consumables.filter((item) => item.effect?.energy && !item.effect?.heal);
  const bothItems = consumables.filter((item) => item.effect?.heal && item.effect?.energy);
  const otherItems = consumables.filter((item) => !item.effect?.heal && !item.effect?.energy);

  // One tap uses the right number: enough draughts to reach full, one tonic, or
  // one unit when there is nothing to recover. A full resource needs no click.
  const quickPlan = (item: (typeof consumables)[number]) => {
    const effect = item.effect ?? {};
    const missingHp = Math.max(0, character.maxHp - character.hp);
    const missingEnergy = Math.max(0, character.maxEnergy - character.energy);
    const missingStamina = Math.max(0, character.maxStamina - character.stamina);
    if (effect.heal && missingHp > 0) {
      return { qty: Math.min(item.qty, Math.ceil(missingHp / effect.heal)), stopAtFull: true, why: '' };
    }
    if (effect.energy && missingEnergy > 0) {
      return { qty: Math.min(item.qty, Math.ceil(missingEnergy / effect.energy)), stopAtFull: true, why: '' };
    }
    if (effect.stamina && missingStamina > 0) {
      return { qty: Math.min(item.qty, Math.ceil(missingStamina / effect.stamina)), stopAtFull: true, why: '' };
    }
    if (effect.xp) return { qty: 1, stopAtFull: false, why: '' };
    if (item.minLevel > character.level) {
      return { qty: 1, stopAtFull: true, why: `Requires level ${item.minLevel}` };
    }
    if (effect.cure) return { qty: 1, stopAtFull: true, why: 'Cures afflictions during a fight only' };
    if (effect.heal) return { qty: 1, stopAtFull: true, why: 'Already at full health' };
    if (effect.energy) return { qty: 1, stopAtFull: true, why: 'Energy is already full' };
    if (effect.stamina) return { qty: 1, stopAtFull: true, why: 'Stamina is already full' };
    return { qty: 1, stopAtFull: true, why: 'Nothing would change right now' };
  };
  const effectLine = (item: (typeof consumables)[number]): string => {
    const effect = item.effect ?? {};
    const bits: string[] = [];
    if (effect.heal) bits.push(`heals ${effect.heal}`);
    if (effect.energy) bits.push(`+${effect.energy} energy`);
    if (effect.stamina) bits.push(`+${effect.stamina} stamina`);
    if (effect.cure) bits.push('cures afflictions in a fight');
    if (effect.xp) bits.push(`+${effect.xp} XP`);
    return bits.join(' · ') || 'no listed effect';
  };
  const useQuick = (item: (typeof consumables)[number]) => {
    const plan = quickPlan(item);
    if (plan.why) return;
    void game.act('/api/inventory/use', { itemId: item.id, qty: plan.qty, stopAtFull: plan.stopAtFull });
  };

  const bag = state.inventory.items;
  const shownBag = bagAll ? bag : bag.slice(0, 12);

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
            World · {world.name} · tier {world.tier} · danger {location.danger}
          </p>
          <h1 className="display">{location.name}</h1>
          <p className="lede">{location.description}</p>
          <div className="chips">
            <Chip color={world.palette[0]}>{world.tagline}</Chip>
            <Chip>{location.kind}</Chip>
            {location.resting && <Chip color="var(--good)">safe to rest</Chip>}
            {world.hazards.map((hazard) => (
              <Chip key={hazard} color="#ff8a5c" title="Environmental hazard">
                {hazard}
              </Chip>
            ))}
          </div>
        </div>
        <div className="location-hero-side">
          <div className="hero-stat">
            <span className="kicker" title="Power counts your level, attributes, gear and mastery. World gates compare it to their number.">
              power rating
            </span>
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
        {dungeon && (
          <Panel title="Dungeon run" kicker={`${dungeon.totalRooms} rooms · tier ${dungeon.tier}`} className="span-2">
            <p>
              Mini-boss: <strong>{dungeon.miniBoss.name}</strong> (level {dungeon.miniBoss.level}).
            </p>
            <p className="fineprint">
              Clearing pays <strong>{dungeon.clearReward.gold} gold</strong> and <strong>{dungeon.clearReward.xp} experience</strong>{' '}
              once per run, through the normal reward paths. There is no entry fee and no cooldown.
            </p>
            {dungeon.run?.status === 'active' ? (
              <>
                <p>
                  <strong>
                    Room {Math.min(dungeon.run.roomIndex + 1, dungeon.totalRooms)} of {dungeon.totalRooms}
                  </strong>
                  {dungeon.run.currentRoom
                    ? ` · ${dungeon.run.currentRoom.name} (level ${dungeon.run.currentRoom.level}, ${dungeon.run.currentRoom.hp} health)`
                    : ''}
                </p>
                <p className="fineprint">
                  Exits are locked while the run is active. Abandoning loses run progress and costs nothing.
                </p>
                {!dungeon.run.inRoom && dungeon.run.currentRoom && (
                  <button
                    className="btn primary"
                    disabled={game.busy}
                    onClick={() => game.act('/api/dungeon/room', {})}
                  >
                    <Glyph name="blade" size={16} /> Enter room {dungeon.run.currentRoom.number}:{' '}
                    {dungeon.run.currentRoom.name}
                  </button>
                )}
                <button className="btn ghost" disabled={game.busy} onClick={() => game.act('/api/dungeon/abandon', {})}>
                  Abandon run
                </button>
              </>
            ) : (
              <>
                {dungeon.run && (
                  <p className="fineprint">
                    Last run: {dungeon.run.status}
                    {dungeon.run.status === 'cleared'
                      ? ` — completion bonus paid (${dungeon.run.reward.gold} gold, ${dungeon.run.reward.xp} experience)`
                      : ' — no bonus paid'}.
                  </p>
                )}
                <p className="fineprint">
                  Rooms: {dungeon.rooms.map((room) => `${room.name}${room.miniBoss ? ' (mini-boss)' : ''}`).join(' → ')}
                </p>
                <button
                  className="btn primary"
                  disabled={game.busy || !dungeon.canStart}
                  title={dungeon.issue ?? undefined}
                  onClick={() => game.act('/api/dungeon/start', {})}
                >
                  <Glyph name="blade" size={16} /> Start dungeon run
                </button>
                {dungeon.issue && <p className="fineprint">{dungeon.issue}</p>}
              </>
            )}
          </Panel>
        )}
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

          {location.fishingSpots?.map((spot) => {
            const tired = character.stamina < spot.stamina;
            return (
              <div key={spot.id} className="fishing-spot">
                <p className="kicker">Fishing · {spot.name}</p>
                <p className="fineprint">{spot.description}</p>
                <p className="fineprint">
                  {spot.stamina} stamina per cast, only while you stand at this spot. One server roll picks one result from
                  the exact odds below; an empty result still costs the stamina.
                </p>
                <div className="fishing-odds">
                  {spot.odds.map((odd) => (
                    <div key={odd.itemId ?? 'empty'} className={`fishing-odd${odd.itemId ? '' : ' is-empty'}`}>
                      <Glyph name={odd.icon} size={14} />
                      <span>{odd.name}</span>
                      <strong className="mono">{Math.round(odd.chance * 100)}%</strong>
                    </div>
                  ))}
                </div>
                <button
                  className="btn"
                  disabled={game.busy || tired}
                  title={
                    tired ? `Needs ${spot.stamina} stamina; you have ${character.stamina}` : undefined
                  }
                  onClick={() => game.act('/api/world/fish', { spotId: spot.id })}
                >
                  <Glyph name="fish" size={16} /> Cast line at {spot.name}
                  <small>
                    {tired
                      ? `Needs ${spot.stamina} stamina; you have ${character.stamina}`
                      : `${spot.stamina} stamina · one roll from the odds above`}
                  </small>
                </button>
                <p className="fineprint">
                  A catch goes to your bag and pays 1 fishing point, or 2 for a tier 3 or higher catch. Catches are
                  materials used by some alchemy and smithing recipes, or sold to merchants like other materials. Rank and
                  title are under Character.
                </p>
              </div>
            );
          })}
        </Panel>

        <Panel
          title="Bestiary"
          kicker={`${enemies.length} of ${location.enemies.length} species shown · you are level ${character.level}`}
        >
          <FilterChips
            label="Enemy threat"
            value={threat}
            onChange={setThreat}
            options={THREATS.map((option) => ({ ...option, count: threatCounts[option.id] }))}
          />
          {location.enemies.length === 0 && (
            <Empty>Nothing here wants to fight you. That is rarer than it sounds.</Empty>
          )}
          {location.enemies.length > 0 && enemies.length === 0 && (
            <Empty
              action={
                <button className="btn small" onClick={() => setThreat('all')}>
                  Show all enemies
                </button>
              }
            >
              No enemy here is {threat === 'above' ? 'above' : threat === 'below' ? 'below' : 'at'} your level.
            </Empty>
          )}
          <div className="enemy-list mt">
            {enemies.map((enemy) => (
              <div key={enemy.id} className="enemy-row">
                <Sigil icon={enemy.icon} size={38} color="var(--danger)" />
                <div className="enemy-meta">
                  <strong>{enemy.name}</strong>
                  <small>
                    level {enemy.level} · {enemy.archetype} · {enemy.hp} health
                  </small>
                </div>
                <Chip
                  color={
                    threatOf(enemy.level) === 'above'
                      ? 'var(--danger)'
                      : threatOf(enemy.level) === 'below'
                        ? 'var(--good)'
                        : 'var(--accent)'
                  }
                >
                  {threatOf(enemy.level) === 'above' ? 'above' : threatOf(enemy.level) === 'below' ? 'below' : 'even'}
                </Chip>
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
                <span className="fineprint">{ROLE_LABEL[person.role] ?? person.role}</span>
              </button>
            ))}
          </div>
          {npc && talk?.npcId === npc.id && (
            <div className="npc-card dialogue-view">
              <div className="chips">
                <Chip color="var(--accent)">{talk.node.speaker === 'player' ? character.name : npc.name}</Chip>
                <Chip>in conversation</Chip>
              </div>
              <p className="kicker mt">{npc.title}</p>
              <h3>{npc.name}</h3>
              <p className="dialogue-line">{talk.node.text}</p>
              <div className="dialogue-choices">
                {talk.node.choices.map((choice) => (
                  <button
                    key={choice.id}
                    className="btn small"
                    disabled={game.busy}
                    onClick={() => void chooseLine(choice.id)}
                  >
                    {choice.label}
                  </button>
                ))}
                {/* The tree ends on its own Leave line; this button only covers a
                    branch that offers no way out. */}
                {!talk.node.choices.some((choice) => choice.label === 'Leave') && (
                  <button className="btn ghost small" disabled={game.busy} onClick={() => setTalk(null)}>
                    Leave
                  </button>
                )}
              </div>
            </div>
          )}
          {npc && !(talk?.npcId === npc.id) && (
            <div className="npc-card">
              <div className="chips">
                <Chip color="var(--accent)">{ROLE_LABEL[npc.role] ?? npc.role}</Chip>
                {npc.quests.length > 0 && <Chip color="var(--gold)">{npc.quests.length} quest(s)</Chip>}
              </div>
              <p className="kicker mt">{npc.title}</p>
              <h3>{npc.name}</h3>
              <p className="npc-greeting">“{npc.greeting}”</p>
              <div className="button-row">
                {npc.dialogueId && (
                  <button className="btn small primary" disabled={game.busy} onClick={() => void startTalk(npc.id)}>
                    Talk
                  </button>
                )}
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
          kicker="exits first, then gates"
          actions={
            <button className="btn ghost small" onClick={() => navigate('map')}>
              Open map
            </button>
          }
        >
          <p className="fineprint">
            <strong>Travel companion:</strong>{' '}
            {state.travelCompanions.active
              ? `${state.travelCompanions.active.name} — ${state.travelCompanions.active.staminaDiscountPct}% less travel stamina after Wayfarer.`
              : 'none active. Unlock or switch one on the Character sheet.'}
          </p>
          <p className="fineprint">{state.travelCompanions.rule}</p>
          <div className="route-list">
            {location.exits.map((exit) => {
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
            {location.portals.map((portal) => {
              const short = portal.toll > character.gold;
              const tired = character.stamina < portal.staminaCost;
              return (
                <button
                  key={portal.id}
                  className={`route portal ${portal.locked ? 'locked' : ''}`}
                  disabled={game.busy || Boolean(portal.locked) || short || tired || dungeonLocked}
                  title={portal.flavor}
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
                    </small>
                  </span>
                  <span className="route-go">✦</span>
                </button>
              );
            })}
            {location.exits.length === 0 && location.portals.length === 0 && <Empty>No route leaves this place.</Empty>}
          </div>
        </Panel>

        <Panel
          title="Nearby"
          kicker={`${hereOthers.length} here · ${state.worldOnlineCount ?? state.onlineCount} in ${world.name}`}
          className="span-2"
        >
          {others.length === 0 && (
            <Empty>You are the only one here. The multiverse is large; the plaza is not always busy.</Empty>
          )}
          <div className="nearby-list">
            {others.map((player) => (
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

        <Panel
          title="Carried kit"
          kicker={`${consumables.length} consumable kind(s)`}
          className="span-2"
          actions={
            <button className="btn ghost small" onClick={() => navigate('inventory')}>
              Open Inventory
            </button>
          }
        >
          {consumables.length === 0 && <Empty>No consumables. Visit a merchant in a town.</Empty>}
          {[
            { id: 'recovery', label: 'Health and energy', items: bothItems },
            { id: 'heal', label: 'Health', items: healItems },
            { id: 'energy', label: 'Energy', items: energyItems },
          ].map((bucket) =>
            bucket.items.length === 0 ? null : (
              <Group
                key={bucket.id}
                label={bucket.label}
                count={bucket.items.length}
                open={isOpen(bucket.id)}
                onToggle={() => toggle(bucket.id)}
              >
                <div className="quick-items">
                  {bucket.items.map((item) => {
                    const plan = quickPlan(item);
                    return (
                      <button
                        key={item.id}
                        className="quick-item"
                        disabled={game.busy || Boolean(plan.why)}
                        title={plan.why || 'Use the amount that reaches full'}
                        onClick={() => useQuick(item)}
                      >
                        <Glyph name="potion" size={18} />
                        <span>
                          <strong>
                            {item.name} ×{item.qty}
                          </strong>
                          <small>
                            {effectLine(item)}
                            {plan.why ? ` · ${plan.why}` : plan.qty > 1 ? ` · one tap uses ${plan.qty}` : ''}
                          </small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Group>
            ),
          )}
          {otherItems.length > 0 && (
            <Group
              label="Other effects"
              count={otherItems.length}
              open={isOpen('other')}
              onToggle={() => toggle('other')}
            >
              <div className="quick-items">
                {otherItems.map((item) => {
                  const plan = quickPlan(item);
                  return (
                    <button
                      key={item.id}
                      className="quick-item"
                      disabled={game.busy || Boolean(plan.why)}
                      title={plan.why || 'Use one'}
                      onClick={() => useQuick(item)}
                    >
                      <Glyph name="potion" size={18} />
                      <span>
                        <strong>
                          {item.name} ×{item.qty}
                        </strong>
                        <small>
                          {effectLine(item)}
                          {plan.why ? ` · ${plan.why}` : ''}
                        </small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </Group>
          )}
        </Panel>
      </div>

      {bag.length > 0 && (
        <Panel
          title="In the bag"
          kicker={`${shownBag.length} of ${bag.length} items · newest last`}
          className="span-2"
          actions={
            bag.length > 12 ? (
              <button className="btn ghost small" onClick={() => setBagAll(!bagAll)}>
                {bagAll ? 'Show less' : `Show all ${bag.length}`}
              </button>
            ) : undefined
          }
        >
          <div className="item-strip">
            {shownBag.map((item) => (
              <ItemCard key={item.inventoryId} item={item} compact onClick={() => navigate('inventory')} />
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
