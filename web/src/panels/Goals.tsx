import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, Group, Panel, formatCount, timeAgo, useCollapse } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { http } from '../api.ts';
import './Goals.css';

type Horizon = 'short' | 'medium' | 'long';

interface GoalRow {
  key: string;
  kind: string;
  name: string;
  desc: string;
  icon: string;
  horizon: Horizon;
  gold: number;
  title: string | null;
  needsGuild: boolean;
  progress: { have: number; need: number };
  pinned: boolean;
  completed: boolean;
  completedAt: number | null;
  suggested: boolean;
}

interface GoalsView {
  pinned: GoalRow[];
  short: GoalRow[];
  medium: GoalRow[];
  long: GoalRow[];
  suggested: GoalRow[];
  completed: GoalRow[];
  best: { label: string; value: string }[];
  counts: { pinned: number; max: number; completed: number; total: number; soloTotal: number };
  goldEarned: number;
}

const HORIZONS: { id: Horizon; label: string; note: string }[] = [
  { id: 'short', label: 'Short-term', note: 'A session or two.' },
  { id: 'medium', label: 'Medium-term', note: 'A week of steady play.' },
  { id: 'long', label: 'Long-term', note: 'The work of a season.' },
];

/**
 * The ambition board. Every number on this page is read from the server: the
 * panel sends a goal key and nothing else, so it cannot claim progress, finish a
 * goal or ask for a reward. Finishing one pays gold once, and a goal that names
 * an achievement unlocks that achievement through its own path.
 */
