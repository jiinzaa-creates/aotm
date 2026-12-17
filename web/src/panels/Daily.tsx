import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, ConfirmDialog, Empty, Panel, formatCount } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { http } from '../api.ts';
import { localText, relativeText } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';
import './Daily.css';

interface DailyRung {
  day: number;
  gold: number;
  xp: number;
  cosmetic: boolean;
  done: boolean;
  upcoming: boolean;
}

interface DailyWelcome {
  daysAway: number;
  streakState: 'held' | 'paused' | 'reset';
  streakNote: string;
  bundle: { gold: number; xp: number } | null;
  claimed: boolean;
  since: string[];
  guild: string | null;
}

interface DailyView {
  serverNow: number;
  /** The next UTC midnight, when the next claim opens. */
  nextResetAt: number;
  day: number;
  streak: number;
  claimedToday: boolean;
  canClaim: boolean;
  today: { day: number; gold: number; xp: number; cosmetic: boolean };
  next: { day: number; gold: number; xp: number; cosmetic: boolean };
  cosmeticPreview: { id: string; name: string; slot: string; colors: [string, string] } | null;
  ladder: DailyRung[];
  graceAvailable: boolean;
  graceUsedDay: number | null;
  freezes: number;
  bankedDays: number;
  banked: { gold: number; xp: number } | null;
  welcome: DailyWelcome | null;
}

/**
 * The daily reward. The server decides the streak and the reward; this panel only
 * shows what it sent and asks for a claim. Nothing here sends a day number.
 */
export default function DailyPanel({ game }: PanelProps) {
  const [view, setView] = useState<DailyView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDaily, setConfirmDaily] = useState(false);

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

  const now = useServerNow();
  // The claim becomes claimable at the boundary, so the panel reloads itself.
  useResetRefresh([view?.nextResetAt], load);

  async function claim() {
    setBusy(true);
    try {
      await game.act('/api/daily/claim', {});
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function claimWelcome() {
    setBusy(true);
    try {
      await game.act('/api/daily/welcome', {});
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
        One claim a day. Your next claim opens at {localText(view.nextResetAt, now)} — midnight UTC, the shared clock
        every player resets on — {relativeText(view.nextResetAt, now)}. One missed day keeps your run on the grace
        day: the run pauses and you claim the same rung again, and that grace day does not bank. A streak freeze holds
        one longer gap of any length, and up to three unclaimed days bank for the next claim. With no grace day and no
        freeze, a longer gap starts the streak again at day one; rewards already claimed stay yours. Seven days or
        more since your last claim also offers a welcome bundle of three rewards at the rung you hold. Every reward
        is gold, experience or a cosmetic — nothing here makes a fight easier.
      </p>

      {view.welcome && (
        <section className={`daily-welcome ${view.welcome.claimed ? 'claimed' : ''}`}>
          <div className="daily-welcome-head">
            <div>
              <p className="kicker">while you were away</p>
              <strong>
                {view.welcome.daysAway} day{view.welcome.daysAway === 1 ? '' : 's'} since your last claim
              </strong>
              <p className="fineprint">
                {view.welcome.streakNote} The bundle pays three daily rewards at the rung you hold.
              </p>
            </div>
            {view.welcome.bundle ? (
              <button className="btn primary" disabled={busy || game.busy} onClick={() => void claimWelcome()}>
                Claim welcome bundle · {formatCount(view.welcome.bundle.gold)} gold +{' '}
                {formatCount(view.welcome.bundle.xp)} XP
              </button>
            ) : (
              <Chip color="var(--good)">✓ bundle taken</Chip>
            )}
          </div>
          <ul className="daily-welcome-list">
            <li>
              <span className="kicker">streak</span>{' '}
              {view.welcome.streakState === 'paused'
                ? 'paused on the grace day'
                : view.welcome.streakState === 'held'
                  ? 'held by a freeze'
                  : 'restarted at day one'}
            </li>
            {view.welcome.guild && (
              <li>
                <span className="kicker">guild</span> {view.welcome.guild}
              </li>
            )}
            <li>
              <span className="kicker">opened since</span>{' '}
              {view.welcome.since.length ? view.welcome.since.join(', ') : 'no new worlds yet'}
            </li>
          </ul>
        </section>
      )}

      <section className="daily-rules">
        <div className="daily-rule">
          <span className="kicker">grace day</span>
          <strong>{view.graceAvailable ? 'available' : 'used'}</strong>
          <small>
            {view.graceAvailable
              ? 'One missed day keeps the streak instead of resetting it. The claim pauses at the same rung, and that day does not bank.'
              : 'A grace day was spent in the last seven days. One comes back every week. With no grace day or freeze, a longer gap starts the run again at day one.'}
          </small>
        </div>
        <div className="daily-rule">
          <span className="kicker">streak freezes</span>
          <strong className="mono">{view.freezes} / 2</strong>
          <small>
            One is earned for each seven days in a row, up to two. Each freeze holds one gap of any length, then it is
            spent.
          </small>
        </div>
        <div className="daily-rule">
          <span className="kicker">banked days</span>
          <strong className="mono">{view.bankedDays}</strong>
          <small>
            {view.banked
              ? `${formatCount(view.banked.gold)} gold and ${formatCount(view.banked.xp)} XP pay on your next claim at the rung you hold.`
              : 'Up to three unclaimed days bank and pay on your next claim at that claim’s rung. A day covered by the grace day does not bank.'}
          </small>
        </div>
      </section>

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
          <button
            className="btn primary"
            disabled={busy || game.busy}
            onClick={() => (view.welcome?.bundle ? setConfirmDaily(true) : void claim())}
          >
            Claim day {view.today.day}
          </button>
        ) : (
          <Chip color="var(--good)">✓ claimed</Chip>
        )}
      </section>

      {view.canClaim && view.welcome?.bundle && (
        <p className="fineprint">
          A welcome bundle is waiting. Claim the bundle before today’s reward: claiming today’s reward first closes
          this return’s welcome offer.
        </p>
      )}

      <p className="fineprint">
        Next: day {view.next.day} pays {formatCount(view.next.gold)} gold and {formatCount(view.next.xp)} XP
        {view.next.cosmetic ? ', plus a cosmetic.' : '.'}
        {view.today.cosmetic && view.cosmeticPreview
          ? ` Day seven grants ${view.cosmeticPreview.name} — the cheapest cosmetic sold for gold that you do not own.`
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
        server: the cheapest cosmetic sold for gold that the account does not own. Once the account owns every cosmetic
        sold for gold, the cosmetic icon is absent and day seven pays gold and experience only. It is never a
        season-pass reward; the pass itself is free.
      </p>
      <ConfirmDialog
        open={confirmDaily}
        title="Claim today’s reward first?"
        confirmLabel="Claim day without bundle"
        cancelLabel="Go back"
        busy={busy}
        onClose={() => setConfirmDaily(false)}
        onConfirm={() => {
          setConfirmDaily(false);
          void claim();
        }}
      >
        You have a welcome bundle waiting: {view.welcome?.bundle ? formatCount(view.welcome.bundle.gold) : 0} gold and{' '}
        {view.welcome?.bundle ? formatCount(view.welcome.bundle.xp) : 0} XP. If you claim today’s reward first, this
        return’s welcome bundle closes without paying. Claim the welcome bundle first to get both.
      </ConfirmDialog>
    </Panel>
  );
}
