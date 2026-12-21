import { useMemo } from 'react';
import type { PanelProps } from '../game-types.ts';
import type { RaidView } from '../types.ts';
import { localText, relativeText, resetText } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';
import {
  Chip,
  Empty,
  FilterChips,
  Panel,
  SearchInput,
  Segmented,
  Sigil,
  SortSelect,
  Toolbar,
  makeMatcher,
  useUiPref,
  type SegmentedOption,
} from '../ui.tsx';
import './social-kit.css';

type StatusFilter = 'all' | 'open' | 'blocked' | 'cleared';
type NeedFilter = 'all' | 'level' | 'power' | 'party';
type RaidSort = 'name' | 'level' | 'party' | 'reset';

const STATUS_LABELS: [StatusFilter, string][] = [
  ['all', 'All'],
  ['open', 'Open'],
  ['blocked', 'Locked'],
  ['cleared', 'Cleared'],
];

const SORTS: { id: RaidSort; label: string }[] = [
  { id: 'name', label: 'Name' },
  { id: 'level', label: 'Minimum level' },
  { id: 'party', label: 'Party size' },
  { id: 'reset', label: 'Next reset' },
];

function raidState(raid: RaidView): Exclude<StatusFilter, 'all'> {
  if (raid.locked) return 'cleared';
  return raid.canEnter ? 'open' : 'blocked';
}

function meetsParty(raid: RaidView): boolean {
  return Boolean(raid.party && raid.party.size >= raid.partySize && raid.party.atLocation >= raid.partySize);
}

function RaidCard({
  raid,
  game,
  navigate,
  level,
  power,
  now,
}: {
  raid: RaidView;
  game: PanelProps['game'];
  navigate: PanelProps['navigate'];
  level: number;
  power: number;
  now: number;
}) {
  const state = raidState(raid);
  const partyHere = raid.party?.atLocation ?? 0;
  const partySize = raid.party?.size ?? 0;
  return (
    <article className={`ability-card raid-card ${raid.locked ? 'locked' : ''}`}>
      <div className="ability-card-head">
        <Sigil icon="step" size={28} color={raid.locked ? 'var(--muted)' : 'var(--gold)'} />
        <div>
          <h3>{raid.name}</h3>
          <small>
            {raid.worldName} · {raid.locationName}
          </small>
        </div>
        <Chip color={state === 'cleared' ? 'var(--muted)' : state === 'open' ? 'var(--good)' : 'var(--stamina)'}>
          {state === 'cleared' ? 'cleared' : state === 'open' ? 'open' : 'locked'}
        </Chip>
      </div>
      <p className="ability-desc">{raid.description}</p>

      <div className="ps-req">
        <Chip color={level >= raid.minLevel ? 'var(--good)' : 'var(--danger)'}>
          level {level} / {raid.minLevel} needed
        </Chip>
        <Chip color={power >= raid.minPower ? 'var(--good)' : 'var(--danger)'}>
          power {power} / {raid.minPower} needed
        </Chip>
        <Chip color={meetsParty(raid) ? 'var(--good)' : 'var(--stamina)'}>
          {partyHere} of {raid.partySize} at the door
          {partySize > partyHere ? ` · ${partySize} in party` : ''}
        </Chip>
        <Chip color="var(--danger)">boss lv {raid.boss.level}</Chip>
      </div>

      <div className="raid-boss-line">
        <span className="kicker">boss</span>
        <strong>{raid.boss.name}</strong>
        <span className="fineprint mono">{raid.boss.hp.toLocaleString()} hp</span>
      </div>
      <div className="raid-mechanics">
        <p className="kicker">scripted mechanics</p>
        {raid.mechanics.map((mechanic) => (
          <div key={mechanic.id} className="raid-mechanic">
            <span className="mono">{Math.round(mechanic.atHp * 100)}%</span>
            <div>
              <strong>{mechanic.name}</strong>
              <small>{mechanic.description}</small>
            </div>
          </div>
        ))}
      </div>
      <p className="fineprint">
        {raid.locked
          ? `Cleared ${raid.clearedAt ? new Date(raid.clearedAt).toLocaleString() : ''} · ${relativeText(
              raid.resetAt,
              now,
              'unlocks',
              'unlocked',
            )} · ${localText(raid.resetAt, now)}`
          : `Weekly lockout · ${resetText(raid.resetAt, now)}`}
      </p>
      {!raid.locked && raid.issue && <p className="fineprint raid-issue">{raid.issue}</p>}
      <div className="button-row">
        <button
          className="btn primary"
          disabled={game.busy || !raid.canEnter}
          onClick={() => void game.act('/api/raids/enter', { raidId: raid.id })}
          title={raid.issue ?? 'Open the raid with your party'}
        >
          Enter raid
        </button>
        <button className="btn ghost" onClick={() => navigate('party')}>
          Party
        </button>
      </div>
    </article>
  );
}

