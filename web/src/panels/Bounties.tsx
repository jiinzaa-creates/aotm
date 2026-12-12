import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { http } from '../api.ts';
import { Chip, Empty, Panel } from '../ui.tsx';
import type { BountyBoardView, BountyView } from '../types.ts';
import './Bounties.css';

/** Plain words for a clock the server owns. */
function timeLeft(endsAt: number): string {
  const ms = Math.max(0, endsAt - Date.now());
  const hours = Math.ceil(ms / 3_600_000);
  if (hours <= 1) return 'resets within the hour';
  if (hours < 24) return `resets in ${hours} hours`;
  const days = Math.ceil(ms / 86_400_000);
  return days === 1 ? 'resets tomorrow' : `resets in ${days} days`;
}

function BountyCard({ bounty, busy, onClaim }: { bounty: BountyView; busy: boolean; onClaim: (id: string) => void }) {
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
          <i style={{ width: `${Math.min(100, Math.round((bounty.progress / bounty.count) * 100))}%` }} />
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
          <span className="fineprint">{timeLeft(bounty.periodEndsAt)}</span>
        )}
      </footer>
    </article>
  );
}

export default function BountiesPanel({ game }: PanelProps) {
  const [board, setBoard] = useState<BountyBoardView | null>(null);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setBoard(await http<BountyBoardView>('/api/bounties'));
    } catch {
      /* the panel keeps the last board it saw */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, game.state?.character.id]);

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
  const empty = !loading && daily.length === 0 && weekly.length === 0;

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

      {empty ? (
        <Empty>The board is empty this hour. Quiet hunts return with the next turn of the day.</Empty>
      ) : (
        <>
          <Panel
            title="Today"
            kicker={board ? timeLeft(board.dailyEndsAt) : 'loading'}
            actions={<span className="ps-count">{daily.length} hunt(s)</span>}
          >
            <div className="bounty-grid">
              {daily.map((bounty) => (
                <BountyCard key={bounty.id} bounty={bounty} busy={busy === bounty.id} onClaim={claim} />
              ))}
            </div>
          </Panel>

          <Panel
            title="This week"
            kicker={board ? timeLeft(board.weeklyEndsAt) : 'loading'}
            actions={<span className="ps-count">{weekly.length} hunt(s)</span>}
          >
            <div className="bounty-grid">
              {weekly.map((bounty) => (
                <BountyCard key={bounty.id} bounty={bounty} busy={busy === bounty.id} onClaim={claim} />
              ))}
            </div>
          </Panel>
        </>
      )}

      <Panel title="How the board works" kicker="no accept step">
        <ul className="bounty-rules">
          <li>Kill the target in its own world. A kill anywhere else does not count.</li>
          <li>Every party member who took part in the kill gets the credit.</li>
          <li>Progress stops at the count; extra kills never carry into the next hunt.</li>
          <li>A finished hunt keeps its pay until the board turns over. Claim it before then.</li>
          <li>The pay is fixed and shown before the hunt: gold and experience, never gear.</li>
        </ul>
      </Panel>
    </div>
  );
}
