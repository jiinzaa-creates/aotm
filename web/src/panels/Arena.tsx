import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import type { ArenaHistoryEntry, ArenaHistoryPage, ArenaLadderEntry, ArenaLadderPage, ArenaMatchView, ArenaView } from '../types.ts';
import {
  Bar,
  Chip,
  ConfirmDialog,
  Empty,
  FilterChips,
  Group,
  Panel,
  SearchInput,
  Segmented,
  SortSelect,
  timeAgo,
  useBooleanPref,
  useCollapse,
  useUiPref,
} from '../ui.tsx';
import { http } from '../api.ts';
import { actionForKey, isTypingTarget, keyAllowed } from '../keys.ts';
import { AvatarCard } from '../components/AvatarCard.tsx';
import { PrestigePips } from '../components/PrestigePips.tsx';
import { clockNow, localText, relativeText } from '../time.ts';
import { useResetRefresh } from '../useClock.ts';
import './gameplay.css';

const TACTICS: { id: 'aggressive' | 'balanced' | 'defensive'; label: string; note: string }[] = [
  { id: 'aggressive', label: 'Aggressive', note: 'Strongest art whenever it is ready; guards only when nearly dead.' },
  { id: 'balanced', label: 'Balanced', note: 'Attacks, drinks when wounded, guards when the health pool is low.' },
  { id: 'defensive', label: 'Defensive', note: 'Guards early, drinks at half health and answers with heavy blows.' },
];

type ArenaTab = 'find' | 'ladder' | 'history';
type HistoryFilter = 'all' | 'win' | 'loss' | 'expired';
type HistorySort = 'newest' | 'delta';