export default function RaidsPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const level = state.character.level;
  const power = state.character.power;
  const [query, setQuery] = useUiPref('raids.search', '');
  const [status, setStatus] = useUiPref<StatusFilter>('raids.status', 'all');
  const [need, setNeed] = useUiPref<NeedFilter>('raids.need', 'all');
  const now = useServerNow();
  // A lockout ends at a fixed instant; re-read the state at that boundary.
  useResetRefresh(
    state.raids.map((raid) => raid.resetAt),
    () => void game.refresh(),
  );
  const [sort, setSort] = useUiPref<RaidSort>('raids.sort', 'level');

  const matches = useMemo(() => makeMatcher(query), [query]);

  const statusOptions = useMemo<SegmentedOption<StatusFilter>[]>(() => {
    const raids = state.raids;
    return STATUS_LABELS.map(([id, label]) => ({
      id,
      label,
      count: id === 'all' ? raids.length : raids.filter((raid) => raidState(raid) === id).length,
    }));
  }, [state.raids]);

  const needOptions = useMemo<SegmentedOption<NeedFilter>[]>(() => {
    const raids = state.raids;
    return [
      { id: 'all', label: 'Any requirement', count: raids.length },
      { id: 'level', label: 'You meet the level', count: raids.filter((raid) => level >= raid.minLevel).length },
      { id: 'power', label: 'You meet the power', count: raids.filter((raid) => power >= raid.minPower).length },
      { id: 'party', label: 'Party at the door', count: raids.filter(meetsParty).length },
    ];
  }, [state.raids, level, power]);

  const shown = useMemo(() => {
    const rows = state.raids.filter((raid) => {
      if (!matches(raid.name, raid.worldName, raid.locationName, raid.description)) return false;
      if (status !== 'all' && raidState(raid) !== status) return false;
      if (need === 'level' && level < raid.minLevel) return false;
      if (need === 'power' && power < raid.minPower) return false;
      if (need === 'party' && !meetsParty(raid)) return false;
      return true;
    });
    return rows.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'party') return a.partySize - b.partySize || a.minLevel - b.minLevel;
      if (sort === 'reset') return a.resetAt - b.resetAt || a.name.localeCompare(b.name);
      return a.minLevel - b.minLevel || a.name.localeCompare(b.name);
    });
  }, [state.raids, matches, status, need, sort, level, power]);

  const cleared = state.raids.filter((raid) => raid.locked).length;

  return (
    <div className="party-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">the endgame doors</p>
          <h1 className="display">Raids</h1>
          <p className="lede">
            Four players, one shared health pool, and mechanics that fire on the boss&apos;s terms. A clear locks every
            participant until the next Monday 00:00 UTC reset; the countdowns below show that moment in your own time.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">weekly reset</span>
          <strong>{state.raids[0] ? resetText(state.raids[0].resetAt, now) : '—'}</strong>
          <span className="fineprint">
            {cleared} cleared this week · {state.raids.length} encounters
          </span>
        </div>
      </header>

      <Panel title="Raid board" kicker={`${shown.length} of ${state.raids.length} encounters shown`}>
        <Toolbar right={<SortSelect value={sort} onChange={setSort} options={SORTS} label="Sort" />}>
          <SearchInput value={query} onChange={setQuery} placeholder="search a raid" label="Search raids" />
          <Segmented value={status} onChange={setStatus} options={statusOptions} label="Raid status" />
          <FilterChips value={need} onChange={setNeed} options={needOptions} label="Requirements" />
        </Toolbar>

        {state.raids.length === 0 && <Empty>No raids are configured.</Empty>}

        {state.raids.length > 0 && shown.length === 0 && (
          <Empty
            action={
              <button
                className="btn small ghost"
                onClick={() => {
                  setQuery('');
                  setStatus('all');
                  setNeed('all');
                }}
              >
                Clear filters
              </button>
            }
          >
            No raid matches these filters.
          </Empty>
        )}

        <div className="ability-cards raid-cards">
          {shown.map((raid) => (
            <RaidCard
              key={raid.id}
              raid={raid}
              game={game}
              navigate={navigate}
              level={level}
              power={power}
              now={now}
            />
          ))}
        </div>
      </Panel>

      <Panel title="Before you enter" kicker="server-checked requirements">
        <div className="rules-grid">
          <div>
            <h4>Exactly four</h4>
            <p className="fineprint">
              The party must have four characters at the raid entrance. A partial group cannot open the door.
            </p>
          </div>
          <div>
            <h4>Everyone ready</h4>
            <p className="fineprint">Every member marks ready. The leader opens the raid for the whole group.</p>
          </div>
          <div>
            <h4>One clear a week</h4>
            <p className="fineprint">
              Each participant receives a weekly lockout on the kill, whether or not they land the final blow.
            </p>
          </div>
          <div>
            <h4>Mechanics are real</h4>
            <p className="fineprint">
              Threshold mechanics damage every raider or harden the boss. They are resolved on the server and logged.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
