import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Bar,
  Chip,
  Empty,
  Group,
  Panel,
  Segmented,
  formatCount,
  timeAgo,
  useCollapse,
  useUiPref,
  type SegmentedOption,
} from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { http } from '../api.ts';
import './Achievements.css';

type CategoryId = 'quests' | 'dialogue' | 'combat' | 'exploration' | 'social' | 'collection';

interface AchievementRow {
  id: string;
  name: string;
  desc: string;
  icon: string;
  category: CategoryId;
  gold: number;
  title: string | null;
  rewards: { kind: string; label: string; amount: number }[];
  unlocked: boolean;
  unlockedAt: number | null;
  socialNeed: 'guild' | 'friend' | null;
  progress: { have: number; need: number };
}

interface AchievementsView {
  total: number;
  soloTotal: number;
  unlocked: number;
  goldEarned: number;
  categories: { id: CategoryId; label: string; description: string }[];
  list: AchievementRow[];
}

type Filter = 'all' | CategoryId | 'open' | 'done';

/**
 * The achievement list. Every row comes from the server with its own progress,
 * read from the data the check uses, so the panel never guesses and the client
 * never unlocks anything.
 */
export default function AchievementsPanel({ game, navigate }: PanelProps) {
  const [view, setView] = useState<AchievementsView | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useUiPref<Filter>('achievements.filter', 'all');
  const groups = useCollapse('achievements', { locked: true, done: true });

  const load = useCallback(async () => {
    try {
      setView(await http<AchievementsView>('/api/achievements'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The record is closed.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // An unlock arrives over the socket while this panel is open: re-read the list
  // so the new row is earned here too, not only in the toast.
  useEffect(
    () =>
      game.onSocial((event) => {
        if (event.type === 'achievement') void load();
      }),
    [game, load],
  );

  if (error) {
    return (
      <Panel title="Achievements" kicker="earned by playing">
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
      <Panel title="Achievements" kicker="earned by playing">
        <Empty>Reading the record…</Empty>
      </Panel>
    );
  }

  const open = view.list.filter((row) => !row.unlocked);
  const done = view.list.filter((row) => row.unlocked);

  const options: SegmentedOption<Filter>[] = [
    { id: 'all', label: 'All', count: view.total },
    { id: 'open', label: 'Open', count: open.length },
    { id: 'done', label: 'Earned', count: done.length },
    ...view.categories.map((category) => ({
      id: category.id as Filter,
      label: category.label,
      count: view.list.filter((row) => row.category === category.id).length,
    })),
  ];

  const matches = (row: AchievementRow) => {
    if (filter === 'all') return true;
    if (filter === 'open') return !row.unlocked;
    if (filter === 'done') return row.unlocked;
    return row.category === filter;
  };

  const shown = view.list.filter(matches);
  const shownOpen = shown.filter((row) => !row.unlocked);
  const shownDone = shown.filter((row) => row.unlocked);

  function row(entry: AchievementRow) {
    const { have, need } = entry.progress;
    const complete = have >= need;
    return (
      <div key={entry.id} className={`ach-row ${entry.unlocked ? 'done' : complete ? 'ready' : ''}`}>
        <span className={`ach-icon ${entry.unlocked ? 'lit' : ''}`} aria-hidden="true">
          <Glyph name={entry.icon} size={20} />
        </span>
        <div className="ach-meta">
          <strong>
            {entry.name}
            {entry.socialNeed && (
              <Chip color="var(--muted)">
                {entry.socialNeed === 'guild' ? 'needs a guild' : 'needs a friend'}
              </Chip>
            )}
            {entry.title && <Chip color="var(--gold)">{entry.title}</Chip>}
          </strong>
          <small>{entry.desc}</small>
          <Bar
            value={Math.min(have, need)}
            max={Math.max(1, need)}
            color={entry.unlocked ? 'var(--good)' : complete ? 'var(--gold)' : 'var(--accent)'}
            thin
            right={`${formatCount(Math.min(have, need))} / ${formatCount(need)}`}
          />
        </div>
        <div className="ach-reward">
          <Chip color="var(--gold)">{formatCount(entry.gold)} g</Chip>
          {entry.rewards.map((reward) => (
            <Chip key={reward.label} color={reward.kind === 'attribute_points' ? 'var(--good)' : 'var(--accent)'}>
              {reward.label}
            </Chip>
          ))}
          {entry.unlocked ? (
            <span className="fineprint">
              earned
              {entry.unlockedAt ? ` ${timeAgo(entry.unlockedAt)}` : ''}
            </span>
          ) : (
            <span className="fineprint">{complete ? 'waiting on the event' : 'not yet'}</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <Panel
      title="Achievements"
      kicker="earned by playing"
      actions={
        <Chip color="var(--gold)">
          {formatCount(view.unlocked)} / {formatCount(view.total)}
        </Chip>
      }
    >
      <p className="lede">
        {formatCount(view.total)} records of things you did. Each one pays gold once, some add a title to your sheet, and the hard ones
        also pay power or access: attribute points for the build, a skill point, half-price travel, an extra housing
        slot or a free ability. Every reward is paid once and every point lands in the same pool a level-up fills —
        never an item, never anything bought with money.
      </p>

      <Bar
        value={view.unlocked}
        max={Math.max(1, view.total)}
        color="var(--good)"
        thin
        label="earned"
        right={`${formatCount(view.unlocked)} / ${formatCount(view.total)}`}
      />
      <p className="fineprint">
        {formatCount(view.goldEarned)} gold earned from {formatCount(view.unlocked)} achievement
        {view.unlocked === 1 ? '' : 's'}. {formatCount(view.soloTotal)} of {formatCount(view.total)} records can be
        earned alone; {formatCount(view.total - view.soloTotal)} need another player.
      </p>

      <Segmented value={filter} onChange={setFilter} options={options} label="Achievement filter" />

      {shown.length === 0 && (
        <Empty
          action={
            <button className="btn tiny" onClick={() => setFilter('all')}>
              Show every achievement
            </button>
          }
        >
          {filter === 'done' ? 'Nothing earned yet. Every record is still open.' : 'Nothing in this filter.'}
        </Empty>
      )}

      {shownOpen.length > 0 && (
        <Group
          label="Open"
          count={shownOpen.length}
          open={groups.isOpen('locked')}
          onToggle={() => groups.toggle('locked')}
        >
          <div className="ach-list">{shownOpen.map(row)}</div>
        </Group>
      )}

      {shownDone.length > 0 && (
        <Group
          label="Earned"
          count={shownDone.length}
          open={groups.isOpen('done')}
          onToggle={() => groups.toggle('done')}
        >
          <div className="ach-list">{shownDone.map(row)}</div>
        </Group>
      )}

      <p className="fineprint" style={{ marginTop: 18 }}>
        Progress is read from what the game already records. A record that needs an event — a first win, a boss, a world
        boss — fills in the moment it happens. Visit the{' '}
        <button className="btn tiny ghost" onClick={() => navigate('daily')}>
          Daily
        </button>{' '}
        panel for today’s reward.
      </p>
    </Panel>
  );
}