function countdown(deadline: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function ArenaPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const { onSocial } = game;
  const [arena, setArena] = useState<ArenaView | null>(null);
  const [settled, setSettled] = useState<ArenaMatchView | null>(null);
  const [tactics, setTactics] = useState<'aggressive' | 'balanced' | 'defensive'>('balanced');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  // Corrected by the last payload, so a wrong device clock cannot shorten a bout.
  const [now, setNow] = useState(clockNow);
  const [tab, setTab] = useUiPref<ArenaTab>('arena.tab', 'find');
  const [ladderQuery, setLadderQuery] = useState('');
  const [historyFilter, setHistoryFilter] = useUiPref<HistoryFilter>('arena.historyFilter', 'all');
  const [historySort, setHistorySort] = useUiPref<HistorySort>('arena.historySort', 'newest');
  const [forfeitOpen, setForfeitOpen] = useState(false);
  // Ranks and bouts older than the newest page, read by cursor as the player asks.
  const [olderLadder, setOlderLadder] = useState<ArenaLadderEntry[]>([]);
  const [loadingLadder, setLoadingLadder] = useState(false);
  const [ladderError, setLadderError] = useState('');
  const [ladderDone, setLadderDone] = useState(false);
  const [olderHistory, setOlderHistory] = useState<ArenaHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyDone, setHistoryDone] = useState(false);
  const potionGroups = useCollapse('arena.potions', { potions: true });
  const historyGroups = useCollapse('arena.history', { bouts: true });

  const load = useCallback(async () => {
    try {
      const data = await http<{ arena: ArenaView }>('/api/arena');
      setArena(data.arena);
      // A fresh view reloads the newest page and drops the older ones, so the
      // board never mixes a stale page with a fresh one.
      setOlderLadder([]);
      setLadderError('');
      setLadderDone(false);
      setOlderHistory([]);
      setHistoryError('');
      setHistoryDone(false);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the arena.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return onSocial((event) => {
      if (event.type !== 'arena') return;
      const finished = event.match as ArenaMatchView | undefined;
      if (finished && finished.status !== 'active' && (event.reason === 'finished' || event.reason === 'expired')) {
        setSettled(finished);
      }
      void load();
    });
  }, [load, onSocial]);

  useEffect(() => {
    if (arena?.defense) setTactics(arena.defense.tactics);
  }, [arena?.defense?.tactics]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(clockNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // The season closes at a fixed instant; the board reloads into the next one.
  useResetRefresh([arena?.seasonEndsAt], load);

  // Escape closes the bout summary. The key is read from the shared registry,
  // and it is a control key, so it works with single keys switched off.
  useEffect(() => {
    if (!settled) return;
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      if (actionForKey('arena', event.key) !== 'close-summary') return;
      event.preventDefault();
      setSettled(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settled]);

  async function run(key: string, path: string, body: unknown): Promise<Record<string, unknown> | null> {
    setPending(key);
    try {
      const result = await game.act(path, body);
      if (!result) return null;
      if (result.arena) setArena(result.arena as ArenaView);
      const match = result.match as ArenaMatchView | undefined;
      if (match && match.status !== 'active') {
        setSettled(match);
        await load();
      }
      return result;
    } finally {
      setPending('');
    }
  }

  const ladderAll = useMemo(() => {
    const seen = new Set<number>();
    return [...(arena?.ladder ?? []), ...olderLadder]
      .filter((entry) => {
        if (seen.has(entry.rank)) return false;
        seen.add(entry.rank);
        return true;
      })
      .sort((a, b) => a.rank - b.rank);
  }, [arena?.ladder, olderLadder]);
  const ladderTotal = arena?.ladderTotal ?? 0;

  const ladderRows = useMemo(() => {
    const needle = ladderQuery.trim().toLowerCase();
    if (!needle) return ladderAll;
    return ladderAll.filter(
      (entry) => entry.name.toLowerCase().includes(needle) || entry.bracket.toLowerCase().includes(needle),
    );
  }, [ladderAll, ladderQuery]);

  const historyAll = useMemo(() => {
    const seen = new Set<string>();
    return [...(arena?.history ?? []), ...olderHistory]
      .filter((entry) => {
        if (seen.has(entry.id)) return false;
        seen.add(entry.id);
        return true;
      })
      .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }, [arena?.history, olderHistory]);
  const historyTotal = arena?.historyTotal ?? 0;

  const historyRows = useMemo(() => {
    const rows = historyAll.filter((entry) => historyFilter === 'all' || entry.result === historyFilter);
    return historySort === 'delta'
      ? [...rows].sort((a, b) => b.ratingDelta - a.ratingDelta || b.at - a.at)
      : [...rows].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }, [historyAll, historyFilter, historySort]);

  /** Read the ranks below the last row on screen. */
  async function loadOlderLadder() {
    const last = ladderAll[ladderAll.length - 1];
    if (!last || loadingLadder) return;
    setLoadingLadder(true);
    setLadderError('');
    try {
      const page = await http<ArenaLadderPage>(`/api/arena/ladder?before=${encodeURIComponent(last.cursor)}`);
      if (page.ladder.length === 0) setLadderDone(true);
      setOlderLadder((rows) => {
        const seen = new Set([...(arena?.ladder ?? []), ...rows].map((row) => row.rank));
        return [...rows, ...page.ladder.filter((row) => !seen.has(row.rank))];
      });
    } catch (err) {
      setLadderError(err instanceof Error ? err.message : 'Could not read lower ranks.');
    } finally {
      setLoadingLadder(false);
    }
  }

  /** Read the bouts older than the last one on screen. */
  async function loadOlderHistory() {
    const last = historyAll[historyAll.length - 1];
    if (!last || loadingHistory) return;
    setLoadingHistory(true);
    setHistoryError('');
    try {
      const page = await http<ArenaHistoryPage>(
        `/api/arena/history?before=${encodeURIComponent(`${last.at}:${last.id}`)}`,
      );
      if (page.history.length === 0) setHistoryDone(true);
      setOlderHistory((rows) => {
        const seen = new Set([...(arena?.history ?? []), ...rows].map((row) => row.id));
        return [...rows, ...page.history.filter((row) => !seen.has(row.id))];
      });
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Could not read older bouts.');
    } finally {
      setLoadingHistory(false);
    }
  }

  if (loading && !arena) {
    return (
      <div className="party-panel">
        <Empty>Opening the arena…</Empty>
      </div>
    );
  }

  if (!arena) {
    return (
      <div className="party-panel">
        <p className="error-banner">{error || 'The arena did not answer.'}</p>
        <button className="btn" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const match = settled ?? arena.activeMatch;
  const potions = state.inventory.items.filter((item) => item.kind === 'consumable' && item.effect?.heal);
  const myRow = arena.standing && !ladderRows.some((entry) => entry.rank === arena.standing!.rank) ? arena.standing : null;
  // The player's own place stays on show whenever the list above does not hold it,
  // whether that is because it is below the page or because a search hid it.
  const pinnedRow = myRow ? (
    <div className="ladder ladder-pinned" aria-label="Your ladder row">
      <div className="ladder-row you">
        <span className="mono">{myRow.rank}</span>
        <span className="ladder-name">
          <AvatarCard avatar={myRow.avatar} size="sm" name={myRow.name} />
          <small>you · {myRow.bracket}</small>
        </span>
        <span className="mono">{myRow.rating}</span>
        <span className="mono">
          {myRow.wins}–{myRow.losses}
        </span>
      </div>
    </div>
  ) : null;
  const historyCounts: Record<HistoryFilter, number> = {
    all: historyAll.length,
    win: historyAll.filter((entry) => entry.result === 'win').length,
    loss: historyAll.filter((entry) => entry.result === 'loss').length,
    expired: historyAll.filter((entry) => entry.result === 'expired').length,
  };

  if (settled) {
    const won = settled.outcome === 'victory';
    return (
      <div className="party-panel">
        <header className="panel-headline">
          <div>
            <p className="kicker">the bout is decided</p>
            <h1 className="display">{won ? 'Victory' : settled.outcome === 'expired' ? 'Bout lapsed' : 'Defeat'}</h1>
            <p className="lede">{settled.note ?? 'The arena records the result.'}</p>
          </div>
          <div className="map-power">
            <span className="kicker">rating</span>
            <strong style={{ color: settled.ratingDelta >= 0 ? 'var(--good)' : 'var(--danger)' }}>
              {settled.ratingDelta >= 0 ? '+' : ''}
              {settled.ratingDelta}
            </strong>
            <span className="fineprint">round {settled.round}</span>
          </div>
        </header>
        <Panel title="The record" kicker={`${settled.mode} match`}>
          <div className="arena-log" role="log" aria-label="Match log">
            {settled.log.map((entry, index) => (
              <p key={index} className={`arena-log-line ${entry.kind}`}>
                {entry.text}
              </p>
            ))}
          </div>
          <div className="button-row">
            <button
              className="btn primary"
              disabled={Boolean(pending)}
              title="Challenge a fresh defense team. The arena does not offer a rematch against one named opponent."
              onClick={() => {
                setSettled(null);
                void run('async', '/api/arena/async', {});
              }}
            >
              Rematch
            </button>
            <button
              className="btn"
              onClick={() => {
                setSettled(null);
                setTab('history');
                void load();
              }}
            >
              Read your bouts
            </button>
            <button
              className="btn ghost"
              onClick={() => {
                setSettled(null);
                void load();
              }}
            >
              Back to the arena
            </button>
          </div>
        </Panel>
      </div>
    );
  }

  if (match && match.status === 'active') {
    const waiting = match.waiting || Boolean(arena.queue?.queued);
    const sortedAbilities = [...(match.you.abilities ?? [])].sort((a, b) => Number(b.ready) - Number(a.ready));
    return (
      <div className="party-panel">
        <ArenaHotkeys
          match={match}
          disabled={Boolean(pending)}
          onAction={(action) => void run(`hotkey:${action}`, '/api/arena/action', { matchId: match.id, action })}
        />
        <header className="panel-headline">
          <div>
            <p className="kicker">{match.mode === 'live' ? 'live bout' : 'defense challenge'}</p>
            <h1 className="display">
              {match.you.name} <span className="fineprint">vs</span> {match.opponent.name}
            </h1>
            <p className="lede">
              {match.mode === 'live'
                ? 'Both actions are hidden until the round resolves. If the timer runs out you guard; miss two rounds in a row and you forfeit the bout.'
                : `You are fighting ${match.opponent.name}'s stored defense. Their tactics decide its answers.`}
            </p>
          </div>
          <div className="map-power">
            <span className="kicker">
              round {match.round} · {countdown(match.deadline, now)} left
            </span>
            <strong>{match.you.rating}</strong>
            <span className="fineprint">opponent {match.opponentRating}</span>
          </div>
        </header>

        <div className="arena-duel">
          <div className="arena-fighter you">
            <div className="arena-fighter-head">
              <AvatarCard avatar={match.you.avatar} size="md" showTitles={false} name={match.you.name} />
              <PrestigePips count={match.you.prestige} pips={match.you.pips} />
              <small className="fineprint">rating {match.you.rating}</small>
            </div>
            <Bar value={match.you.hp} max={match.you.maxHp} color="var(--hp)" label="Health" />
            <Bar value={match.you.energy} max={match.you.maxEnergy} color="var(--energy)" thin label="Energy" />
            <Bar value={match.you.stamina} max={match.you.maxStamina} color="var(--stamina)" thin label="Stamina" />
            <div className="chips">
              {match.you.guard && <Chip color="var(--accent)">guarding</Chip>}
              {match.you.evade && <Chip color="var(--accent)">evading</Chip>}
              {match.you.statuses.map((status) => (
                <Chip key={status.id} color="#ff9ec4" title={status.description}>
                  {status.name} · {status.remaining}
                </Chip>
              ))}
            </div>
          </div>

          <div className="arena-versus">vs</div>

          <div className="arena-fighter them">
            <div className="arena-fighter-head">
              <AvatarCard avatar={match.opponent.avatar} size="md" showTitles={false} name={match.opponent.name} />
              <PrestigePips count={match.opponent.prestige} pips={match.opponent.pips} />
              <small className="fineprint">rating {match.opponentRating}</small>
            </div>
            <Bar value={match.opponent.hp} max={match.opponent.maxHp} color="var(--danger)" label="Health" />
            <Bar
              value={match.opponent.energy}
              max={match.opponent.maxEnergy}
              color="var(--energy)"
              thin
              label="Energy"
            />
            <Bar
              value={match.opponent.stamina}
              max={match.opponent.maxStamina}
              color="var(--stamina)"
              thin
              label="Stamina"
            />
            <div className="chips">
              {match.opponent.guard && <Chip color="var(--danger)">guarding</Chip>}
              {match.opponent.evade && <Chip color="var(--danger)">evading</Chip>}
              {match.opponent.statuses.map((status) => (
                <Chip key={status.id} color="#ff9ec4" title={status.description}>
                  {status.name} · {status.remaining}
                </Chip>
              ))}
            </div>
          </div>
        </div>

        <Panel title="Exchange" kicker={waiting ? 'waiting for the other fighter' : 'choose one action'}>
          {waiting && (
            <p className="fineprint">
              Your action is in. The round resolves when both fighters have chosen or the timer expires.
            </p>
          )}
          <div className="arena-actions">
            <button
              className="btn tiny primary"
              disabled={Boolean(pending) || waiting}
              onClick={() => void run('attack', '/api/arena/action', { matchId: match.id, action: 'attack' })}
            >
              Attack
            </button>
            <button
              className="btn tiny"
              disabled={Boolean(pending) || waiting}
              onClick={() => void run('heavy', '/api/arena/action', { matchId: match.id, action: 'heavy' })}
            >
              Heavy · 12 stamina
            </button>
            <button
              className="btn tiny"
              disabled={Boolean(pending) || waiting}
              onClick={() => void run('guard', '/api/arena/action', { matchId: match.id, action: 'guard' })}
            >
              Guard
            </button>
            <button
              className="btn tiny"
              disabled={Boolean(pending) || waiting}
              onClick={() => void run('evade', '/api/arena/action', { matchId: match.id, action: 'evade' })}
            >
              Evade
            </button>
            <button className="btn tiny ghost" disabled={Boolean(pending)} onClick={() => setForfeitOpen(true)}>
              Forfeit
            </button>
          </div>

          {sortedAbilities.length > 0 && (
            <div className="mt">
              <p className="kicker">arts · ready first</p>
              <div className="arena-abilities">
                {sortedAbilities.map((ability) => (
                  <button
                    key={ability.id}
                    className="btn tiny"
                    disabled={Boolean(pending) || waiting || !ability.ready}
                    title={`${ability.description}${ability.heal ? ` · heals ${ability.heal}` : ''}`}
                    onClick={() =>
                      void run(`ability:${ability.id}`, '/api/arena/action', {
                        matchId: match.id,
                        action: 'ability',
                        abilityId: ability.id,
                      })
                    }
                  >
                    {ability.name}
                    {ability.ready ? '' : ' · recovering'}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt">
            <Group
              label="Potions"
              count={potions.length}
              open={potionGroups.isOpen('potions')}
              onToggle={() => potionGroups.toggle('potions')}
            >
              {potions.length === 0 ? (
                <Empty>No healing draughts in your bag. Guard and evade instead.</Empty>
              ) : (
                <div className="arena-abilities arena-scroll">
                  {potions.map((potion) => {
                    const atFull = match.you.hp >= match.you.maxHp;
                    const missing = Math.max(0, match.you.maxHp - match.you.hp);
                    const heal = potion.effect?.heal ?? 0;
                    const toFull = heal > 0 ? Math.ceil(missing / heal) : 0;
                    return (
                      <button
                        key={potion.inventoryId}
                        className="btn tiny"
                        disabled={Boolean(pending) || waiting || atFull}
                        title={atFull ? 'Already at full health; the draught would be wasted.' : `${toFull} to full`}
                        onClick={() =>
                          void run(`item:${potion.inventoryId}`, '/api/arena/action', {
                            matchId: match.id,
                            action: 'item',
                            itemId: potion.inventoryId,
                          })
                        }
                      >
                        {potion.name} ×{potion.qty} · {atFull ? 'full health' : `heals ${Math.min(heal, missing)}`}
                      </button>
                    );
                  })}
                </div>
              )}
            </Group>
          </div>
        </Panel>

        <Panel title="Round log" kicker={match.logTotal && match.logTotal > match.log.length ? `showing the last ${match.log.length} of ${match.logTotal} entries` : `${match.log.length} entries`}>
          <div className="arena-log" role="log" aria-label="Round log">
            {match.log.map((entry, index) => (
              <p key={index} className={`arena-log-line ${entry.kind}`}>
                {entry.text}
              </p>
            ))}
          </div>
        </Panel>

        <ConfirmDialog
          open={forfeitOpen}
          title="Concede this bout?"
          confirmLabel="Concede"
          busy={Boolean(pending)}
          onClose={() => setForfeitOpen(false)}
          onConfirm={() => {
            setForfeitOpen(false);
            void run('forfeit', '/api/arena/forfeit', { matchId: match.id });
          }}
        >
          It counts as a loss and the rating moves as the server decides.
        </ConfirmDialog>
      </div>
    );
  }

  const percent = arena.nextBracket
    ? Math.min(
        100,
        Math.max(
          0,
          Math.round(
            ((arena.rating - arena.bracket.min) / Math.max(1, arena.nextBracket.min - arena.bracket.min)) * 100,
          ),
        ),
      )
    : 100;

  return (
    <div className="party-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">the proving ground</p>
          <h1 className="display">Arena</h1>
          <p className="lede">
            Challenge a stored defense team the moment you arrive, or wait in the live queue for a fighter who is here
            now. Ratings, brackets and rewards are seasonal; the server decides every result.
          </p>
          <p className="fineprint">
            Each season lasts 28 days. When the next season starts, your rating begins at 1000 plus 25% of how far
            above 1000 you finished, never below 100; wins, losses and rated bouts start again. Fighters with at least
            5 rated bouts who finish in the top 20% of that season's ranked ladder are paid gold automatically when
            they next open the Arena: 2,500 for first, 1,200 for second and third, 600 for the top 10%, and 300 for the
            rest of the top 20%.
          </p>
          <p className="fineprint">
            Against the same opponent pair, the first two rated bouts in a rolling 24 hours pay full rating and rewards,
            the next two pay 25% of each, and later bouts pay nothing and move no rating until the pair's window
            clears. A bout against a guildmate halves base match gold and experience and moves rating 75% as far. A
            defense team can move rating in at most 5 rated defenses per UTC day.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">{arena.seasonLabel}</span>
          <strong style={{ color: arena.bracket.color }}>{arena.rating}</strong>
          <span className="fineprint">
            {arena.bracket.label}
            {arena.rank ? ` · rank ${arena.rank}` : ''} · peak {arena.peak}
          </span>
        </div>
      </header>

      {error && <p className="error-banner">{error}</p>}

      {arena.seasonPayout && (
        <p className="error-banner" style={{ borderColor: 'var(--gold)' }}>
          {arena.seasonPayout.season} paid out: rank {arena.seasonPayout.rank} earned {arena.seasonPayout.gold} gold.
        </p>
      )}

      <div className="arena-strip">
        <div>
          <span className="kicker">record</span>
          <strong>
            {arena.wins}W · {arena.losses}L
          </strong>
          <span className="fineprint">
            {arena.streak > 0
              ? `${arena.streak} win streak`
              : arena.streak < 0
                ? `${-arena.streak} loss streak`
                : 'no streak'}
          </span>
        </div>
        <div>
          <span className="kicker">bracket progress</span>
          <Bar value={percent} max={100} color={arena.bracket.color} thin />
          <span className="fineprint">
            {arena.nextBracket
              ? `${arena.nextBracket.min - arena.rating} to ${arena.nextBracket.label}`
              : 'the top band'}
          </span>
        </div>
        <div>
          <span className="kicker">season ends</span>
          <strong>{localText(arena.seasonEndsAt, now)}</strong>
          <span className="fineprint">
            {relativeText(arena.seasonEndsAt, now, 'season ends', 'season ended')} · {arena.ratedMatches} rated bouts
          </span>
        </div>
      </div>

      <Segmented
        label="Arena sections"
        value={tab}
        onChange={setTab}
        options={[
          { id: 'find', label: 'Find a fight' },
          { id: 'ladder', label: 'Season ladder', count: ladderTotal },
          { id: 'history', label: 'Your bouts', count: historyTotal },
        ]}
      />

      {tab === 'find' && (
        <>
          <div className="social-columns">
            <Panel title="Find a fight" kicker={arena.queue ? 'in the queue' : 'ready'}>
              <div className="arena-entry">
                <span>
                  <span className="kicker">entry cost</span>
                  <strong>none — no gold is charged to enter</strong>
                </span>
                <span>
                  <span className="kicker">rated defenses today</span>
                  <strong className="mono">
                    {arena.defensesToday}/{arena.defenseCap}
                  </strong>
                </span>
                <span>
                  <span className="kicker">queue window</span>
                  <strong className="mono">
                    {arena.queue ? `±${arena.queue.window} rating while queued` : 'set by the server when you queue'}
                  </strong>
                </span>
              </div>
              <Empty>
                {arena.queue
                  ? `Waiting for an opponent within ±${arena.queue.window} rating. You can leave at any time.`
                  : 'A defense team is always available. Live queues pair the closest ratings first.'}
              </Empty>
              <div className="button-row">
                <button
                  className="btn primary"
                  disabled={Boolean(pending)}
                  onClick={() => void run('async', '/api/arena/async', {})}
                >
                  Challenge a defense
                </button>
                {arena.queue ? (
                  <button
                    className="btn ghost"
                    disabled={Boolean(pending)}
                    onClick={() => void run('queue', '/api/arena/queue/leave', {})}
                  >
                    Leave queue
                  </button>
                ) : (
                  <button
                    className="btn"
                    disabled={Boolean(pending)}
                    onClick={() => void run('queue', '/api/arena/queue', {})}
                  >
                    Join live queue
                  </button>
                )}
              </div>
              {arena.queue?.since && <p className="fineprint">Queued {timeAgo(arena.queue.since)}.</p>}
            </Panel>

            <Panel title="Defense team" kicker={arena.defense ? `v${arena.defense.version}` : 'not set'}>
              {arena.defense ? (
                <>
                  <p className="fineprint">
                    Power {arena.defense.power} · {arena.defense.abilities} arts · updated{' '}
                    {timeAgo(arena.defense.updatedAt)}
                  </p>
                  <p className="fineprint">
                    Rated defenses this UTC day: {arena.defensesToday}/{arena.defenseCap}. The count resets at
                    midnight UTC. Later defenses still fight, but do not move your rating.
                  </p>
                </>
              ) : (
                <Empty>
                  Set a defense team and other players can challenge you while you are offline. Your current gear and
                  arts are snapshotted on the server.
                </Empty>
              )}
              <label className="field">
                <span>Tactics</span>
                <select value={tactics} onChange={(event) => setTactics(event.target.value as typeof tactics)}>
                  {TACTICS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="fineprint">{TACTICS.find((option) => option.id === tactics)?.note}</p>
              <div className="button-row">
                <button
                  className="btn small"
                  disabled={Boolean(pending)}
                  onClick={() => void run('defense', '/api/arena/defense', { tactics })}
                >
                  Save tactics
                </button>
                <button
                  className="btn small primary"
                  disabled={Boolean(pending)}
                  onClick={() => void run('defense-refresh', '/api/arena/defense', { tactics, refresh: true })}
                >
                  Snapshot current gear
                </button>
              </div>
            </Panel>
          </div>
        </>
      )}

      {tab === 'ladder' && (
        <Panel
          title="Season ladder"
          kicker={
            ladderAll.length < ladderTotal
              ? `top ${ladderAll.length} of ${ladderTotal} ranked`
              : `${ladderTotal} ranked`
          }
          actions={
            <SearchInput
              value={ladderQuery}
              onChange={setLadderQuery}
              placeholder="find a fighter"
              label="Search the ladder"
            />
          }
        >
          {ladderTotal === 0 ? (
            <Empty>No rated bouts yet this season. The first challenge sets the tone.</Empty>
          ) : ladderRows.length === 0 ? (
            <>
              <Empty
                action={
                  <button className="btn small" onClick={() => setLadderQuery('')}>
                    Clear search
                  </button>
                }
              >
                Nobody on the ladder matches “{ladderQuery}”.
              </Empty>
              {pinnedRow}
            </>
          ) : (
            <>
              <div className="ladder">
                <div className="ladder-head">
                  <span>#</span>
                  <span>fighter</span>
                  <span>rating</span>
                  <span>record</span>
                </div>
                {ladderRows.map((entry) => (
                  <div
                    key={entry.rank}
                    className={`ladder-row ${entry.rank === arena.standing?.rank ? 'you' : ''}`}
                  >
                    <span className="mono">{entry.rank}</span>
                    <span className="ladder-name">
                      <AvatarCard avatar={entry.avatar} size="sm" name={entry.name} />
                      <small>{entry.bracket}</small>
                    </span>
                    <span className="mono">{entry.rating}</span>
                    <span className="mono">
                      {entry.wins}–{entry.losses}
                    </span>
                  </div>
                ))}
              </div>
              {pinnedRow}
              {!ladderDone && ladderAll.length < ladderTotal && (
                <div className="ladder-more">
                  <button
                    className="btn small ghost"
                    disabled={loadingLadder}
                    onClick={() => void loadOlderLadder()}
                  >
                    {loadingLadder
                      ? 'Loading lower ranks…'
                      : `Show lower ranks (${ladderTotal - ladderAll.length} more)`}
                  </button>
                  {ladderError && <p className="fineprint ladder-error">{ladderError}</p>}
                </div>
              )}
              <p className="fineprint ladder-note">
                {ladderAll.length < ladderTotal
                  ? `You are looking at the top ${ladderAll.length} of ${ladderTotal} ranked fighters, and your own row stays on show below the list. Ratings decide the order; an equal rating goes to the higher peak, and the last tie keeps a fixed place, so nobody moves between reads.`
                  : `That is every ranked fighter this season: ${ladderTotal} in all. Ratings decide the order; an equal rating goes to the higher peak, and the last tie keeps a fixed place, so nobody moves between reads.`}
              </p>
            </>
          )}
          {!arena.standing && (
            <p className="fineprint ladder-note">
              Fight one rated bout and your own rank appears here, even when it sits below the ranks on view.
            </p>
          )}
        </Panel>
      )}

      {tab === 'history' && (
        <Panel
          title="Your bouts"
          kicker={
            historyAll.length < historyTotal
              ? `${historyAll.length} of ${historyTotal} bouts`
              : `${historyTotal} bout${historyTotal === 1 ? '' : 's'}`
          }
        >
          <div className="ui-toolbar">
            <FilterChips
              label="Bout result"
              value={historyFilter}
              onChange={setHistoryFilter}
              options={[
                { id: 'all', label: 'All', count: historyCounts.all },
                { id: 'win', label: 'Wins', count: historyCounts.win },
                { id: 'loss', label: 'Losses', count: historyCounts.loss },
                { id: 'expired', label: 'Lapsed', count: historyCounts.expired },
              ]}
            />
            <SortSelect
              value={historySort}
              onChange={setHistorySort}
              options={[
                { id: 'newest', label: 'Newest' },
                { id: 'delta', label: 'Rating change' },
              ]}
            />
          </div>
          <Group
            label="Bouts"
            count={historyRows.length}
            open={historyGroups.isOpen('bouts')}
            onToggle={() => historyGroups.toggle('bouts')}
          >
            {historyTotal === 0 ? (
              <Empty
                action={
                  <>
                    <button className="btn small" onClick={() => setTab('find')}>
                      Find a fight
                    </button>
                    <button className="btn small ghost" onClick={() => navigate('world')}>
                      Train in the world
                    </button>
                  </>
                }
              >
                No bouts recorded yet. Challenge a defense team to begin.
              </Empty>
            ) : historyRows.length === 0 ? (
              <Empty
                action={
                  <button className="btn small" onClick={() => setHistoryFilter('all')}>
                    Show every bout
                  </button>
                }
              >
                No {historyFilter === 'expired' ? 'lapsed' : historyFilter} bouts yet.
              </Empty>
            ) : (
              <div className="arena-history">
                {historyRows.map((entry) => (
                  <div key={entry.id} className="arena-history-row">
                    <span className={`arena-result ${entry.result}`}>{entry.result}</span>
                    <span>{entry.opponentName}</span>
                    <span className="fineprint">
                      {entry.mode} · {timeAgo(entry.at)}
                      {entry.rated ? '' : ' · unrated'}
                    </span>
                    <span className="mono" style={{ color: entry.ratingDelta >= 0 ? 'var(--good)' : 'var(--danger)' }}>
                      {entry.ratingDelta >= 0 ? '+' : ''}
                      {entry.ratingDelta}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Group>
          {!historyDone && historyAll.length < historyTotal && (
            <div className="ladder-more">
              <button
                className="btn small ghost"
                disabled={loadingHistory}
                onClick={() => void loadOlderHistory()}
              >
                {loadingHistory
                  ? 'Loading older bouts…'
                  : `Show older bouts (${historyTotal - historyAll.length} more)`}
              </button>
              {historyError && <p className="fineprint ladder-error">{historyError}</p>}
            </div>
          )}
          {historyTotal > 0 && (
            <p className="fineprint ladder-note">
              {historyAll.length < historyTotal
                ? `You are looking at the newest ${historyAll.length} of ${historyTotal} bouts. Every finished bout is kept, so the rest is still here, and the filters and counts above cover only the bouts you have loaded.`
                : 'That is every finished bout you have fought. The order is fixed: newest first, and two bouts finished in the same moment keep a steady place.'}
            </p>
          )}
        </Panel>
      )}
    </div>
  );
}

/** Number keys pick the four basic moves during an active bout. */
function ArenaHotkeys({
  match,
  disabled,
  onAction,
}: {
  match: ArenaMatchView;
  disabled: boolean;
  onAction: (action: 'attack' | 'heavy' | 'guard' | 'evade') => void;
}) {
  const [singleKeys] = useBooleanPref('settings.singleKeys', true);
  useEffect(() => {
    if (!singleKeys) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || !keyAllowed(event.key, singleKeys)) return;
      const action = actionForKey('arena', event.key);
      if (action !== 'attack' && action !== 'heavy' && action !== 'guard' && action !== 'evade') return;
      if (disabled || match.waiting) return;
      event.preventDefault();
      onAction(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled, match.waiting, onAction, singleKeys]);
  return null;
}
