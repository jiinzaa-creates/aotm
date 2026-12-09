import { useCallback, useEffect, useState } from 'react';
import { useGame } from '../useGame.ts';
import type { PanelProps, TabId } from '../game-types.ts';
import type { Bootstrap, CombatRewards, GameState, MeResponse } from '../types.ts';
import { Bar, Chip, Modal, Sigil } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import ChatRoom from '../components/ChatRoom.tsx';
import ExplorePanel from '../panels/Explore.tsx';
import CombatStage from '../panels/Combat.tsx';
import CharacterPanel from '../panels/Character.tsx';
import InventoryPanel from '../panels/Inventory.tsx';
import AbilitiesPanel from '../panels/Abilities.tsx';
import QuestsPanel from '../panels/Quests.tsx';
import WorldMapPanel from '../panels/WorldMap.tsx';
import MarketPanel from '../panels/Market.tsx';
import CosmeticsPanel from '../panels/Cosmetics.tsx';
import PassPanel from '../panels/Pass.tsx';
import HousingPanel from '../panels/Housing.tsx';
import CrossBossPanel from '../panels/CrossBoss.tsx';
import FactionsPanel from '../panels/Factions.tsx';
import SocialPanel from '../panels/Social.tsx';
import PartyPanel from '../panels/Party.tsx';
import RaidsPanel from '../panels/Raids.tsx';
import GuildPanel from '../panels/Guild.tsx';
import ArenaPanel from '../panels/Arena.tsx';
import RankingsPanel from '../panels/Rankings.tsx';
import CodexPanel from '../panels/Codex.tsx';
import AdminPanel from '../panels/Admin.tsx';
import SettingsPanel from '../panels/Settings.tsx';

const NAV: { id: TabId; label: string; icon: string }[] = [
  { id: 'world', label: 'World', icon: 'world' },
  { id: 'character', label: 'Character', icon: 'aura' },
  { id: 'inventory', label: 'Inventory', icon: 'chest' },
  { id: 'abilities', label: 'Arts', icon: 'blade' },
  { id: 'quests', label: 'Quests', icon: 'book' },
  { id: 'map', label: 'Map', icon: 'orbit' },
  { id: 'market', label: 'Market', icon: 'tag' },
  { id: 'cosmetics', label: 'Cosmetics', icon: 'orb' },
  { id: 'pass', label: 'Pass', icon: 'light' },
  { id: 'housing', label: 'Housing', icon: 'chest' },
  { id: 'crossboss', label: 'Rifts', icon: 'orbit' },
  { id: 'factions', label: 'Factions', icon: 'ward' },
  { id: 'social', label: 'People', icon: 'mask' },
  { id: 'party', label: 'Party', icon: 'thread' },
  { id: 'raids', label: 'Raids', icon: 'ward' },
  { id: 'guild', label: 'Guild', icon: 'ward' },
  { id: 'arena', label: 'Arena', icon: 'blade' },
  { id: 'rankings', label: 'Rankings', icon: 'light' },
  { id: 'codex', label: 'Codex', icon: 'orb' },
  { id: 'admin', label: 'Admin', icon: 'gear' },
  { id: 'settings', label: 'Settings', icon: 'gear' },
];

