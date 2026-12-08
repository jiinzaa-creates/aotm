import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import type { ArenaMatchView, ArenaView } from '../types.ts';
import { Bar, Chip, Empty, Panel, Sigil } from '../ui.tsx';
import { http, timeAgo } from '../api.ts';

const TACTICS: { id: 'aggressive' | 'balanced' | 'defensive'; label: string; note: string }[] = [
  { id: 'aggressive', label: 'Aggressive', note: 'Strongest art whenever it is ready; guards only when nearly dead.' },
  { id: 'balanced', label: 'Balanced', note: 'Attacks, drinks when wounded, guards when the health pool is low.' },
  { id: 'defensive', label: 'Defensive', note: 'Guards early, drinks at half health and answers with heavy blows.' },
];

function countdown(deadline: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function ArenaPanel({ game }: PanelProps) {
  const state = game.state!;
  const { onSocial } = game;
  const [arena, setArena] = useState<ArenaView | null>(null);
  const [settled, setSettled] = useState<ArenaMatchView | null>(null);
  const [tactics, setTactics] = useState<'aggressive' | 'balanced' | 'defensive'>('balanced');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      const data = await http<{ arena: ArenaView }>('/api/arena');
      setArena(data.arena);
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
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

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
          <div className="arena-log">
            {settled.log.map((entry, index) => (
              <p key={index} className={`arena-log-line ${entry.kind}`}>
                {entry.text}
              </p>
            ))}
          </div>
          <div className="button-row">
            <button
              className="btn primary"
              onClick={() => {
                setSettled(null);
                void load();
              }}
            >
              Return to the arena
            </button>
          </div>
        </Panel>
      </div>
    );
  }

  if (match && match.status === 'active') {
    const waiting = match.waiting || Boolean(arena.queue?.queued);
    return (
      <div className="party-panel">
        <header className="panel-headline">
          <div>
            <p className="kicker">{match.mode === 'live' ? 'live bout' : 'defense challenge'}</p>
            <h1 className="display">
              {match.you.name} <span className="fineprint">vs</span> {match.opponent.name}
            </h1>
            <p className="lede">
              {match.mode === 'live'
                ? 'Both actions are hidden until the round resolves. If the timer runs out you guard.'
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
              <Sigil icon="aura" size={38} color="var(--accent)" />
              <div>
                <strong>{match.you.name}</strong>
                <small>
                  level {match.you.level} · {match.you.rating}
                </small>
              </div>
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
              <Sigil icon="blade" size={38} color="var(--danger)" />
              <div>
                <strong>{match.opponent.name}</strong>
                <small>
                  level {match.opponent.level} · {match.opponentRating}
                </small>
              </div>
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
            <button
              className="btn tiny ghost"
              disabled={Boolean(pending)}
              onClick={() => {
                if (window.confirm('Concede this bout? It counts as a loss.')) {
                  void run('forfeit', '/api/arena/forfeit', { matchId: match.id });
                }
              }}
            >
              Forfeit
            </button>
          </div>

          {match.you.abilities && match.you.abilities.length > 0 && (
            <div className="mt">
              <p className="kicker">arts</p>
              <div className="arena-abilities">
                {match.you.abilities.map((ability) => (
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

          {potions.length > 0 && (
            <div className="mt">
              <p className="kicker">potions</p>
              <div className="arena-abilities">
                {potions.slice(0, 6).map((potion) => (
                  <button
                    key={potion.inventoryId}
                    className="btn tiny"
                    disabled={Boolean(pending) || waiting}
                    onClick={() =>
                      void run(`item:${potion.inventoryId}`, '/api/arena/action', {
                        matchId: match.id,
                        action: 'item',
                        itemId: potion.inventoryId,
                      })
                    }
                  >
                    {potion.name} ×{potion.qty} · +{potion.effect?.heal ?? 0}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Round log" kicker={`${match.log.length} entries`}>
          <div className="arena-log">
            {match.log.map((entry, index) => (
              <p key={index} className={`arena-log-line ${entry.kind}`}>
                {entry.text}
              </p>
            ))}
          </div>
        </Panel>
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
          <strong>{new Date(arena.seasonEndsAt).toLocaleDateString()}</strong>
          <span className="fineprint">{arena.ratedMatches} rated bouts</span>
        </div>
      </div>

      <div className="social-columns">
        <Panel title="Find a fight" kicker={arena.queue ? 'in the queue' : 'ready'}>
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
                Rated defenses today: {arena.defensesToday}/{arena.defenseCap}. Later defenses still fight, but do not
                move your rating.
              </p>
            </>
          ) : (
            <Empty>
              Set a defense team and other players can challenge you while you are offline. Your current gear and arts
              are snapshotted on the server.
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

      <div className="social-columns">
        <Panel title="Season ladder" kicker={`${arena.ladder.length} ranked`}>
          {arena.ladder.length === 0 ? (
            <Empty>No rated bouts yet this season. The first challenge sets the tone.</Empty>
          ) : (
            <div className="ladder">
              <div className="ladder-head">
                <span>#</span>
                <span>fighter</span>
                <span>rating</span>
                <span>record</span>
              </div>
              {arena.ladder.map((entry) => (
                <div
                  key={`${entry.rank}-${entry.name}`}
                  className={`ladder-row ${entry.name === state.character.name ? 'you' : ''}`}
                >
                  <span className="mono">{entry.rank}</span>
                  <span className="ladder-name">
                    {entry.name}
                    <small>{entry.bracket}</small>
                  </span>
                  <span className="mono">{entry.rating}</span>
                  <span className="mono">
                    {entry.wins}–{entry.losses}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Your bouts" kicker={`${arena.history.length} recent`}>
          {arena.history.length === 0 ? (
            <Empty>No bouts recorded yet. Challenge a defense team to begin.</Empty>
          ) : (
            <div className="arena-history">
              {arena.history.map((entry) => (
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
        </Panel>
      </div>
    </div>
  );
}
