import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, Panel, formatCount } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { http } from '../api.ts';
import './Daily.css';

interface DailyRung {
  day: number;
  gold: number;
  xp: number;
  cosmetic: boolean;
  done: boolean;
  upcoming: boolean;
}

interface DailyView {
  day: number;
  streak: number;
  claimedToday: boolean;
  canClaim: boolean;
  today: { day: number; gold: number; xp: number; cosmetic: boolean };
  next: { day: number; gold: number; xp: number; cosmetic: boolean };
  cosmeticPreview: { id: string; name: string; slot: string; colors: [string, string] } | null;
  ladder: DailyRung[];
}

/**
 * The daily reward. The server decides the streak and the reward; this panel only
 * shows what it sent and asks for a claim. Nothing here sends a day number.
 */
export default function DailyPanel({ game }: PanelProps) {
  const [view, setView] = useState<DailyView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await http<DailyView>('/api/daily'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The daily ledger is dark.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function claim() {
    setBusy(true);
    try {
      await game.act('/api/daily/claim', {});
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <Panel title="Daily" kicker="come back tomorrow">
        <Empty
          action={
            <button className="btn tiny" onClick={() => void load()}>
              Try again
            </button>
          }
        >
          {error}
        </Empty>
      </Panel>
    );
  }

  if (!view) {
    return (
      <Panel title="Daily" kicker="come back tomorrow">
        <Empty>Reading today’s ledger…</Empty>
      </Panel>
    );
  }

  const streakLabel =
    view.streak === 0 ? 'no streak yet' : `${view.streak} day${view.streak === 1 ? '' : 's'} in a row`;

  return (
    <Panel
      title="Daily"
      kicker={streakLabel}
      actions={
        <Chip color={view.canClaim ? 'var(--gold)' : undefined}>
          {view.canClaim ? 'reward ready' : 'claimed today'}
        </Chip>
      }
    >
      <p className="lede">
        One claim a day, counted on the UTC clock. A missed day starts the ladder again at day one. Every reward is
        gold, experience or a cosmetic — nothing here makes a fight easier.
      </p>

      <section className="daily-today">
        <div>
          <p className="kicker">{view.claimedToday ? 'collected today' : 'today’s reward'}</p>
          <div className="daily-numbers">
            <span className="mono gold">+{formatCount(view.today.gold)} gold</span>
            <span className="mono">+{formatCount(view.today.xp)} XP</span>
            {view.today.cosmetic && (
              <span className="mono" title="One cosmetic the account does not own yet">
                + one cosmetic
              </span>
            )}
          </div>
        </div>
        {view.canClaim ? (
          <button className="btn primary" disabled={busy || game.busy} onClick={() => void claim()}>
            Claim day {Math.min(view.streak + 1, 7)}
          </button>
        ) : (
          <Chip color="var(--good)">✓ claimed</Chip>
        )}
      </section>

      <p className="fineprint">
        Next: day {view.next.day} pays {formatCount(view.next.gold)} gold and {formatCount(view.next.xp)} XP
        {view.next.cosmetic ? ', plus a cosmetic.' : '.'}
        {view.today.cosmetic && view.cosmeticPreview
          ? ` Day seven grants ${view.cosmeticPreview.name} — the cheapest store item you do not own.`
          : ''}
      </p>

      <div className="daily-ladder">
        {view.ladder.map((rung) => (
          <div
            key={rung.day}
            className={`daily-rung ${rung.done ? 'done' : ''} ${rung.upcoming ? 'upcoming' : ''}`}
            aria-current={rung.upcoming ? 'step' : undefined}
          >
            <span className="kicker">day {rung.day}</span>
            <strong className="mono">{formatCount(rung.gold)} g</strong>
            <small className="mono">{formatCount(rung.xp)} xp</small>
            {rung.cosmetic && (
              <span className="daily-cosmetic" title="Also grants one cosmetic">
                <Glyph name="moth" size={15} />
              </span>
            )}
            {rung.done && <Chip color="var(--good)">✓</Chip>}
            {rung.upcoming && <Chip color="var(--gold)">next</Chip>}
          </div>
        ))}
      </div>

      <Bar
        value={Math.min(view.streak, 7)}
        max={7}
        color="var(--gold)"
        thin
        label="streak"
        right={`${Math.min(view.streak, 7)} / 7`}
      />

      <p className="fineprint" style={{ marginTop: 18 }}>
        Day eight and later keep paying the day-seven reward while the streak holds. The cosmetic is chosen by the
        server: the cheapest store item the account does not own, never a season-pass reward.
      </p>
    </Panel>
  );
}
