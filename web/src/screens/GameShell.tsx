import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGame } from '../useGame.ts';
import type { PanelProps, TabId } from '../game-types.ts';
import type { AvatarView, Bootstrap, CombatRewards, GameState, MeResponse, UpcomingEventView } from '../types.ts';
import { http } from '../api.ts';
import { Bar, Chip, ConfirmDialog, Modal, useBooleanPref, useUiPref } from '../ui.tsx';
import { unsavedMessages } from '../unsaved.ts';
import { AvatarCard, selfAvatar } from '../components/AvatarCard.tsx';
import { clockNow, localText, relativeText, syncClock } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';
import { onlineCountText } from '../connection.ts';
import { playCue, unlockAudio } from '../sound.ts';
import { PrestigePips } from '../components/PrestigePips.tsx';
import { Glyph } from '../glyphs.tsx';
import ChatRoom from '../components/ChatRoom.tsx';
import FirstStepsCard from '../components/FirstStepsCard.tsx';
import TopNav, { type NavGroup, type NavItem } from '../components/TopNav.tsx';
import KeyHelp from '../components/KeyHelp.tsx';
import {
  CHORD_WINDOW_MS,
  actionForKey,
  isTypingTarget,
  keyAllowed,
  navTargetFor,
  panelSearchInput,
  pressChord,
} from '../keys.ts';
import ExplorePanel from '../panels/Explore.tsx';
import CombatStage, { type CombatFightInfo } from '../panels/Combat.tsx';
import CharacterPanel from '../panels/Character.tsx';
import InventoryPanel from '../panels/Inventory.tsx';
import AbilitiesPanel from '../panels/Abilities.tsx';
import QuestsPanel from '../panels/Quests.tsx';
import BountiesPanel from '../panels/Bounties.tsx';
import WorldMapPanel from '../panels/WorldMap.tsx';
import MarketPanel from '../panels/Market.tsx';
import TradePanel from '../panels/Trade.tsx';
import CosmeticsPanel from '../panels/Cosmetics.tsx';
import PassPanel from '../panels/Pass.tsx';
import DailyPanel from '../panels/Daily.tsx';
import AchievementsPanel from '../panels/Achievements.tsx';
import GoalsPanel from '../panels/Goals.tsx';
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
import NotesPanel from '../panels/Notes.tsx';
import AdminPanel from '../panels/Admin.tsx';
import SettingsPanel from '../panels/Settings.tsx';

/** Every tab sits in one named group, and every icon differs from its neighbours. */
const NAV_GROUPS: NavGroup[] = [
  {
    id: 'play',
    label: 'Play',
    items: [
      { id: 'world', label: 'World', icon: 'world' },
      { id: 'map', label: 'World Map', icon: 'orbit' },
      { id: 'quests', label: 'Quests', icon: 'book' },
      { id: 'bounties', label: 'Bounties', icon: 'scroll' },
      { id: 'crossboss', label: 'Rifts', icon: 'meteor' },
    ],
  },
  {
    id: 'character',
    label: 'Character',
    items: [
      { id: 'character', label: 'Character', icon: 'aura' },
      { id: 'inventory', label: 'Inventory', icon: 'chest' },
      { id: 'abilities', label: 'Abilities', icon: 'blade' },
      { id: 'cosmetics', label: 'Cosmetics', icon: 'moth' },
      { id: 'housing', label: 'Housing', icon: 'home' },
      { id: 'pass', label: 'Pass', icon: 'phial' },
      { id: 'daily', label: 'Daily', icon: 'light' },
      { id: 'achievements', label: 'Achievements', icon: 'crown' },
      { id: 'goals', label: 'Ambitions', icon: 'banner' },
    ],
  },
  {
    id: 'trade',
    label: 'Trade',
    items: [
      { id: 'market', label: 'Market', icon: 'coin' },
      { id: 'trade', label: 'Direct Trade', icon: 'tag' },
    ],
  },
  {
    id: 'social',
    label: 'Social',
    items: [
      { id: 'social', label: 'People', icon: 'mask' },
      { id: 'party', label: 'Party', icon: 'thread' },
      { id: 'guild', label: 'Guild', icon: 'tower' },
      { id: 'factions', label: 'Factions', icon: 'banner' },
    ],
  },
  {
    id: 'compete',
    label: 'Compete',
    items: [
      { id: 'arena', label: 'Arena', icon: 'swords' },
      { id: 'rankings', label: 'Rankings', icon: 'crown' },
      { id: 'raids', label: 'Raids', icon: 'step' },
    ],
  },
  {
    id: 'system',
    label: 'System',
    items: [
      { id: 'codex', label: 'Codex', icon: 'scroll' },
      { id: 'notes', label: "What's New", icon: 'book' },
      { id: 'settings', label: 'Settings', icon: 'gear' },
      { id: 'admin', label: 'Admin', icon: 'wrench' },
    ],
  },
];

