import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, Panel, Sigil } from '../ui.tsx';
import { http } from '../api.ts';
import type { Leaderboards, Profile } from '../types.ts';

const TABS = [
  { id: 'power', label: 'Power' },
  { id: 'level', label: 'Level' },
  { id: 'bossDamage', label: 'Boss damage' },
] as const;

export default function RankingsPanel({ game }: PanelProps) {
  const [boards, setBoards] = useState<Leaderboards | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('power');
  const [query, setQuery] = useState('');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setBoards(await http<Leaderboards>('/api/leaderboards'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the ladders.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function lookup(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    try {
      setProfile(await http<Profile>(`/api/profile/${encodeURIComponent(query.trim())}`));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No such legend.');
    }
  }

  const rows = boards?.[tab] ?? [];

  return (
    <div className="rankings-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">the ladders</p>
          <h1 className="display">Rankings</h1>
          <p className="lede">
            Every number here is read straight from the database. Power combines attributes, gear and mastery; boss
            damage sums your contribution across world boss fights.
          </p>
        </div>
        <form className="lookup" onSubmit={lookup}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="find a character"
            maxLength={20}
          />
          <button className="btn small" type="submit">
            Search
          </button>
        </form>
      </header>

      {error && <p className="error-banner">{error}</p>}

      {profile && (
        <Panel
          title={profile.name}
          kicker={`level ${profile.level} · power ${profile.power}`}
          actions={
            <button className="btn tiny ghost" onClick={() => setProfile(null)}>
              Close
            </button>
          }
        >
          <div className="profile-strip">
            <Sigil icon="aura" size={44} color="var(--gold)" />
            <div>
              <p className="fineprint">
                {profile.speciesName} · {profile.factionName ?? 'unaffiliated'} · boss damage{' '}
                {profile.bossDamage.toLocaleString()}
              </p>
              {profile.titles.length > 0 && (
                <div className="chips">
                  {profile.titles.map((title) => (
                    <Chip key={title} color="var(--gold)">
                      {title}
                    </Chip>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Panel>
      )}

      <Panel title="Ladder" kicker={boards ? `${rows.length} entries` : 'loading'}>
        <div className="segmented">
          {TABS.map((option) => (
            <button key={option.id} className={tab === option.id ? 'active' : ''} onClick={() => setTab(option.id)}>
              {option.label}
            </button>
          ))}
          <button className="btn tiny ghost" onClick={() => void load()}>
            Refresh
          </button>
        </div>
        {!boards && !error && <Empty>Reading the ledger…</Empty>}
        {boards && rows.length === 0 && <Empty>Nothing recorded yet. Somebody has to go first.</Empty>}
        {rows.length > 0 && (
          <div className="ladder">
            <div className="ladder-head">
              <span>#</span>
              <span>name</span>
              <span>{tab === 'bossDamage' ? 'damage' : 'level'}</span>
              <span>{tab === 'bossDamage' ? 'share' : 'power'}</span>
            </div>
            {rows.map((row) => {
              const isYou = row.name === game.state!.character.name;
              const meta = 'power' in row ? row : null;
              return (
                <div key={`${row.rank}-${row.name}`} className={`ladder-row ${isYou ? 'you' : ''}`}>
                  <span className="mono">{row.rank}</span>
                  <span className="ladder-name">
                    {row.name}
                    {isYou && <Chip color="var(--accent)">you</Chip>}
                    {meta && <small>{meta.species}</small>}
                  </span>
                  <span className="mono">{'damage' in row ? row.damage.toLocaleString() : row.level}</span>
                  <span className="mono gold">{meta ? meta.power.toLocaleString() : ''}</span>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}