export default function GoalsPanel({ game, navigate }: PanelProps) {
  const [view, setView] = useState<GoalsView | null>(null);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const groups = useCollapse('goals', { short: true, medium: true, long: false, done: false });

  const load = useCallback(async () => {
    try {
      setView(await http<GoalsView>('/api/goals'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The board is closed.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A completed goal arrives over the socket; re-read so the row is finished
  // here too, not only in the toast.
  useEffect(
    () =>
      game.onSocial((event) => {
        if (event.type === 'goal') void load();
      }),
    [game, load],
  );

  async function toggle(entry: GoalRow) {
    setBusyKey(entry.key);
    try {
      await game.act(entry.pinned ? '/api/goals/unpin' : '/api/goals/pin', { goalKey: entry.key });
      await load();
    } finally {
      setBusyKey('');
    }
  }

  if (error) {
    return (
      <Panel title="Ambitions" kicker="your own board">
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
      <Panel title="Ambitions" kicker="your own board">
        <Empty>Reading your board…</Empty>
      </Panel>
    );
  }

  const full = view.counts.pinned >= view.counts.max;

  function action(entry: GoalRow) {
    if (entry.completed) return <Chip color="var(--good)">✓ done</Chip>;
    const busy = busyKey === entry.key || game.busy;
    if (entry.pinned) {
      return (
        <button className="btn tiny" disabled={busy} onClick={() => void toggle(entry)}>
          Unpin
        </button>
      );
    }
    return (
      <button
        className="btn tiny primary"
        disabled={busy || full}
        title={full ? 'Six goals are already pinned. Unpin one first.' : `Pin ${entry.name}`}
        onClick={() => void toggle(entry)}
      >
        Pin
      </button>
    );
  }

  function row(entry: GoalRow) {
    const { have, need } = entry.progress;
    const done = entry.completed || have >= need;
    return (
      <div key={entry.key} className={`goal-row ${entry.completed ? 'done' : ''} ${entry.pinned ? 'pinned' : ''}`}>
        <span className={`goal-icon ${entry.completed ? 'lit' : ''}`} aria-hidden="true">
          <Glyph name={entry.icon} size={19} />
        </span>
        <div className="goal-meta">
          <strong>
            {entry.name}
            {entry.pinned && !entry.completed && <span className="goal-pin">pinned</span>}
            {entry.needsGuild && <Chip color="var(--muted)">needs a guild</Chip>}
            {entry.title && <Chip color="var(--gold)">{entry.title}</Chip>}
          </strong>
          <small>{entry.desc}</small>
          <Bar
            value={Math.min(have, need)}
            max={Math.max(1, need)}
            color={entry.completed ? 'var(--good)' : done ? 'var(--gold)' : 'var(--accent)'}
            thin
            right={`${formatCount(Math.min(have, need))} / ${formatCount(need)}`}
          />
        </div>
        <div className="goal-side">
          <Chip color="var(--gold)">{formatCount(entry.gold)} g</Chip>
          {action(entry)}
        </div>
      </div>
    );
  }

  return (
    <Panel
      title="Ambitions"
      kicker="your own board"
      actions={
        <Chip color={view.counts.pinned > 0 ? 'var(--gold)' : undefined}>
          {view.counts.pinned} / {view.counts.max} pinned
        </Chip>
      }
    >
      <p className="lede">
        A board of your own: pin up to six goals and keep them in sight. Progress is read from what the game already
        records, so nothing here needs a second tracker. A finished goal pays gold once, and some add a title. None of
        them grants an item, an attribute point or anything bought with money.
      </p>

      <Bar
        value={view.counts.completed}
        max={Math.max(1, view.counts.total)}
        color="var(--good)"
        thin
        label="finished"
        right={`${formatCount(view.counts.completed)} / ${formatCount(view.counts.total)}`}
      />
      <p className="fineprint">
        {formatCount(view.goldEarned)} gold earned from {formatCount(view.counts.completed)} finished goal
        {view.counts.completed === 1 ? '' : 's'}. {formatCount(view.counts.soloTotal)} of{' '}
        {formatCount(view.counts.total)} goals can be finished alone;{' '}
        {formatCount(view.counts.total - view.counts.soloTotal)} need a guild.
      </p>

      {view.suggested.length > 0 && (
        <section className="goal-suggested">
          <p className="kicker">suggested for you</p>
          <div className="goal-list">{view.suggested.map(row)}</div>
          <p className="fineprint">
            Read from where you already are: the next quest in your chain, the nearest pass tier, the closest rank.
          </p>
        </section>
      )}

      {view.pinned.length === 0 && (
        <p className="fineprint goal-hint">
          Nothing pinned yet. A goal only pays when it is on your board, so pin the one you want to finish first.
        </p>
      )}

      {HORIZONS.map((horizon) => {
        const rows = view[horizon.id];
        return (
          <Group
            key={horizon.id}
            label={horizon.label}
            count={rows.length}
            open={groups.isOpen(horizon.id)}
            onToggle={() => groups.toggle(horizon.id)}
            right={<span className="fineprint">{horizon.note}</span>}
          >
            <div className="goal-list">{rows.map(row)}</div>
          </Group>
        );
      })}

      {view.completed.length > 0 && (
        <Group
          label="Completed"
          count={view.completed.length}
          open={groups.isOpen('done')}
          onToggle={() => groups.toggle('done')}
        >
          <div className="goal-list">
            {view.completed.map((entry) => (
              <div key={entry.key} className="goal-row done">
                <span className="goal-icon lit" aria-hidden="true">
                  <Glyph name={entry.icon} size={19} />
                </span>
                <div className="goal-meta">
                  <strong>
                    {entry.name}
                    {entry.title && <Chip color="var(--gold)">{entry.title}</Chip>}
                  </strong>
                  <small>{entry.desc}</small>
                </div>
                <div className="goal-side">
                  <Chip color="var(--gold)">{formatCount(entry.gold)} g</Chip>
                  <span className="fineprint">
                    {entry.completedAt
                      ? `${new Date(entry.completedAt).toLocaleDateString()} · ${timeAgo(entry.completedAt)}`
                      : 'done'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Group>
      )}

      <section className="goal-best">
        <p className="kicker">your best</p>
        <div className="goal-best-grid">
          {view.best.map((line) => (
            <div key={line.label}>
              <span className="fineprint">{line.label}</span>
              <strong className="mono">{line.value}</strong>
            </div>
          ))}
        </div>
      </section>

      <p className="fineprint" style={{ marginTop: 18 }}>
        Suggestions come from your own record and change as you play. Pinning never pays anything by itself; finishing
        does, once. Visit the{' '}
        <button className="btn tiny ghost" onClick={() => navigate('achievements')}>
          Achievements
        </button>{' '}
        panel to see the records a goal can unlock.
      </p>
    </Panel>
  );
}
