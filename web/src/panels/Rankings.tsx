import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, FilterChips, Modal, Panel, Segmented, Toolbar, SearchInput, useUiPref } from '../ui.tsx';
import { AvatarCard } from '../components/AvatarCard.tsx';
import { PrestigePips } from '../components/PrestigePips.tsx';
import { http } from '../api.ts';
import type { Leaderboards, Profile } from '../types.ts';
import './gameplay.css';

type BoardTab = 'power' | 'level' | 'bossDamage';

const TABS: { id: BoardTab; label: string }[] = [
  { id: 'power', label: 'Power' },
  { id: 'level', label: 'Level' },
  { id: 'bossDamage', label: 'Boss damage' },
];

export default function RankingsPanel({ game }: PanelProps) {
  const [boards, setBoards] = useState<Leaderboards | null>(null);
  const [extraRows, setExtraRows] = useState<Record<BoardTab, any[]>>({ power: [], level: [], bossDamage: [] });
  const [exhausted, setExhausted] = useState<Record<BoardTab, boolean>>({ power: false, level: false, bossDamage: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [tab, setTab] = useUiPref<BoardTab>('rankings.tab', 'power');
  const [species, setSpecies] = useUiPref<string>('rankings.species', 'all');
  const [query, setQuery] = useState('');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState('');
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setBoards(await http<Leaderboards>('/api/leaderboards'));
      setExtraRows({ power: [], level: [], bossDamage: [] });
      setExhausted({ power: false, level: false, bossDamage: false });
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the ladders.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const baseRows = useMemo(() => boards?.[tab] ?? [], [boards, tab]);
  const rows = useMemo(() => [...baseRows, ...extraRows[tab]], [baseRows, extraRows, tab]);

  const speciesCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const row of rows) {
      if (!('species' in row)) continue;
      counts[row.species] = (counts[row.species] ?? 0) + 1;
    }
    return counts;
  }, [rows]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (species !== 'all' && 'species' in row && row.species !== species) return false;
      if (!needle) return true;
      return (
        row.name.toLowerCase().includes(needle) || ('species' in row && row.species.toLowerCase().includes(needle))
      );
    });
  }, [rows, species, query]);

  const myName = game.state!.character.name;
  const bossTotal = useMemo(() => rows.reduce((sum, row) => sum + ('damage' in row ? row.damage : 0), 0), [rows]);
  const standing = boards?.you?.[tab] ?? boards?.standing?.[tab] ?? null;
  const bossGrandTotal =
    boards?.bossDamageTotal ?? boards?.totalBossDamage ?? boards?.bossTotalDamage ?? boards?.bossTotal ?? boards?.grandTotal ?? bossTotal;

  async function openProfile(name: string) {
    setLoadingProfile(true);
    setProfileError('');
    try {
      setProfile(await http<Profile>(`/api/profile/${encodeURIComponent(name)}`));
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'No such legend.');
    } finally {
      setLoadingProfile(false);
    }
  }

  async function showMore() {
    if (loadingMore || exhausted[tab]) return;
    const cursor = rows.length > 0 ? rows[rows.length - 1]?.cursor : null;
    if (!cursor) {
      setExhausted((prev) => ({ ...prev, [tab]: true }));
      return;
    }
    setLoadingMore(true);
    try {
      const page = await http<any>(`/api/leaderboards?tab=${encodeURIComponent(tab)}&before=${encodeURIComponent(cursor)}`);
      const newRows = page?.entries ?? page?.rows ?? page?.[tab] ?? [];
      if (!Array.isArray(newRows) || newRows.length === 0) {
        setExhausted((prev) => ({ ...prev, [tab]: true }));
      } else {
        setExtraRows((prev) => ({ ...prev, [tab]: [...prev[tab], ...newRows] }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read more of the ladder.');
    } finally {
      setLoadingMore(false);
    }
  }

  const filtersActive = species !== 'all' || query.trim().length > 0;
  const speciesOptions = [
    { id: 'all', label: 'All', count: rows.length },
    ...Object.entries(speciesCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => ({ id, label: id, count })),
  ];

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
          {tab === 'level' && (
            <p className="fineprint">
              Journeys rank first on this board: a higher prestige sits above a higher level. The journey count is
              beside each name.
            </p>
          )}
        </div>
        <div className="map-power">
          <span className="kicker">you</span>
          <strong>{myName}</strong>
          <span className="fineprint">level {game.state!.character.level}</span>
        </div>
      </header>

      {error && <p className="error-banner">{error}</p>}

      <Panel
        title="Ladder"
        kicker={boards ? `${rows.length} entries` : 'loading'}
        actions={
          <button className="btn tiny ghost" onClick={() => void load()}>
            Refresh
          </button>
        }
      >
        <Toolbar
          right={
            <span className="fineprint">
              {visible.length === rows.length ? `${rows.length} shown` : `${visible.length} of ${rows.length} shown`}
            </span>
          }
        >
          <Segmented
            label="Leaderboard"
            value={tab}
            onChange={(next) => {
              setTab(next);
              setSpecies('all');
            }}
            options={TABS.map((option) => ({
              id: option.id,
              label: option.label,
              count: boards?.[option.id].length,
            }))}
          />
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="filter this board"
            label="Filter the ladder by name"
          />
          {query.trim() && (
            <button
              className="btn tiny"
              disabled={loadingProfile}
              onClick={() => void openProfile(query.trim())}
              title="Open the profile of the typed name, even if they are below the board cuts"
            >
              {loadingProfile ? 'Looking…' : 'Open profile'}
            </button>
          )}
        </Toolbar>

        {tab !== 'bossDamage' && speciesOptions.length > 2 && (
          <div className="ui-toolbar">
            <FilterChips label="Species" value={species} onChange={setSpecies} options={speciesOptions} />
          </div>
        )}

        {profileError && <p className="error-banner">{profileError}</p>}
        {!boards && !error && <Empty>Reading the ledger…</Empty>}
        {boards && rows.length === 0 && <Empty>Nothing recorded yet. Somebody has to go first.</Empty>}
        {boards && rows.length > 0 && visible.length === 0 && (
          <Empty
            action={
              <button
                className="btn small"
                onClick={() => {
                  setQuery('');
                  setSpecies('all');
                }}
              >
                Clear filters
              </button>
            }
          >
            No fighter on this board matches the filters.
          </Empty>
        )}

        {visible.length > 0 && (
          <>
            <div className="ladder">
              <div className="ladder-head">
                <span>#</span>
                <span>name</span>
                <span>{tab === 'bossDamage' ? 'damage' : 'level'}</span>
                <span>{tab === 'bossDamage' ? 'share' : 'power'}</span>
              </div>
              {visible.map((row) => {
                const isYou = row.name === myName;
                const meta = 'power' in row ? row : null;
                return (
                  <button
                    key={`${row.rank}-${row.name}`}
                    className={`ladder-row ladder-click ${isYou ? 'you' : ''}`}
                    onClick={() => void openProfile(row.name)}
                    title={`Open ${row.name}'s profile`}
                  >
                    <span className="mono">{row.rank}</span>
                    <span className="ladder-name">
                      <AvatarCard avatar={row.avatar} size="sm" name={row.name} />
                      {'prestige' in row && <PrestigePips count={row.prestige} pips={row.pips} />}
                      {isYou && <Chip color="var(--accent)">you</Chip>}
                    </span>
                    <span className="mono">{'damage' in row ? row.damage.toLocaleString() : row.level}</span>
                    <span className="mono gold">
                      {meta
                        ? meta.power.toLocaleString()
                        : 'damage' in row && bossTotal > 0
                          ? `${Math.round((row.damage / bossGrandTotal) * 100)}%`
                          : '—'}
                    </span>
                  </button>
                );
              })}
            </div>
            {!exhausted[tab] && rows.length >= 20 && (
              <div className="ui-toolbar">
                <button className="btn small" onClick={() => void showMore()} disabled={loadingMore}>
                  {loadingMore ? 'Reading…' : 'Show more'}
                </button>
              </div>
            )}
            {exhausted[tab] && rows.length > 0 && (
              <p className="fineprint ladder-note">You have reached the last ranked fighter.</p>
            )}
            {standing && (
              <div className="standing-strip" aria-label="Your standing on this board">
                <span>
                  You are #{standing.rank ?? '—'} of {standing.total}
                </span>
                <span>
                  {standing.value.toLocaleString()}{' '}
                  {tab === 'power' ? 'power' : tab === 'level' ? 'level' : 'damage'}
                </span>
                {standing.ahead && (
                  <span>
                    {(standing.ahead.value - standing.value).toLocaleString()} behind {standing.ahead.name}
                  </span>
                )}
                {standing.behind && (
                  <span>
                    {(standing.value - standing.behind.value).toLocaleString()} ahead of {standing.behind.name}
                  </span>
                )}
              </div>
            )}
            {tab === 'bossDamage' && standing?.rank == null && (
              <p className="fineprint ladder-note">
                Deal damage to a world boss to join this board.
              </p>
            )}
          </>
        )}
      </Panel>

      <Modal
        open={Boolean(profile)}
        onClose={() => setProfile(null)}
        title={profile ? `${profile.name} · level ${profile.level}` : 'Profile'}
      >
        {profile && (
          <div className="profile-modal">
            <div className="profile-strip">
              <AvatarCard avatar={profile.avatar} size="md" />
              <div>
                <p className="fineprint">
                  {profile.speciesName} · {profile.factionName ?? 'unaffiliated'} · {profile.world}
                </p>
                <p className="fineprint">
                  {profile.location} · power {profile.power.toLocaleString()} · boss damage{' '}
                  {profile.bossDamage.toLocaleString()}
                </p>
                {profile.travelCompanion && (
                  <p className="fineprint profile-travel-companion">
                    <strong>Travel companion:</strong> {profile.travelCompanion.name} ({profile.travelCompanion.species}) —{' '}
                    {profile.travelCompanion.staminaDiscountPct}% less travel stamina after Wayfarer.
                  </p>
                )}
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
            <div className="stat-list compact">
              {profile.equipped.length === 0 && (
                <div>
                  <span>Gear</span>
                  <strong>nothing equipped</strong>
                </div>
              )}
              {profile.equipped.map((piece) => (
                <div key={piece.slot}>
                  <span>{piece.slot}</span>
                  <strong>
                    {piece.name}
                    {piece.upgrade > 0 ? ` +${piece.upgrade}` : ''}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