/** The side rail shows one group of secondary content at a time. */
type SideTab = 'you' | 'world' | 'chat';

/** One line for a system a new character has not touched yet. */
const PANEL_HINTS: Partial<Record<TabId, string>> = {
  market: 'Market: buy gear from other players, or list what you do not need. Start by opening one listing.',
  guild: 'Guild: a shared bank and weekly work with other players. Start by browsing a guild that is recruiting.',
  arena: 'Arena: fight another player’s defence on your own turn. Start by reading the ladder.',
  housing: 'Housing: a room of your own with storage. Start by buying the cheapest room you can afford.',
  bounties: 'Bounties: short hunts that pay on a daily slate. Start by taking one that names a beast.',
  factions: 'Factions: pick a side for rank, vendors and war pay. Start by reading what each one offers.',
};

const NAV: NavItem[] = NAV_GROUPS.flatMap((group) => group.items);
const NAV_IDS = new Set<string>(NAV.map((item) => item.id));

function tabFromHash(): TabId | null {
  const id = window.location.hash.replace(/^#/, '').split(/[/?]/)[0];
  return id && NAV_IDS.has(id) ? (id as TabId) : null;
}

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

  // Audio is unlocked only from a real gesture, never on load. The listeners
  // stay for the whole session so a late first click still unlocks it.
  useEffect(() => {
    const unlock = () => {
      unlockAudio();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);
  const [tab, setTab] = useState<TabId>(() => tabFromHash() ?? 'world');
  const [pendingNav, setPendingNav] = useState<
    | { kind: 'tab'; target: TabId; messages: string[] }
    | { kind: 'side'; target: SideTab; messages: string[] }
    | null
  >(null);
  const firstTabRef = useRef(true);
  useEffect(() => {
    if (firstTabRef.current) {
      firstTabRef.current = false;
      return;
    }
    playCue('ui.tap');
  }, [tab]);
  const [finished, setFinished] = useState<{ outcome: string; rewards: CombatRewards | null } | null>(null);
  const [lastFight, setLastFight] = useState<CombatFightInfo | null>(null);
  const [pinnedQuestId] = useUiPref<string | null>('quests.pinned', null);
  // The right rail is one card with three tabs, so it never competes with the
  // main panel. The choice is remembered, and the summary stays the default.
  const [sideTab, setSideTab] = useUiPref<SideTab>('side.tab', 'you');
  const requestTab = useCallback(
    (next: TabId): boolean => {
      if (next === tab) return true;
      const messages = unsavedMessages('main');
      if (messages.length > 0) {
        setPendingNav({ kind: 'tab', target: next, messages });
        return false;
      }
      setTab(next);
      return true;
    },
    [tab],
  );
  const requestSideTab = useCallback(
    (next: SideTab): boolean => {
      if (next === sideTab) return true;
      const messages = unsavedMessages('side');
      if (messages.length > 0) {
        setPendingNav({ kind: 'side', target: next, messages });
        return false;
      }
      setSideTab(next);
      return true;
    },
    [setSideTab, sideTab],
  );
  const [chatSeen, setChatSeen] = useState(0);
  const firstSideTabSoundRef = useRef(true);
  useEffect(() => {
    if (firstSideTabSoundRef.current) {
      firstSideTabSoundRef.current = false;
      return;
    }
    playCue('ui.tap');
  }, [sideTab]);
  // The game state carries no avatar view, so the header and the rail read the
  // character's own profile once. The sigil stands in until the art arrives.
  const [ownAvatar, setOwnAvatar] = useState<AvatarView | null>(null);
  // The next 48 hours are a separate small read so the state payload stays lean.
  const [upcoming, setUpcoming] = useState<UpcomingEventView[]>([]);
  // One switch in Settings silences every single-character key in the game.
  const [singleKeys] = useBooleanPref('settings.singleKeys', true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [chordWaiting, setChordWaiting] = useState(false);

  const state = game.state!;
  const pinnedQuest = pinnedQuestId ? (state.quests.active.find((q) => q.id === pinnedQuestId) ?? null) : null;
  const inCombat = Boolean(state.encounter);
  const now = useServerNow();
  // A live event ends at a fixed instant; the strip reloads into the next one.
  useResetRefresh(
    state.events.map((event) => event.endsAt),
    () => void game.refresh(),
  );

  // A new look, a new worn item or a new screen refreshes the small portrait.
  const lookKey = `${state.character.gearScore}|${state.cosmetics.equipped.map((piece) => piece.id).join(',')}`;
  useEffect(() => {
    let cancelled = false;
    http<{ avatar: AvatarView }>(`/api/profile/${encodeURIComponent(state.character.name)}`)
      .then((data) => {
        if (!cancelled) setOwnAvatar(data.avatar);
      })
      .catch(() => {
        /* the sigil fallback stays */
      });
    return () => {
      cancelled = true;
    };
  }, [state.character.name, lookKey, tab]);
  const meAvatar = ownAvatar ?? selfAvatar(state.character, state.cosmetics.equipped);

  useEffect(() => {
    document.documentElement.dataset.world = state.world.id;
  }, [state.world.id]);

  const [upcomingTick, setUpcomingTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    http<{ upcoming: UpcomingEventView[]; serverNow?: number }>('/api/events/upcoming')
      .then((data) => {
        if (cancelled) return;
        syncClock(data.serverNow);
        // A failed refetch keeps the last good line; never replace with an empty
        // or wrong-day set.
        if (Array.isArray(data.upcoming)) setUpcoming(data.upcoming);
      })
      .catch(() => {
        /* the quiet line keeps its last good value */
      });
    return () => {
      cancelled = true;
    };
  }, [state.character.id, state.world.id, upcomingTick]);

  // Stay true across a long session: refetch at the UTC day boundary and when
  // the next fetched event starts, reusing the existing reset-refresh mechanism.
  const refreshUpcoming = useCallback(() => {
    setUpcomingTick((value) => value + 1);
    void game.refresh();
  }, [game]);
  const upcomingResetTargets = useMemo(() => {
    const at = clockNow();
    const nextMidnight = Date.UTC(
      new Date(at).getUTCFullYear(),
      new Date(at).getUTCMonth(),
      new Date(at).getUTCDate() + 1,
    );
    return [nextMidnight, ...upcoming.map((event) => event.startsAt)];
  }, [upcoming]);
  useResetRefresh(upcomingResetTargets, refreshUpcoming);

  // A message that lands while the chat tab is closed raises a dot, so activity
  // still signals without a permanent chat column.
  useEffect(() => {
    if (sideTab === 'chat') setChatSeen(game.chat.length);
  }, [sideTab, game.chat.length]);
  const chatUnread = sideTab === 'chat' ? 0 : Math.max(0, game.chat.length - chatSeen);

  // The address bar names the open panel, so a reload or a shared link lands there.
  useEffect(() => {
    if (window.location.hash !== `#${tab}`) window.history.replaceState(null, '', `#${tab}`);
  }, [tab]);

  // A new screen starts at its title. The header is sticky, so a kept scroll
  // offset would hide the panel heading under the bar.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [tab]);

  useEffect(() => {
    const onHash = () => {
      const next = tabFromHash();
      if (!next) return;
      if (!requestTab(next)) window.history.replaceState(null, '', `#${tab}`);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [requestTab, tab]);

  const badges: Partial<Record<TabId, number>> = {};
  if (state.quests.counts.complete > 0) badges.quests = state.quests.counts.complete;
  const unspent = state.character.attributePoints + state.character.skillPoints;
  if (unspent > 0) badges.character = unspent;
  // One reward is waiting today; the badge sits on the tab that claims it and the
  // character sheet says so in words.
  if (state.daily.canClaim) badges.daily = 1;
  // A finished hunt is a quiet count on the PLAY group, not a pop-up.
  if (state.bountyClaimable > 0) badges.bounties = state.bountyClaimable;
  // Letters wait for a player who is offline; the SOCIAL group carries the
  // server's unread count, so the People tab shows it without being open.
  // One badge for the People tab: unread letters plus unread notices, both
  // counted by the server.
  const socialWaiting = state.mailUnread + (state.noticesUnread ?? 0);
  if (socialWaiting > 0) badges.social = socialWaiting;
  // News is a quiet dot on its own tab, never an interruption.
  if ((state.notesUnread ?? 0) > 0) badges.notes = state.notesUnread;

  // One hint at most, and only for the panel on screen. The server already
  // dropped every hint this character dismissed or no longer needs.
  const panelHint = PANEL_HINTS[tab];
  const hintWaiting = state.panelHints.includes(tab);
  // A fight seals the other panels, so a key cannot open what a click cannot.
  const navClosed = useCallback((id: TabId) => inCombat && id !== 'world', [inCombat]);

  const navGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.id !== 'admin' || me.user.role === 'admin'),
  })).filter((group) => group.items.length > 0);

  const onCombatFinished = useCallback((outcome: string, rewards: CombatRewards | null, fight: CombatFightInfo) => {
    setFinished({ outcome, rewards });
    setLastFight(fight);
    if (outcome === 'victory') setTab('world');
  }, []);

  // The modal offers the same enemy at the same place. A wild enemy or a
  // location boss can be fought again; a world boss and a raid cannot.
  const fightAgain = Boolean(
    finished?.outcome === 'victory' &&
    lastFight &&
    (lastFight.kind === 'wild' || lastFight.kind === 'boss') &&
    lastFight.locationId === state.location.id,
  );
  const repeatFight = useCallback(() => {
    if (!lastFight) return;
    setFinished(null);
    if (lastFight.kind === 'wild') void game.act('/api/combat/start', { enemyId: lastFight.enemyId });
    else if (lastFight.kind === 'boss') void game.act('/api/combat/boss', {});
  }, [game, lastFight]);

  // The result dialog answers Esc and Enter through the shared registry. A
  // focused button already handles Enter itself; acting twice would start two
  // fights from one key press.
  useEffect(() => {
    if (!finished) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (isTypingTarget(target)) return;
      if (target && ['BUTTON', 'A'].includes(target.tagName)) return;
      const action = actionForKey('modal', event.key);
      if (action === 'close') {
        event.preventDefault();
        setFinished(null);
      } else if (action === 'again') {
        event.preventDefault();
        if (fightAgain) repeatFight();
        else setFinished(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finished, fightAgain, repeatFight]);

  // `?`, `/` and the g-chord: one listener for the whole game, one guard, and
  // the registry decides every key it answers. With the switch off nothing here
  // is registered at all, so a later panel cannot forget the rule.
  useEffect(() => {
    if (!singleKeys) return;
    let pendingAt: number | null = null;
    let timer = 0;
    const close = () => {
      pendingAt = null;
      window.clearTimeout(timer);
      setChordWaiting(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || !keyAllowed(event.key, singleKeys)) return;
      if (event.key === '?') {
        event.preventDefault();
        close();
        setHelpOpen((prev) => !prev);
        return;
      }
      if (event.key === '/') {
        // Nothing happens in a panel without a search box, and the key is not
        // swallowed there either, so the browser keeps its own use. The key is
        // stopped before the focus moves, or the `/` would land in the box.
        const input = panelSearchInput();
        if (!input) return;
        event.preventDefault();
        input.focus();
        close();
        return;
      }
      const step = pressChord(event.key, pendingAt, Date.now());
      if (step.pending) {
        event.preventDefault();
        pendingAt = Date.now();
        window.clearTimeout(timer);
        timer = window.setTimeout(close, CHORD_WINDOW_MS);
        setChordWaiting(true);
        return;
      }
      if (step.cancelled) close();
      if (!step.letter) return;
      event.preventDefault();
      close();
      const target = navTargetFor(step.letter);
      if (!target) return;
      if (navClosed(target)) {
        game.toast('Finish the fight first. The other panels open when it ends.', 'bad');
        return;
      }
            requestTab(target);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [game, navClosed, requestTab, singleKeys]);

  // Settings can open the same list for a player who cannot press `?`.
  useEffect(() => {
    const onHelp = () => setHelpOpen(true);
    window.addEventListener('aotm:keys-help', onHelp);
    return () => window.removeEventListener('aotm:keys-help', onHelp);
  }, []);

  const panelProps: PanelProps = {
    game,
    boot,
    me,
    navigate: requestTab,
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
      case 'bounties':
        return <BountiesPanel {...panelProps} />;
      case 'map':
        return <WorldMapPanel {...panelProps} />;
      case 'market':
        return <MarketPanel {...panelProps} />;
      case 'trade':
        return <TradePanel {...panelProps} />;
      case 'cosmetics':
        return <CosmeticsPanel {...panelProps} />;
      case 'pass':
        return <PassPanel {...panelProps} />;
      case 'daily':
        return <DailyPanel {...panelProps} />;
      case 'achievements':
        return <AchievementsPanel {...panelProps} />;
      case 'goals':
        return <GoalsPanel {...panelProps} />;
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
      case 'notes':
        return <NotesPanel {...panelProps} />;
      case 'admin':
        return <AdminPanel {...panelProps} />;
      case 'settings':
        return <SettingsPanel {...panelProps} />;
      default:
        return <ExplorePanel {...panelProps} />;
    }
  }

  const xpPercent = state.character.xpPercent;

  return (
    <div className={`game ${inCombat ? 'in-combat' : ''}`}>
      {game.connectionNotice && (
        <p className={`connection-strip ${game.socketStatus}`} role="status" aria-live="polite">
          <span className={`socket-dot ${game.socketStatus}`} aria-hidden="true" />
          {game.connectionNotice}
        </p>
      )}
      <div className="game-header">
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
              <Bar
                value={state.character.energy}
                max={state.character.maxEnergy}
                color="var(--energy)"
                thin
                label="EN"
              />
            </div>
          </div>

          <div className="header-right">
            <button
              className="btn tiny ghost header-keys"
              onClick={() => setHelpOpen(true)}
              title="Every keyboard shortcut (?)"
            >
              Keys
            </button>
            <span className="header-level mono" title={`Level ${state.character.level}`}>
              L{state.character.level}
            </span>
            <div className="header-gold mono" title="Gold">
              <Glyph name="coin" size={14} />
              <span className="sr-only">Gold: </span>
              {state.character.gold.toLocaleString()}
            </div>
            <button className="header-avatar" onClick={() => requestTab('character')} title={state.character.name}>
              <AvatarCard avatar={meAvatar} size="sm" />
            </button>
          </div>
        </header>

        <TopNav
          groups={navGroups}
          active={tab}
          badges={badges}
          isDisabled={(item) => navClosed(item.id)}
          onNavigate={requestTab}
        />
      </div>

      {(() => {
        // The shared clock decides which UTC day "tomorrow" is, not the device.
        const at = new Date(clockNow());
        const nextDay = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1);
        const tomorrow = upcoming.filter((event) => event.startsAt >= nextDay && event.startsAt < nextDay + 86_400_000);
        if (tomorrow.length === 0) return null;
        return (
          <p className="event-upcoming" aria-label="Tomorrow's world events">
            <span className="kicker">tomorrow</span>{' '}
            {tomorrow.map((event, index) => (
              <span key={event.id}>
                {index > 0 ? ' · ' : ''}
                <strong>{event.label}</strong> in {event.worldName ?? 'every world'} · ×{event.multiplier} {event.kindLabel}{' '}
                · {localText(event.startsAt, now)}
              </span>
            ))}
          </p>
        );
      })()}

      {chordWaiting && (
        <p className="chord-hint" role="status">
          Press a letter: g then the letter beside a panel opens it. Esc cancels.
        </p>
      )}

      {state.events.length > 0 && (
        <div className="event-strip" role="status" aria-label="Live events">
          <span className="kicker">live now</span>
          {state.events.map((event) => (
            <span key={event.id} className={`event-pill ${event.kind}`} title={event.note || event.kindLabel}>
              <strong>{event.label}</strong>
              <span className="mono">×{event.multiplier}</span>
              <small>
                {event.worldName ?? 'all worlds'} · {event.kindLabel} ·{' '}
                {relativeText(event.endsAt, now, 'ends', 'ending now')} · {localText(event.endsAt, now)}
              </small>
            </span>
          ))}
        </div>
      )}

      <div className="game-body">
        <main className="stage">
          {inCombat ? (
            <CombatStage game={game} onFinished={onCombatFinished} />
          ) : (
            <>
              {tab === 'world' && <FirstStepsCard game={game} navigate={requestTab} />}
              {panelHint && hintWaiting && (
                <div className="panel-hint" role="note">
                  <p>
                    <span className="kicker">new</span> {panelHint}
                  </p>
                  <button
                    className="btn ghost tiny"
                    onClick={() => void game.act('/api/firststeps/hint/dismiss', { id: tab })}
                  >
                    Got it
                  </button>
                </div>
              )}
              {renderPanel()}
            </>
          )}
        </main>

        <aside className="side" aria-label="Secondary panel">
          <div className="side-tabs" role="tablist" aria-label="Secondary panel">
            <button role="tab" aria-selected={sideTab === 'you'} className="side-tab" onClick={() => requestSideTab('you')}>
              You
            </button>
            <button
              role="tab"
              aria-selected={sideTab === 'world'}
              className="side-tab"
              onClick={() => requestSideTab('world')}
            >
              World
              {(Boolean(state.worldBoss) || pinnedQuest?.status === 'complete') && (
                <i className="side-dot side-dot-activity" aria-label="activity" />
              )}
            </button>
            <button
              role="tab"
              aria-selected={sideTab === 'chat'}
              className="side-tab"
              onClick={() => requestSideTab('chat')}
            >
              Chat
              {chatUnread > 0 && <i className="side-dot" aria-label={`${chatUnread} new message(s)`} />}
            </button>
          </div>

          {sideTab === 'you' && (
            <section className="side-card">
              <div className="side-char">
                <AvatarCard avatar={meAvatar} size="sm" />
                <div>
                  <small>
                    {state.character.speciesName} · {state.character.backgroundName}
                  </small>
                  <small className="mono">
                    power {state.character.power}
                    <PrestigePips count={state.character.prestige} pips={state.character.prestigeView.pips} />
                  </small>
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
              <Bar
                value={state.character.xp}
                max={state.character.xpNeeded}
                color="var(--accent)"
                thin
                label={`experience · ${xpPercent}%`}
                right={`${state.character.xp.toLocaleString()} / ${state.character.xpNeeded.toLocaleString()}`}
              />
              <p className="side-facts">
                <span className="mono">L{state.character.level}</span>
                <span className={`mono online-count ${game.socketStatus}`}>
                  {onlineCountText(game.socketStatus, game.online)}
                </span>
                <span className="mono">{state.nearby.length} nearby</span>
              </p>
              {state.character.attributePoints > 0 && (
                <button className="btn small primary" onClick={() => requestTab('character')}>
                  {state.character.attributePoints} attribute point(s) unspent
                </button>
              )}
              {state.character.faction && (
                <p className="fineprint">
                  {state.character.faction.name} · {state.character.faction.rankName}
                </p>
              )}
            </section>
          )}

          {sideTab === 'world' && (
            <>
              {pinnedQuest && !inCombat && (
                <section className={`side-card quest-tracker ${pinnedQuest.status === 'complete' ? 'ready' : ''}`}>
                  <div className="row-between">
                    <p className="kicker">pinned quest</p>
                    {pinnedQuest.status === 'complete' && <span className="tracker-flag">claim now</span>}
                  </div>
                  <strong>{pinnedQuest.name}</strong>
                  {pinnedQuest.objectives.map((objective) => (
                    <Bar
                      key={objective.id}
                      value={objective.done}
                      max={objective.count}
                      color={objective.done >= objective.count ? 'var(--good)' : 'var(--accent)'}
                      label={objective.text}
                      right={`${objective.done}/${objective.count}`}
                      thin
                    />
                  ))}
                  <button className="btn tiny" onClick={() => requestTab('quests')}>
                    {pinnedQuest.status === 'complete' ? 'Open quests to claim' : 'Open quests'}
                  </button>
                </section>
              )}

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
                  {state.nearby.slice(0, 8).map((player) => {
                    const here = player.locationId === state.location.id;
                    return (
                      <button key={player.name} className="presence-row" onClick={() => requestTab('social')}>
                        <span className={`presence ${here ? 'here' : ''}`} aria-hidden="true" />
                        <span>{player.name}</span>
                        <span className="presence-where mono">{here ? 'here' : player.locationName}</span>
                        <span className="mono">L{player.level}</span>
                      </button>
                    );
                  })}
                </div>
                <button className="btn tiny ghost" onClick={() => requestTab('social')}>
                  {state.nearby.length > 8 ? `See all ${state.nearby.length} in People` : 'Open People'}
                </button>
              </section>
            </>
          )}

          {sideTab === 'chat' && <ChatRoom game={game} />}
        </aside>
      </div>

      <div className="toasts" aria-live="polite">
        {game.toasts.map((toast) => (
          <button key={toast.id} className={`toast ${toast.kind}`} onClick={() => game.dismissToast(toast.id)}>
            {toast.text}
          </button>
        ))}
      </div>

      <KeyHelp open={helpOpen} onClose={() => setHelpOpen(false)} />

      <ConfirmDialog
        open={Boolean(pendingNav)}
        title="Leave without finishing?"
        confirmLabel="Discard and leave"
        onClose={() => {
          if (pendingNav?.kind === 'tab') window.history.replaceState(null, '', `#${tab}`);
          setPendingNav(null);
        }}
        onConfirm={() => {
          const target = pendingNav;
          setPendingNav(null);
          if (!target) return;
          if (target.kind === 'tab') setTab(target.target);
          else setSideTab(target.target);
        }}
      >
        <div>
          {pendingNav?.messages.map((message) => (
            <p key={message}>{message}</p>
          ))}
          <p className="fineprint">Staying keeps everything you typed.</p>
        </div>
      </ConfirmDialog>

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
              {fightAgain && (
                <button className="btn primary" onClick={repeatFight} title="Fight the same enemy here (Enter)">
                  Fight again
                  <small>Enter</small>
                </button>
              )}
              <button className={fightAgain ? 'btn' : 'btn primary'} onClick={() => setFinished(null)}>
                Continue
                <small>Esc</small>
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