export default function GameShell({
  initial,
  boot,
  me,
  onLogout,
  onSwitchCharacter,
}: {
  initial: GameState;
  boot: Bootstrap;
  me: MeResponse;
  onLogout: () => void;
  onSwitchCharacter: (next: MeResponse) => void;
}) {
  const game = useGame(initial);
  const [tab, setTab] = useState<TabId>('world');
  const [finished, setFinished] = useState<{ outcome: string; rewards: CombatRewards | null } | null>(null);

  const state = game.state!;
  const inCombat = Boolean(state.encounter);
  const navItems = NAV.filter((item) => item.id !== 'admin' || me.user.role === 'admin');

  useEffect(() => {
    document.documentElement.dataset.world = state.world.id;
  }, [state.world.id]);

  const onCombatFinished = useCallback((outcome: string, rewards: CombatRewards | null) => {
    setFinished({ outcome, rewards });
    if (outcome === 'victory') setTab('world');
  }, []);

  const panelProps: PanelProps = {
    game,
    boot,
    me,
    navigate: setTab,
    onLogout,
    onSwitchCharacter: () => onSwitchCharacter({ ...me, state: null }),
  };

  function renderPanel() {
    switch (tab) {
      case 'world':
        return <ExplorePanel {...panelProps} />;
      case 'character':
        return <CharacterPanel {...panelProps} />;
      case 'inventory':
        return <InventoryPanel {...panelProps} />;
      case 'abilities':
        return <AbilitiesPanel {...panelProps} />;
      case 'quests':
        return <QuestsPanel {...panelProps} />;
      case 'map':
        return <WorldMapPanel {...panelProps} />;
      case 'market':
        return <MarketPanel {...panelProps} />;
      case 'cosmetics':
        return <CosmeticsPanel {...panelProps} />;
      case 'pass':
        return <PassPanel {...panelProps} />;
      case 'housing':
        return <HousingPanel {...panelProps} />;
      case 'crossboss':
        return <CrossBossPanel {...panelProps} />;
      case 'factions':
        return <FactionsPanel {...panelProps} />;
      case 'social':
        return <SocialPanel {...panelProps} />;
      case 'party':
        return <PartyPanel {...panelProps} />;
      case 'raids':
        return <RaidsPanel {...panelProps} />;
      case 'guild':
        return <GuildPanel {...panelProps} />;
      case 'arena':
        return <ArenaPanel {...panelProps} />;
      case 'rankings':
        return <RankingsPanel {...panelProps} />;
      case 'codex':
        return <CodexPanel {...panelProps} />;
      case 'admin':
        return <AdminPanel {...panelProps} />;
      case 'settings':
        return <SettingsPanel {...panelProps} />;
      default:
        return <ExplorePanel {...panelProps} />;
    }
  }

  const questBadge = state.quests.counts.complete;
  const xpPercent = state.character.xpPercent;

  return (
    <div className={`game ${inCombat ? 'in-combat' : ''}`}>
      <header className="world-header">
        <div className="brand-mini">
          <span className="brand-mark" />
          <div>
            <p className="kicker">age of the multiverse</p>
            <strong>
              {state.world.name}
              <span className="crumb-sep">/</span>
              {state.location.name}
            </strong>
          </div>
        </div>

        <div className="header-vitals">
          <div className="header-bar">
            <Bar value={state.character.hp} max={state.character.maxHp} color="var(--hp)" thin label="HP" />
            <Bar value={state.character.energy} max={state.character.maxEnergy} color="var(--energy)" thin label="EN" />
            <Bar
              value={state.character.stamina}
              max={state.character.maxStamina}
              color="var(--stamina)"
              thin
              label="ST"
            />
          </div>
          <div className="header-xp">
            <span className="mono">L{state.character.level}</span>
            <Bar value={state.character.xp} max={state.character.xpNeeded} color="var(--accent)" thin />
            <span className="fineprint">{xpPercent}%</span>
          </div>
        </div>

        <div className="header-right">
          <div className="header-gold mono">
            <Glyph name="tag" size={14} /> {state.character.gold.toLocaleString()}
          </div>
          <div className={`socket-dot ${game.socketStatus}`} title={`Realtime: ${game.socketStatus}`} />
          <div className="header-count">
            <span className="mono">{state.onlineCount}</span>
            <span className="fineprint">online</span>
          </div>
          <button className="header-avatar" onClick={() => setTab('character')} title={state.character.name}>
            <Sigil icon="aura" size={34} color={state.character.speciesPalette[0]} />
            <span>{state.character.name}</span>
          </button>
        </div>
      </header>

      {state.events.length > 0 && (
        <div className="event-strip" role="status" aria-label="Live events">
          <span className="kicker">live now</span>
          {state.events.map((event) => (
            <span key={event.id} className={`event-pill ${event.kind}`} title={event.note || event.kindLabel}>
              <strong>{event.label}</strong>
              <span className="mono">×{event.multiplier}</span>
              <small>
                {event.worldName ?? 'all worlds'} ·{' '}
                {event.remainingMs >= 3_600_000
                  ? `${Math.floor(event.remainingMs / 3_600_000)}h left`
                  : `${Math.max(1, Math.round(event.remainingMs / 60_000))}m left`}
              </small>
            </span>
          ))}
        </div>
      )}

      <div className="game-body">
        <nav className="rail" aria-label="Sections">
          {navItems.map((item) => {
            const disabled = inCombat && item.id !== 'world';
            return (
              <button
                key={item.id}
                className={`rail-btn ${tab === item.id ? 'active' : ''} ${disabled ? 'disabled' : ''}`}
                onClick={() => !disabled && setTab(item.id)}
                disabled={disabled}
                title={disabled ? 'Finish the fight first' : item.label}
                aria-current={tab === item.id ? 'page' : undefined}
              >
                <Glyph name={item.icon} size={19} />
                <span>{item.label}</span>
                {item.id === 'quests' && questBadge > 0 && <i className="badge">{questBadge}</i>}
              </button>
            );
          })}
        </nav>

        <main className="stage">
          {inCombat ? <CombatStage game={game} onFinished={onCombatFinished} /> : renderPanel()}
        </main>

        <aside className="side">
          <section className="side-card">
            <div className="side-char">
              <Sigil icon="aura" size={42} color={state.character.speciesPalette[0]} />
              <div>
                <strong>{state.character.name}</strong>
                <small>
                  {state.character.speciesName} · {state.character.backgroundName}
                </small>
                <small className="mono">power {state.character.power}</small>
              </div>
            </div>
            <div className="side-bars">
              <Bar value={state.character.hp} max={state.character.maxHp} color="var(--hp)" thin label="health" />
              <Bar
                value={state.character.energy}
                max={state.character.maxEnergy}
                color="var(--energy)"
                thin
                label="energy"
              />
              <Bar
                value={state.character.stamina}
                max={state.character.maxStamina}
                color="var(--stamina)"
                thin
                label="stamina"
              />
            </div>
            {state.character.attributePoints > 0 && (
              <button className="btn small primary" onClick={() => setTab('character')}>
                {state.character.attributePoints} attribute point(s) unspent
              </button>
            )}
            {state.character.faction && (
              <p className="fineprint">
                {state.character.faction.name} · {state.character.faction.rankName}
              </p>
            )}
          </section>

          {state.worldBoss && !inCombat && (
            <section className="side-card worldboss-card">
              <p className="kicker">
                {state.worldBoss.kind === 'cross' ? 'cross-server boss active' : 'world boss active'}
              </p>
              <strong>{state.worldBoss.name}</strong>
              <Bar value={state.worldBoss.hp} max={state.worldBoss.maxHp} color="var(--danger)" thin />
              <div className="row-between">
                <span className="fineprint">
                  {state.worldBoss.contributors} fighters
                  {state.worldBoss.kind === 'cross' ? ` · ${state.worldBoss.worlds.length} worlds` : ''}
                </span>
                <button
                  className="btn tiny danger"
                  disabled={game.busy}
                  onClick={() => game.act('/api/combat/worldboss', {})}
                >
                  Join
                </button>
              </div>
            </section>
          )}

          <section className="side-card presence-card">
            <p className="kicker">
              {state.world.name} · {state.nearby.length} nearby
            </p>
            <div className="presence-list">
              {state.nearby.length === 0 && <p className="fineprint">Nobody else here right now.</p>}
              {state.nearby.slice(0, 8).map((player) => (
                <button key={player.name} className="presence-row" onClick={() => setTab('social')}>
                  <span className={`presence ${player.locationId === state.location.id ? 'here' : ''}`} />
                  <span>{player.name}</span>
                  <span className="mono">L{player.level}</span>
                </button>
              ))}
            </div>
          </section>

          <ChatRoom game={game} />
        </aside>
      </div>

      <div className="toasts" aria-live="polite">
        {game.toasts.map((toast) => (
          <button key={toast.id} className={`toast ${toast.kind}`} onClick={() => game.dismissToast(toast.id)}>
            {toast.text}
          </button>
        ))}
      </div>

      <Modal
        open={Boolean(finished)}
        onClose={() => setFinished(null)}
        title={
          finished?.outcome === 'victory' ? 'Victory' : finished?.outcome === 'defeat' ? 'You fell' : 'You escaped'
        }
      >
        {finished && (
          <div className="reward-modal">
            {finished.outcome === 'victory' && finished.rewards ? (
              <>
                <p className="lede">
                  {finished.rewards.bossDefeated
                    ? 'The world boss is down. Every contribution was counted; yours is in the ledger.'
                    : finished.rewards.partyRolls !== undefined
                      ? finished.rewards.partyRolls > 0
                        ? `The fight is over. ${finished.rewards.partyRolls} drop${finished.rewards.partyRolls > 1 ? 's' : ''} went to the party loot tray for the group to vote on.`
                        : 'The fight is over. Nothing dropped this time.'
                      : 'The fight is over. Loot is already in your bag.'}
                </p>
                <div className="reward-numbers">
                  <div>
                    <span className="kicker">experience</span>
                    <strong className="mono">+{finished.rewards.xp}</strong>
                  </div>
                  <div>
                    <span className="kicker">gold</span>
                    <strong className="mono gold">+{finished.rewards.gold}</strong>
                  </div>
                  {finished.rewards.levelUps > 0 && (
                    <div>
                      <span className="kicker">levels</span>
                      <strong className="mono">+{finished.rewards.levelUps}</strong>
                    </div>
                  )}
                </div>
                {finished.rewards.items.length > 0 && (
                  <ul className="reward-items">
                    {finished.rewards.items.map((item, index) => (
                      <li key={index}>
                        <Glyph name={item.icon ?? 'chest'} size={16} />
                        {item.name ?? item.templateId}
                        {item.qty && item.qty > 1 ? ` ×${item.qty}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
                {finished.rewards.titles.length > 0 && (
                  <div className="chips">
                    {finished.rewards.titles.map((title) => (
                      <Chip key={title} color="var(--gold)">
                        {title}
                      </Chip>
                    ))}
                  </div>
                )}
              </>
            ) : finished.outcome === 'defeat' ? (
              <p className="lede">
                You wake at the hub, lighter in gold and heavier in resolve. Nothing was lost that cannot be earned
                again.
              </p>
            ) : (
              <p className="lede">You broke away. The enemy is still there, and so is your pride.</p>
            )}
            <div className="button-row">
              <button className="btn primary" onClick={() => setFinished(null)}>
                Continue
              </button>
              <button
                className="btn ghost"
                onClick={() => {
                  setFinished(null);
                  setTab('inventory');
                }}
              >
                Check your bag
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
