import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { http } from '../api.ts';
import { Chip, Empty, Panel } from '../ui.tsx';
import { resetText } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';
import type { BountyBoardView, BountyView } from '../types.ts';
import './Bounties.css';

function BountyCard({
  bounty,
  busy,
  now,
  onClaim,
}: {
  bounty: BountyView;
  busy: boolean;
  now: number;
  onClaim: (id: string) => void;
}) {
  return (
    <article className={`bounty-card tier-${bounty.tier} ${bounty.claimed ? 'is-claimed' : ''}`}>
      <header className="bounty-head">
        <span className="bounty-tier">{bounty.tierLabel}</span>
        <span className="bounty-level">target level {bounty.level}</span>
      </header>
      <h3>{bounty.title}</h3>
      <p className="bounty-flavour">{bounty.flavour}</p>
      <p className="bounty-target">
        {bounty.enemyName} · {bounty.worldName}
      </p>
      <div className="bounty-progress" aria-label={`${bounty.progress} of ${bounty.count} kills`}>
        <span className="bounty-meter">
          <i style={{ width: `${Math.max(0, Math.min(100, (bounty.progress / Math.max(1, bounty.count)) * 100))}%` }} />
        </span>
        <span className="bounty-count">
          {bounty.progress} / {bounty.count} kills
        </span>
      </div>
      <footer className="bounty-foot">
        <span className="bounty-reward">
          {bounty.gold} gold · {bounty.xp} XP
        </span>
        {bounty.claimed ? (
          <Chip color="var(--good)">claimed</Chip>
        ) : bounty.claimable ? (
          <button className="btn small primary" disabled={busy} onClick={() => onClaim(bounty.id)}>
            Claim
          </button>
        ) : (
          <span className="fineprint">{resetText(bounty.periodEndsAt, now)}</span>
        )}
      </footer>
    </article>
  );
}

export default function BountiesPanel({ game }: PanelProps) {
  const [board, setBoard] = useState<BountyBoardView | null>(null);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setBoard(await http<BountyBoardView>('/api/bounties'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The bounty board did not answer.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, game.state?.character.id]);

  const now = useServerNow();
  // A new slate arrives at the boundary; the board reloads into it.
  useResetRefresh([board?.dailyEndsAt, board?.weeklyEndsAt], load);

  async function claim(id: string) {
    setBusy(id);
    try {
      const result = await game.act(`/api/bounties/${encodeURIComponent(id)}/claim`);
      const next = result?.board as BountyBoardView | undefined;
      if (next) setBoard(next);
      void game.refresh();
    } finally {
      setBusy('');
    }
  }

  const daily = board?.daily ?? [];
  const weekly = board?.weekly ?? [];
  const empty = !loading && !error && daily.length === 0 && weekly.length === 0;

  return (
    <div className="bounties-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">directed hunts · same board for everyone</p>
          <h1 className="display">The Bounty Board</h1>
          <p className="lede">
            Named targets in named worlds. Kill them where they stand; the board counts the kill and pays when the count
            is met. Nothing is posted by a player, and no hunt targets another character.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">waiting</span>
          <strong className={board && board.claimable > 0 ? 'bounty-ready' : ''}>{board?.claimable ?? 0}</strong>
          <span className="fineprint">finished hunt(s) to claim</span>
        </div>
      </header>

      {board && <p className="bounty-cue">{board.cue}</p>}

      {error && (
        <Empty
          action={
            <button className="btn small" onClick={() => void load()}>
              Try again
            </button>
          }
        >
          {error}
        </Empty>
      )}

      {!error && loading && !board && <Empty>Reading the bounty board…</Empty>}

      {!error && empty ? (
        <Empty>The board is empty this hour. Quiet hunts return with the next turn of the day.</Empty>
      ) : !error ? (
        <>
          <Panel
            title="Today"
            kicker={board ? resetText(board.dailyEndsAt, now) : 'loading'}
            actions={<span className="ps-count">{daily.length} hunt(s)</span>}
          >
            <div className="bounty-grid">
              {daily.map((bounty) => (
                <BountyCard key={bounty.id} bounty={bounty} busy={busy === bounty.id} now={now} onClaim={claim} />
              ))}
            </div>
          </Panel>

          <Panel
            title="This week"
            kicker={board ? resetText(board.weeklyEndsAt, now) : 'loading'}
            actions={<span className="ps-count">{weekly.length} hunt(s)</span>}
          >
            <div className="bounty-grid">
              {weekly.map((bounty) => (
                <BountyCard key={bounty.id} bounty={bounty} busy={busy === bounty.id} now={now} onClaim={claim} />
              ))}
            </div>
          </Panel>
        </>
      ) : null}

      <Panel title="How the board works" kicker="no accept step">
        <ul className="bounty-rules">
          <li>Kill the target in its own world. A kill anywhere else does not count.</li>
          <li>Every party member who took part in the kill gets the credit.</li>
          <li>Progress stops at the count; extra kills never carry into the next hunt.</li>
          <li>A finished hunt keeps its pay until the board turns over. Claim it before then.</li>
          <li>The pay is fixed and shown before the hunt: gold and experience, never gear.</li>
          <li>
            The daily board turns over at midnight UTC; the weekly board turns over Monday at midnight UTC. The
            countdowns above show those moments in your own time.
          </li>
        </ul>
      </Panel>
    </div>
  );
}
