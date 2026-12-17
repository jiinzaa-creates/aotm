import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { http, timeAgo } from '../api.ts';
import type { PanelProps } from '../game-types.ts';
import type {
  AdminAbilityEntry,
  AdminActivityEntry,
  AdminAuditEntry,
  AdminBetaOverview,
  AdminContentEntry,
  AdminContentKind,
  AdminContentOverview,
  AdminContentField,
  AdminCustomization,
  AdminEventsOverview,
  AdminPlayerDetail,
  AdminPlayersOverview,
  AdminPlayerSummary,
  Codex,
  LiveEventKind,
  LiveEventView,
  PlayerReportView,
} from '../types.ts';
import type { GameApi } from '../useGame.ts';
import { Chip, Empty, Panel } from '../ui.tsx';
import { PaperdollStudio } from './PaperdollPreview.tsx';

/* ------------------------------------------------------------------ shared --- */

function entryKey(entry: Pick<AdminContentEntry, 'kind' | 'id'>): string {
  return `${entry.kind}:${entry.id}`;
}

function draftFor(entry: AdminContentEntry): Record<string, string> {
  return Object.fromEntries(entry.fields.map((field) => [field.key, String(field.value)]));
}

function detailLine(entry: AdminAuditEntry): string {
  const detail = entry.detail;
  const kind = typeof detail.kind === 'string' ? detail.kind : 'content';
  const id = typeof detail.contentId === 'string' ? detail.contentId : '';
  const changed = Array.isArray(detail.changed)
    ? detail.changed.filter((value): value is string => typeof value === 'string')
    : Array.isArray(detail.fields)
      ? detail.fields.filter((value): value is string => typeof value === 'string')
      : [];
  return `${kind}${id ? `:${id}` : ''}${changed.length ? ` · ${changed.join(', ')}` : ''}`;
}

function fieldDirty(field: AdminContentField, raw: string | undefined): boolean {
  if (raw === undefined || raw === '') return false;
  const value = Number(raw);
  return Number.isFinite(value) && value !== field.value;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function remaining(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}m`;
}

function when(ms: number): string {
  return new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const ACTIVITY_LABEL: Record<string, string> = {
  admin_player_gold: 'gold',
  admin_player_xp: 'xp',
  admin_player_item: 'item',
  admin_player_role: 'role',
  admin_player_ban: 'ban',
  admin_player_unban: 'unban',
  admin_player_signout: 'sign-out',
  event_created: 'event',
  event_ended: 'event end',
};

function activityDetail(entry: AdminActivityEntry): string {
  const parts: string[] = [];
  for (const key of ['username', 'charName', 'amount', 'after', 'reason', 'label', 'multiplier']) {
    const value = entry.detail[key];
    if (value !== undefined && value !== null && value !== '') parts.push(`${key} ${String(value)}`);
  }
  return parts.join(' · ');
}

function ActivityFeed({ activity, kicker }: { activity: AdminActivityEntry[]; kicker: string }) {
  return (
    <Panel title="Operator activity" kicker={kicker}>
      {activity.length === 0 && <Empty>No operator actions have been recorded yet.</Empty>}
      <div className="admin-audit">
        {activity.map((entry) => (
          <div key={entry.id} className="admin-audit-row">
            <span className={`admin-audit-kind ${entry.event}`}>{ACTIVITY_LABEL[entry.event] ?? 'audit'}</span>
            <div>
              <strong>{activityDetail(entry) || entry.event}</strong>
              <small>
                {entry.actor ?? 'system'} · {new Date(entry.at).toLocaleString()}
              </small>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------ content studio --- */

function ContentStudio({ game }: { game: GameApi }) {
  const [overview, setOverview] = useState<AdminContentOverview | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>('');
  const selectedKeyRef = useRef('');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<AdminContentKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [audit, setAudit] = useState<AdminAuditEntry[]>([]);
  const [olderAudit, setOlderAudit] = useState<AdminAuditEntry[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState('');

  const choose = useCallback((entry: AdminContentEntry) => {
    selectedKeyRef.current = entryKey(entry);
    setSelectedKey(entryKey(entry));
    setDraft(draftFor(entry));
  }, []);

  const load = useCallback(async (preferred?: string) => {
    setBusy(true);
    setError('');
    try {
      const data = await http<AdminContentOverview>('/api/admin/content');
      setOverview(data);
      const wanted = preferred ?? selectedKeyRef.current;
      const entry = data.entries.find((candidate) => entryKey(candidate) === wanted) ?? data.entries[0];
      if (entry) {
        selectedKeyRef.current = entryKey(entry);
        setSelectedKey(entryKey(entry));
        setDraft(draftFor(entry));
      }
    } catch (err) {
      setError(errorMessage(err, 'Could not load the content studio.'));
    } finally {
      setBusy(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true);
    setAuditError('');
    try {
      const data = await http<{ audit: AdminAuditEntry[]; total: number; pageSize: number }>(
        '/api/admin/audit?limit=25',
      );
      setAudit(data.audit);
      setOlderAudit([]);
      setAuditTotal(data.total);
    } catch (err) {
      setAudit([]);
      setOlderAudit([]);
      setAuditTotal(0);
      setAuditError(errorMessage(err, 'Could not load the audit trail.'));
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  const loadOlderAudit = useCallback(async () => {
    const allAudit = [...audit, ...olderAudit];
    const last = allAudit[allAudit.length - 1];
    if (!last || loadingAudit) return;
    setLoadingAudit(true);
    setAuditError('');
    try {
      const data = await http<{ audit: AdminAuditEntry[]; total: number; pageSize: number }>(
        `/api/admin/audit?limit=25&before=${encodeURIComponent(`${last.at}:${last.id}`)}`,
      );
      setOlderAudit((rows) => {
        const seen = new Set([...audit, ...rows].map((row) => row.id));
        return [...rows, ...data.audit.filter((row) => !seen.has(row.id))];
      });
      setAuditTotal(data.total);
    } catch (err) {
      setAuditError(errorMessage(err, 'Could not load older audit events.'));
    } finally {
      setLoadingAudit(false);
    }
  }, [audit, olderAudit, loadingAudit]);

  useEffect(() => {
    void load();
    void loadAudit();
  }, [load, loadAudit]);

  const selected = useMemo(
    () => overview?.entries.find((entry) => entryKey(entry) === selectedKey) ?? null,
    [overview, selectedKey],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (overview?.entries ?? []).filter(
      (entry) =>
        (kind === 'all' || entry.kind === kind) &&
        (!needle ||
          entry.name.toLowerCase().includes(needle) ||
          entry.id.toLowerCase().includes(needle) ||
          entry.subtitle.toLowerCase().includes(needle)),
    );
  }, [overview, kind, query]);

  const dirtyFields = selected ? selected.fields.filter((field) => fieldDirty(field, draft[field.key])) : [];
  const selectedOverrides = selected ? selected.fields.filter((field) => field.overridden).length : 0;

  async function save() {
    if (!selected || dirtyFields.length === 0) return;
    const patch: Record<string, number> = {};
    for (const field of dirtyFields) {
      const value = Number(draft[field.key]);
      if (!Number.isFinite(value)) {
        setError(`${field.label} must be a number.`);
        return;
      }
      patch[field.key] = value;
    }
    setBusy(true);
    setError('');
    try {
      await http(`/api/admin/content/${selected.kind}/${encodeURIComponent(selected.id)}`, { patch });
      game.toast(`Saved ${dirtyFields.length} tuned field(s).`, 'good');
      await load(entryKey(selected));
    } catch (err) {
      setError(errorMessage(err, 'Could not save the tuning change.'));
      setBusy(false);
    }
  }

  async function reset() {
    if (!selected) return;
    if (!window.confirm(`Reset every tuned field on ${selected.name} to its authored value?`)) return;
    setBusy(true);
    setError('');
    try {
      await http(`/api/admin/content/${selected.kind}/${encodeURIComponent(selected.id)}/reset`, {});
      game.toast(`${selected.name} restored to authored values.`, 'info');
      await load(entryKey(selected));
    } catch (err) {
      setError(errorMessage(err, 'Could not reset this entry.'));
      setBusy(false);
    }
  }

  return (
    <>
      <div className="admin-revision">
        <span className="kicker">tuning revision</span>
        <strong>{overview ? `r${overview.revision}` : '—'}</strong>
        <span className="fineprint">
          {overview ? `${overview.overrides} tuned field(s) across ${overview.entries.length} entries` : 'loading'}
        </span>
      </div>

      {error && <p className="admin-error">{error}</p>}
      {!overview && !error && <Empty>Opening the content registry…</Empty>}

      {overview && (
        <Panel title="Live balance" kicker="authored content stays in code">
          <div className="admin-toolbar">
            <div className="admin-kind-tabs">
              <button className={`chip-button ${kind === 'all' ? 'active' : ''}`} onClick={() => setKind('all')}>
                All
              </button>
              {overview.kinds.map((info) => (
                <button
                  key={info.kind}
                  className={`chip-button ${kind === info.kind ? 'active' : ''}`}
                  onClick={() => setKind(info.kind)}
                >
                  {info.label}
                </button>
              ))}
            </div>
            <input
              className="admin-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, id or archetype"
              aria-label="Search content"
            />
          </div>

          <div className="admin-layout">
            <div className="admin-list" aria-label="Content entries">
              {visible.length === 0 && <Empty>No entries match that search.</Empty>}
              {visible.map((entry) => {
                const tuned = entry.fields.filter((field) => field.overridden).length;
                return (
                  <button
                    key={entryKey(entry)}
                    className={`admin-list-item ${selectedKey === entryKey(entry) ? 'active' : ''}`}
                    onClick={() => choose(entry)}
                  >
                    <span className="admin-list-copy">
                      <strong>{entry.name}</strong>
                      <small>{entry.subtitle}</small>
                    </span>
                    {tuned > 0 && <Chip color="var(--gold)">{tuned} tuned</Chip>}
                  </button>
                );
              })}
            </div>

            <div className="admin-editor">
              {!selected && <Empty>Select an entry to tune it.</Empty>}
              {selected && (
                <>
                  <div className="admin-editor-head">
                    <div>
                      <p className="kicker">
                        {selected.kind} · {selected.id}
                      </p>
                      <h2>{selected.name}</h2>
                      <p className="fineprint">{selected.subtitle}</p>
                    </div>
                    <div className="button-row">
                      <button className="btn primary" disabled={busy || dirtyFields.length === 0} onClick={save}>
                        {dirtyFields.length > 0 ? `Save ${dirtyFields.length} change(s)` : 'No changes'}
                      </button>
                      <button className="btn ghost" disabled={busy || selectedOverrides === 0} onClick={reset}>
                        Reset to authored
                      </button>
                    </div>
                  </div>

                  <div className="admin-field-grid">
                    {selected.fields.map((field) => (
                      <label key={field.key} className={`admin-field ${field.overridden ? 'tuned' : ''}`}>
                        <span>
                          {field.label}
                          <small>
                            authored {field.base}
                            {field.overridden ? ' · tuned' : ''}
                          </small>
                        </span>
                        <input
                          type="number"
                          value={draft[field.key] ?? ''}
                          min={field.min}
                          max={field.max}
                          step={field.step}
                          onChange={(event) =>
                            setDraft((previous) => ({ ...previous, [field.key]: event.target.value }))
                          }
                        />
                        <small className="admin-range">
                          {field.min}–{field.max}
                          {field.type === 'int' ? ' · whole number' : ''}
                        </small>
                      </label>
                    ))}
                  </div>
                  <p className="fineprint admin-note">
                    Raid mechanic descriptions are authored prose; changing a trigger or effect value does not rewrite
                    the sentence around it.
                  </p>
                </>
              )}
            </div>
          </div>
        </Panel>
      )}

      {overview && (
        <Panel
          title="Audit trail"
          kicker={
            auditTotal === 0
              ? 'none yet'
              : `${Math.min(audit.length + olderAudit.length, auditTotal)} of ${auditTotal} most recent tuning events`
          }
        >
          {auditTotal === 0 && audit.length + olderAudit.length === 0 ? (
            <Empty>No content changes have been recorded yet.</Empty>
          ) : (
            <div className="admin-audit">
              {[...audit, ...olderAudit].map((entry) => (
                <div key={entry.id} className="admin-audit-row">
                  <span className={`admin-audit-kind ${entry.event}`}>
                    {entry.event === 'content_reset' ? 'reset' : 'tune'}
                  </span>
                  <div>
                    <strong>{detailLine(entry)}</strong>
                    <small>
                      {entry.actor ?? 'system'} · {new Date(entry.at).toLocaleString()}
                    </small>
                  </div>
                </div>
              ))}
              {audit.length + olderAudit.length < auditTotal && (
                <div className="ladder-more">
                  <button
                    className="btn small ghost"
                    disabled={loadingAudit}
                    onClick={() => void loadOlderAudit()}
                  >
                    {loadingAudit
                      ? 'Loading older audit events…'
                      : `Show older tuning events (${auditTotal - (audit.length + olderAudit.length)} more)`}
                  </button>
                  {auditError && <p className="fineprint ladder-error">{auditError}</p>}
                </div>
              )}
            </div>
          )}
        </Panel>
      )}
    </>
  );
}

/* ------------------------------------------------------------ player manager --- */

const RARITY_OPTIONS = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

function PlayerManager({ game, adminId }: { game: GameApi; adminId: string }) {
  const [players, setPlayers] = useState<AdminPlayerSummary[]>([]);
  const [olderPlayers, setOlderPlayers] = useState<AdminPlayerSummary[]>([]);
  const [playersTotal, setPlayersTotal] = useState(0);
  const [loadingPlayers, setLoadingPlayers] = useState(false);
  const [playersError, setPlayersError] = useState('');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<AdminPlayerDetail | null>(null);
  const [items, setItems] = useState<{ id: string; name: string; kind: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Player reports land here: the other end of the report door in People.
  const [reports, setReports] = useState<PlayerReportView[]>([]);
  const [olderReports, setOlderReports] = useState<PlayerReportView[]>([]);
  const [reportsTotal, setReportsTotal] = useState(0);
  const [loadingReports, setLoadingReports] = useState(false);
  const [reportsError, setReportsError] = useState('');
  const [bugReports, setBugReports] = useState<Array<{ id: number; at: number; reporter: string | null; screen: string; message: string; version: string; commit: string | null }>>([]);
  const [bugReportsTotal, setBugReportsTotal] = useState(0);
  const [loadingBugReports, setLoadingBugReports] = useState(false);
  const [bugReportsError, setBugReportsError] = useState('');
  const [activity, setActivity] = useState<AdminActivityEntry[]>([]);
  const [olderActivity, setOlderActivity] = useState<AdminActivityEntry[]>([]);
  const [activityTotal, setActivityTotal] = useState(0);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [activityError, setActivityError] = useState('');

  const [charId, setCharId] = useState('');
  const [mode, setMode] = useState<'grants' | 'customize'>('grants');
  const [gold, setGold] = useState('');
  const [xp, setXp] = useState('');
  const [itemTemplate, setItemTemplate] = useState('minor-potion');
  const [itemRarity, setItemRarity] = useState('uncommon');
  const [itemQty, setItemQty] = useState('1');
  const [banReason, setBanReason] = useState('');
  const [banHours, setBanHours] = useState('');

  const loadDetail = useCallback(async (userId: string) => {
    try {
      const data = await http<{ player: AdminPlayerDetail }>(`/api/admin/players/${encodeURIComponent(userId)}`);
      setDetail(data.player);
    } catch (err) {
      setError(errorMessage(err, 'Could not load that account.'));
    }
  }, []);

  const loadList = useCallback(
    async (needle = '') => {
      setLoadingPlayers(true);
      setPlayersError('');
      setBusy(true);
      setError('');
      try {
        const data = await http<{
          players: AdminPlayerSummary[];
          total: number;
          pageSize: number;
        }>(`/api/admin/players?query=${encodeURIComponent(needle)}&limit=25`);
        setPlayers(data.players);
        setOlderPlayers([]);
        setPlayersTotal(data.total);
        if (!selectedId && data.players.length > 0) {
          setSelectedId(data.players[0]!.userId);
          await loadDetail(data.players[0]!.userId);
        } else if (!selectedId) {
          setSelectedId('');
          setDetail(null);
        }
      } catch (err) {
        setPlayers([]);
        setOlderPlayers([]);
        setPlayersTotal(0);
        setError(errorMessage(err, 'Could not load accounts.'));
      } finally {
        setLoadingPlayers(false);
        setBusy(false);
      }
    },
    [loadDetail, selectedId],
  );

  const loadOlderPlayers = useCallback(async () => {
    const allPlayers = [...players, ...olderPlayers];
    const last = allPlayers[allPlayers.length - 1];
    if (!last || loadingPlayers) return;
    setLoadingPlayers(true);
    setPlayersError('');
    try {
      const data = await http<{ players: AdminPlayerSummary[]; total: number; pageSize: number }>(
        `/api/admin/players?query=${encodeURIComponent(query)}&limit=25&before=${encodeURIComponent(
          `${last.lastSeen ?? last.createdAt}:${last.userId}`,
        )}`,
      );
      setOlderPlayers((rows) => {
        const seen = new Set([...players, ...rows].map((player) => player.userId));
        return [...rows, ...data.players.filter((player) => !seen.has(player.userId))];
      });
      setPlayersTotal(data.total);
    } catch (err) {
      setPlayersError(errorMessage(err, 'Could not load older accounts.'));
    } finally {
      setLoadingPlayers(false);
    }
  }, [players, olderPlayers, loadingPlayers, query]);

  const loadReports = useCallback(async () => {
    setLoadingReports(true);
    setReportsError('');
    try {
      const data = await http<{ reports: PlayerReportView[]; total: number; pageSize: number }>(
        '/api/admin/reports?limit=25',
      );
      setReports(data.reports);
      setOlderReports([]);
      setReportsTotal(data.total);
    } catch (err) {
      setReports([]);
      setOlderReports([]);
      setReportsTotal(0);
      setReportsError(errorMessage(err, 'Could not load reports.'));
    } finally {
      setLoadingReports(false);
    }
  }, []);

  const loadOlderReports = useCallback(async () => {
    const allReports = [...reports, ...olderReports];
    const last = allReports[allReports.length - 1];
    if (!last || loadingReports) return;
    setLoadingReports(true);
    setReportsError('');
    try {
      const data = await http<{ reports: PlayerReportView[]; total: number; pageSize: number }>(
        `/api/admin/reports?limit=25&before=${encodeURIComponent(`${last.at}:${last.id}`)}`,
      );
      setOlderReports((rows) => {
        const seen = new Set([...reports, ...rows].map((row) => row.id));
        return [...rows, ...data.reports.filter((row) => !seen.has(row.id))];
      });
      setReportsTotal(data.total);
    } catch (err) {
      setReportsError(errorMessage(err, 'Could not load older reports.'));
    } finally {
      setLoadingReports(false);
    }
  }, [reports, olderReports, loadingReports]);

  const loadBugReports = useCallback(async () => {
    setLoadingBugReports(true);
    setBugReportsError('');
    try {
      const data = await http<{ reports: Array<{ id: number; at: number; reporter: string | null; screen: string; message: string; version: string; commit: string | null }>; total: number; pageSize: number }>(
        '/api/admin/bug-reports?limit=25',
      );
      setBugReports(data.reports);
      setBugReportsTotal(data.total);
    } catch (err) {
      setBugReports([]);
      setBugReportsTotal(0);
      setBugReportsError(errorMessage(err, 'Could not load bug reports.'));
    } finally {
      setLoadingBugReports(false);
    }
  }, []);

  const loadActivity = useCallback(async () => {
    setLoadingActivity(true);
    setActivityError('');
    try {
      const data = await http<{ activity: AdminActivityEntry[]; total: number; pageSize: number }>(
        '/api/admin/activity?limit=25',
      );
      setActivity(data.activity);
      setOlderActivity([]);
      setActivityTotal(data.total);
    } catch (err) {
      setActivity([]);
      setOlderActivity([]);
      setActivityTotal(0);
      setActivityError(errorMessage(err, 'Could not load operator activity.'));
    } finally {
      setLoadingActivity(false);
    }
  }, []);

  const loadOlderActivity = useCallback(async () => {
    const allActivity = [...activity, ...olderActivity];
    const last = allActivity[allActivity.length - 1];
    if (!last || loadingActivity) return;
    setLoadingActivity(true);
    setActivityError('');
    try {
      const data = await http<{ activity: AdminActivityEntry[]; total: number; pageSize: number }>(
        `/api/admin/activity?limit=25&before=${encodeURIComponent(`${last.at}:${last.id}`)}`,
      );
      setOlderActivity((rows) => {
        const seen = new Set([...activity, ...rows].map((row) => row.id));
        return [...rows, ...data.activity.filter((row) => !seen.has(row.id))];
      });
      setActivityTotal(data.total);
    } catch (err) {
      setActivityError(errorMessage(err, 'Could not load older operator actions.'));
    } finally {
      setLoadingActivity(false);
    }
  }, [activity, olderActivity, loadingActivity]);

  useEffect(() => {
    void loadList();
    void loadReports();
    void loadBugReports();
    void loadActivity();
    // Item templates come from the public codex so a grant cannot name an item
    // the game does not have.
    void http<Codex>('/api/codex')
      .then((data) => setItems(data.items.map((item) => ({ id: item.id, name: item.name, kind: item.kind }))))
      .catch(() => setItems([]));
  }, []);

  useEffect(() => {
    if (!detail) {
      setCharId('');
      return;
    }
    setCharId((previous) =>
      detail.characters.some((character) => character.id === previous) ? previous : (detail.characters[0]?.id ?? ''),
    );
  }, [detail]);

  const selectedSummary: AdminPlayerSummary | null =
    [...players, ...olderPlayers].find((player) => player.userId === selectedId) ?? null;
  const character = detail?.characters.find((entry) => entry.id === charId) ?? detail?.characters[0] ?? null;

  async function act(path: string, body: unknown, fallback: string): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const result = await http<{ message?: string }>(path, body);
      game.toast(result.message ?? fallback, 'good');
      await loadList(query);
      if (selectedId) await loadDetail(selectedId);
    } catch (err) {
      setError(errorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    void loadList(query);
  }

  return (
    <>
      {error && <p className="admin-error">{error}</p>}
      <Panel
        title="Player reports"
        kicker={
          reportsTotal === 0
            ? 'none yet'
            : `${Math.min(reports.length + olderReports.length, reportsTotal)} of ${reportsTotal} newest`
        }
      >
        {reportsTotal === 0 && reports.length + olderReports.length === 0 ? (
          <Empty>No player has reported anyone.</Empty>
        ) : (
          <div className="paperdoll-matrix-wrap">
            <table className="paperdoll-matrix">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Reported by</th>
                  <th>Target</th>
                  <th>Reason</th>
                  <th>Note</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {[...reports, ...olderReports].map((report, index) => (
                  <tr key={`${report.id}-${index}`}>
                    <td>{new Date(report.at).toLocaleString()}</td>
                    <td>{report.reporter ?? 'deleted account'}</td>
                    <td>{report.target}</td>
                    <td>{report.reason}</td>
                    <td>{report.note || '—'}</td>
                    <td>
                      {report.evidence
                        ? `[${report.evidence.channel}] ${report.evidence.author}: ${report.evidence.text}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {reports.length + olderReports.length < reportsTotal && (
              <div className="ladder-more">
                <button
                  className="btn small ghost"
                  disabled={loadingReports}
                  onClick={() => void loadOlderReports()}
                >
                  {loadingReports
                    ? 'Loading older reports…'
                    : `Show older reports (${reportsTotal - (reports.length + olderReports.length)} more)`}
                </button>
                {reportsError && <p className="fineprint ladder-error">{reportsError}</p>}
              </div>
            )}
            <p className="fineprint">
              A report is a request to look, not a verdict. The reported player is never told, and only this screen
              names the reporter.
            </p>
          </div>
        )}
      </Panel>
      <Panel
        title="Bug reports"
        kicker={bugReportsTotal === 0 ? 'none yet' : `${Math.min(bugReports.length, bugReportsTotal)} of ${bugReportsTotal} newest`}
      >
        {bugReportsError && <p className="admin-error">{bugReportsError}</p>}
        {bugReportsTotal === 0 && bugReports.length === 0 ? (
          <Empty>No bug reports yet.</Empty>
        ) : (
          <div className="paperdoll-matrix-wrap">
            <table className="paperdoll-matrix">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Reporter</th>
                  <th>Screen</th>
                  <th>Message</th>
                  <th>Version</th>
                </tr>
              </thead>
              <tbody>
                {bugReports.map((report) => (
                  <tr key={report.id}>
                    <td>{new Date(report.at).toLocaleString()}</td>
                    <td>{report.reporter ?? 'deleted account'}</td>
                    <td>{report.screen}</td>
                    <td>{report.message || '—'}</td>
                    <td>{report.version}{report.commit ? ` (${report.commit.slice(0, 7)})` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel
        title="Accounts"
        kicker={
          playersTotal === 0 && players.length + olderPlayers.length === 0
            ? 'none yet'
            : `${Math.min(players.length + olderPlayers.length, playersTotal)} of ${playersTotal} shown`
        }
      >
        <form className="admin-toolbar" onSubmit={submitSearch}>
          <input
            className="admin-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search account or character name"
            aria-label="Search players"
          />
          <button className="btn small ghost" type="submit" disabled={busy}>
            Search
          </button>
        </form>

        {loadingPlayers && players.length + olderPlayers.length === 0 && !error && (
          <Empty>Talking to the account directory…</Empty>
        )}

        {(players.length > 0 || olderPlayers.length > 0 || playersTotal > 0) && (
          <div className="admin-layout">
            <div className="admin-list" aria-label="Accounts">
              {playersTotal === 0 && players.length + olderPlayers.length === 0 && (
                <Empty>No account matches that search.</Empty>
              )}
              {[...players, ...olderPlayers].map((player) => (
                <button
                  key={player.userId}
                  className={`admin-list-item ${selectedId === player.userId ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedId(player.userId);
                    void loadDetail(player.userId);
                  }}
                >
                  <span className="admin-list-copy">
                    <strong>
                      {player.online && <span className="presence here" aria-label="online" />}
                      {player.username}
                    </strong>
                    <small>
                      {player.characterCount} character{player.characterCount === 1 ? '' : 's'}
                      {player.topLevel ? ` · L${player.topLevel}` : ''}
                      {player.lastSeen ? ` · seen ${timeAgo(player.lastSeen)}` : ' · never played'}
                    </small>
                  </span>
                  {player.banned ? (
                    <Chip color="var(--danger)">banned</Chip>
                  ) : player.role === 'admin' ? (
                    <Chip color="var(--gold)">admin</Chip>
                  ) : null}
                </button>
              ))}
              {players.length + olderPlayers.length < playersTotal && (
                <div className="ladder-more">
                  <button
                    className="btn small ghost"
                    disabled={loadingPlayers}
                    onClick={() => void loadOlderPlayers()}
                  >
                    {loadingPlayers
                      ? 'Loading older accounts…'
                      : `Show more accounts (${playersTotal - (players.length + olderPlayers.length)} more)`}
                  </button>
                  {playersError && <p className="fineprint ladder-error">{playersError}</p>}
                </div>
              )}
            </div>

            <div className="admin-editor">
              {!detail && <Empty>Select an account to manage it.</Empty>}
              {detail && (
                <>
                  <div className="admin-editor-head">
                    <div>
                      <p className="kicker">
                        account · {detail.user.role}
                        {detail.online ? ' · online' : ''}
                      </p>
                      <h2>{detail.user.username}</h2>
                      <p className="fineprint">
                        joined {new Date(detail.user.createdAt).toLocaleDateString()} · {detail.user.sessions} live
                        session{detail.user.sessions === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="button-row">
                      <button
                        className="btn small ghost"
                        disabled={busy}
                        onClick={() =>
                          void act(
                            `/api/admin/players/${encodeURIComponent(detail.user.id)}/role`,
                            { role: detail.user.role === 'admin' ? 'player' : 'admin' },
                            'Role changed.',
                          )
                        }
                      >
                        {detail.user.role === 'admin' ? 'Make player' : 'Make admin'}
                      </button>
                      <button
                        className="btn small ghost"
                        disabled={busy}
                        onClick={() => {
                          if (!window.confirm(`Sign ${detail.user.username} out of every session?`)) return;
                          void act(
                            `/api/admin/players/${encodeURIComponent(detail.user.id)}/signout`,
                            {},
                            'Signed out.',
                          );
                        }}
                      >
                        Sign out
                      </button>
                    </div>
                  </div>

                  {detail.user.banned && (
                    <div className="admin-ban-line">
                      <Chip color="var(--danger)">banned</Chip>
                      <span>
                        {detail.user.banReason ?? 'no reason recorded'} ·{' '}
                        {detail.user.bannedUntil
                          ? `until ${new Date(detail.user.bannedUntil).toLocaleString()}`
                          : 'permanent'}
                      </span>
                      <button
                        className="btn tiny ghost"
                        disabled={busy}
                        onClick={() =>
                          void act(`/api/admin/players/${encodeURIComponent(detail.user.id)}/unban`, {}, 'Ban lifted.')
                        }
                      >
                        Lift ban
                      </button>
                    </div>
                  )}

                  {detail.characters.length === 0 && (
                    <Empty>This account has no characters, so there is nothing to grant to yet.</Empty>
                  )}

                  {detail.characters.length > 0 && (
                    <>
                      <label className="admin-field admin-char-select">
                        <span>
                          Character
                          <small>{detail.characters.length} on this account</small>
                        </span>
                        <select value={charId} onChange={(event) => setCharId(event.target.value)}>
                          {detail.characters.map((entry) => (
                            <option key={entry.id} value={entry.id}>
                              {entry.name} · L{entry.level} · {entry.gold.toLocaleString()} gold
                            </option>
                          ))}
                        </select>
                      </label>

                      {character && character.nameHistory.length > 0 && (
                        <p className="fineprint">
                          Former names: {character.nameHistory
                            .map(
                              (entry) =>
                                `${entry.name} (${entry.source}, ${new Date(entry.renamedAt).toISOString().slice(0, 10)})`,
                            )
                            .join(' · ')}
                        </p>
                      )}

                      {character && (
                        <div className="admin-char-grid">
                          <div>
                            <span className="kicker">level</span>
                            <strong className="mono">{character.level}</strong>
                          </div>
                          <div>
                            <span className="kicker">experience</span>
                            <strong className="mono">
                              {character.xp.toLocaleString()}/{character.xpNeeded.toLocaleString()}
                            </strong>
                          </div>
                          <div>
                            <span className="kicker">gold</span>
                            <strong className="mono gold">{character.gold.toLocaleString()}</strong>
                          </div>
                          <div>
                            <span className="kicker">power</span>
                            <strong className="mono">{character.power}</strong>
                          </div>
                          <div>
                            <span className="kicker">location</span>
                            <strong>
                              {character.worldName} · {character.locationId}
                            </strong>
                          </div>
                          <div>
                            <span className="kicker">last seen</span>
                            <strong>{character.online ? 'online now' : timeAgo(character.lastSeen)}</strong>
                          </div>
                        </div>
                      )}

                      <div className="admin-subtabs">
                        <button
                          className={`chip-button ${mode === 'grants' ? 'active' : ''}`}
                          onClick={() => setMode('grants')}
                        >
                          Grants &amp; bag
                        </button>
                        <button
                          className={`chip-button ${mode === 'customize' ? 'active' : ''}`}
                          onClick={() => setMode('customize')}
                        >
                          Customize sheet
                        </button>
                      </div>

                      {mode === 'grants' && (
                        <div className="admin-grant-grid">
                          <div className="admin-grant">
                            <p className="kicker">gold</p>
                            <div className="admin-inline">
                              <input
                                type="number"
                                value={gold}
                                placeholder="e.g. 500 or -250"
                                aria-label="Gold adjustment"
                                onChange={(event) => setGold(event.target.value)}
                              />
                              <button
                                className="btn small primary"
                                disabled={busy || !character || !gold}
                                onClick={() =>
                                  void act(
                                    `/api/admin/characters/${encodeURIComponent(character!.id)}/gold`,
                                    { amount: Number(gold) },
                                    'Gold adjusted.',
                                  )
                                }
                              >
                                Adjust
                              </button>
                            </div>
                            <small className="fineprint">Negative values remove gold, never below zero.</small>
                          </div>

                          <div className="admin-grant">
                            <p className="kicker">experience</p>
                            <div className="admin-inline">
                              <input
                                type="number"
                                min={1}
                                value={xp}
                                placeholder="e.g. 5000"
                                aria-label="Experience grant"
                                onChange={(event) => setXp(event.target.value)}
                              />
                              <button
                                className="btn small primary"
                                disabled={busy || !character || !xp}
                                onClick={() =>
                                  void act(
                                    `/api/admin/characters/${encodeURIComponent(character!.id)}/xp`,
                                    { amount: Number(xp) },
                                    'Experience granted.',
                                  )
                                }
                              >
                                Grant
                              </button>
                            </div>
                            <small className="fineprint">Exact amount: no talent or event multiplier is applied.</small>
                          </div>

                          <div className="admin-grant">
                            <p className="kicker">item</p>
                            <div className="admin-inline admin-item-row">
                              <select
                                value={itemTemplate}
                                aria-label="Item template"
                                onChange={(event) => setItemTemplate(event.target.value)}
                              >
                                {items.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.name}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={itemRarity}
                                aria-label="Item rarity"
                                onChange={(event) => setItemRarity(event.target.value)}
                              >
                                {RARITY_OPTIONS.map((rarity) => (
                                  <option key={rarity} value={rarity}>
                                    {rarity}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="number"
                                min={1}
                                value={itemQty}
                                aria-label="Item quantity"
                                onChange={(event) => setItemQty(event.target.value)}
                              />
                              <button
                                className="btn small primary"
                                disabled={busy || !character || items.length === 0}
                                onClick={() =>
                                  void act(
                                    `/api/admin/characters/${encodeURIComponent(character!.id)}/items`,
                                    { templateId: itemTemplate, rarity: itemRarity, qty: Number(itemQty) },
                                    'Item delivered.',
                                  )
                                }
                              >
                                Give
                              </button>
                            </div>
                            <small className="fineprint">
                              Generated server-side at the chosen rarity; the inventory limit still applies.
                            </small>
                          </div>
                        </div>
                      )}

                      {mode === 'customize' && character && (
                        <CharacterCustomizer
                          charId={character.id}
                          adminId={adminId}
                          game={game}
                          onSaved={() => loadDetail(detail.user.id)}
                        />
                      )}
                    </>
                  )}

                  {!detail.user.banned && (
                    <div className="admin-ban-form">
                      <p className="kicker">ban account</p>
                      <div className="admin-inline">
                        <input
                          value={banReason}
                          maxLength={160}
                          placeholder="Reason recorded in the audit trail"
                          aria-label="Ban reason"
                          onChange={(event) => setBanReason(event.target.value)}
                        />
                        <input
                          type="number"
                          min={1}
                          value={banHours}
                          placeholder="hours (blank = permanent)"
                          aria-label="Ban duration in hours"
                          onChange={(event) => setBanHours(event.target.value)}
                        />
                        <button
                          className="btn small danger"
                          disabled={busy || banReason.trim().length < 3}
                          onClick={() => {
                            if (!window.confirm(`Ban ${detail.user.username}? Every session ends immediately.`)) return;
                            void act(
                              `/api/admin/players/${encodeURIComponent(detail.user.id)}/ban`,
                              {
                                reason: banReason.trim(),
                                ...(banHours ? { hours: Number(banHours) } : {}),
                              },
                              'Account banned.',
                            );
                          }}
                        >
                          Ban
                        </button>
                      </div>
                      <small className="fineprint">
                        Bans are account-wide: sign-in is refused and every live session is closed. Admins cannot be
                        banned until demoted.
                      </small>
                    </div>
                  )}

                  <p className="fineprint admin-note">
                    {selectedSummary?.activeName
                      ? `Active character: ${selectedSummary.activeName}.`
                      : 'No active character is selected on this account.'}{' '}
                    Operator actions are written to the audit trail with the acting character.
                  </p>
                </>
              )}
            </div>
          </div>
        )}
      </Panel>

      <Panel
        title="Operator activity"
          kicker={
            activityTotal === 0
              ? 'none yet'
              : `${Math.min(activity.length + olderActivity.length, activityTotal)} of ${activityTotal} recent actions`
          }
        >
          {activityTotal === 0 && activity.length + olderActivity.length === 0 ? (
            <Empty>No operator actions have been recorded yet.</Empty>
          ) : (
            <div className="admin-audit">
              {[...activity, ...olderActivity].map((entry) => (
                <div key={entry.id} className="admin-audit-row">
                  <span className={`admin-audit-kind ${entry.event}`}>
                    {ACTIVITY_LABEL[entry.event] ?? 'audit'}
                  </span>
                  <div>
                    <strong>{activityDetail(entry) || entry.event}</strong>
                    <small>
                      {entry.actor ?? 'system'} · {new Date(entry.at).toLocaleString()}
                    </small>
                  </div>
                </div>
              ))}
              {activity.length + olderActivity.length < activityTotal && (
                <div className="ladder-more">
                  <button
                    className="btn small ghost"
                    disabled={loadingActivity}
                    onClick={() => void loadOlderActivity()}
                  >
                    {loadingActivity
                      ? 'Loading older actions…'
                      : `Show older actions (${activityTotal - (activity.length + olderActivity.length)} more)`}
                  </button>
                  {activityError && <p className="fineprint ladder-error">{activityError}</p>}
                </div>
              )}
            </div>
          )}
        </Panel>
    </>
  );
}

/* ------------------------------------------------------- character editor --- */

const SHEET_DRAFT_KEY = 'aotm.admin.sheetDrafts';

/**
 * Stored drafts are untrusted browser data: keep only character ids mapped to
 * string fields, and only for the operator account that is signed in now.
 * Anything left under another account id (or by an older build that keyed
 * drafts by character alone) is not attributable and is ignored.
 */
function readSheetDrafts(adminId: string): Record<string, Record<string, string>> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SHEET_DRAFT_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const bucket = (parsed as Record<string, unknown>)[adminId];
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return {};
    const drafts: Record<string, Record<string, string>> = {};
    for (const [id, value] of Object.entries(bucket as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const fields = Object.entries(value as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      );
      if (fields.length > 0) drafts[id] = Object.fromEntries(fields);
    }
    return drafts;
  } catch {
    return {};
  }
}

/**
 * The sheet editor is remounted whenever the operator switches sub-tab or
 * character, so unsaved edits live here, keyed by character, and are mirrored
 * into browser storage so a reload keeps them too. Without this the form
 * silently reverted on a remount and the next Save posted values the server
 * already had — "No changes to save."
 *
 * Drafts belong to the signed-in operator account: signing in as somebody else
 * on the same browser must never restore a colleague's unsaved edits, so the
 * stored blob is one bucket per operator id and only the current bucket is
 * loaded. Loading prunes everything else, including unscoped drafts written by
 * earlier builds.
 *
 * Only fields that differ from the server sheet are stored, so a draft never
 * freezes an untouched value that someone else has since changed.
 */
let sheetDraftOwner = '';
let sheetDrafts = new Map<string, Record<string, string>>();

function activateSheetDrafts(adminId: string): void {
  if (sheetDraftOwner === adminId) return;
  sheetDraftOwner = adminId;
  sheetDrafts = new Map(Object.entries(readSheetDrafts(adminId)));
  persistSheetDrafts();
}

function persistSheetDrafts(): void {
  if (!sheetDraftOwner) return;
  try {
    const entries = Object.fromEntries(sheetDrafts);
    localStorage.setItem(
      SHEET_DRAFT_KEY,
      Object.keys(entries).length > 0 ? JSON.stringify({ [sheetDraftOwner]: entries }) : '{}',
    );
  } catch {
    // Storage can be unavailable or full; the draft then survives remounts only.
  }
}

function storeSheetDraft(adminId: string, id: string, fields: Record<string, string> | null): void {
  activateSheetDrafts(adminId);
  if (fields && Object.keys(fields).length > 0) sheetDrafts.set(id, fields);
  else sheetDrafts.delete(id);
  persistSheetDrafts();
}

/** The subset of the form that no longer matches the server sheet. */
function sheetDiff(snapshot: Record<string, string>, form: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(form).filter(([key, value]) => (snapshot[key] ?? '') !== value));
}

const SHEET_NUMBER_KEYS = [
  'potential',
  'level',
  'xp',
  'skillPoints',
  'attributePoints',
  'prestige',
  'factionRank',
  'factionRep',
];

/** The server's values as the editable strings the form renders. */
function sheetSnapshot(next: AdminCustomization): Record<string, string> {
  return {
    name: next.name,
    species: next.species,
    origin: next.origin,
    background: next.background,
    alignment: next.alignment,
    talent: next.talent,
    physique: next.physique,
    bloodline: next.bloodline,
    potential: String(next.potential),
    level: String(next.level),
    xp: String(next.xp),
    skillPoints: String(next.skillPoints),
    attributePoints: String(next.attributePoints),
    prestige: String(next.prestige),
    faction: next.faction ?? '',
    factionRank: String(next.factionRank),
    factionRep: String(next.factionRep),
    titles: next.titles.join(', '),
    ...Object.fromEntries(next.catalog.professions.map((key) => [`pro.${key}`, String(next.professions[key] ?? 0)])),
    ...Object.fromEntries(
      next.catalog.attributes.map((attr) => [`attr.${attr.key}`, String(next.attrs[attr.key] ?? 0)]),
    ),
  };
}

/** Human label for a form key, used when a numeric field cannot be parsed. */
function sheetKeyLabel(data: AdminCustomization, key: string): string {
  if (key.startsWith('attr.')) {
    return data.catalog.attributes.find((attr) => attr.key === key.slice(5))?.label ?? key.slice(5);
  }
  if (key.startsWith('pro.')) return key.slice(4);
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (first) => first.toUpperCase());
}

function CharacterCustomizer({
  charId,
  adminId,
  game,
  onSaved,
}: {
  charId: string;
  adminId: string;
  game: GameApi;
  onSaved: () => Promise<void> | void;
}) {
  const [data, setData] = useState<AdminCustomization | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [restored, setRestored] = useState(false);
  const [abilityQuery, setAbilityQuery] = useState('');
  const [abilityTree, setAbilityTree] = useState('all');

  const fill = useCallback(
    (next: AdminCustomization, keepDraft: boolean) => {
      activateSheetDrafts(adminId);
      const snapshot = sheetSnapshot(next);
      const draft = keepDraft ? sheetDrafts.get(next.id) : undefined;
      setData(next);
      setForm(draft ? { ...snapshot, ...draft } : snapshot);
      setRestored(Boolean(draft));
    },
    [adminId],
  );

  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    void http<{ customization: AdminCustomization }>(
      `/api/admin/characters/${encodeURIComponent(charId)}/customization`,
    )
      .then((result) => {
        if (alive) fill(result.customization, true);
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err, 'Could not read that character.'));
      });
    return () => {
      alive = false;
    };
  }, [charId, fill]);

  const trees = useMemo(() => [...new Set((data?.abilities ?? []).map((entry) => entry.tree))], [data]);

  const abilities = useMemo(() => {
    const needle = abilityQuery.trim().toLowerCase();
    return (data?.abilities ?? []).filter(
      (entry) =>
        (abilityTree === 'all' || entry.tree === abilityTree) &&
        (!needle || entry.name.toLowerCase().includes(needle) || entry.id.includes(needle)),
    );
  }, [data, abilityQuery, abilityTree]);

  const snapshot = useMemo(() => (data ? sheetSnapshot(data) : {}), [data]);
  // Only the operator's real edits are sent, so an untouched field can never
  // make the whole patch a no-op or trip validation on a stale value.
  const dirtyKeys = useMemo(
    () => Object.keys(snapshot).filter((key) => (form[key] ?? '') !== snapshot[key]),
    [snapshot, form],
  );

  const set = (key: string) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = event.target.value;
    setForm((previous) => {
      const next = { ...previous, [key]: value };
      // Keep the edit across a remount and a page reload; clearing the field
      // back to the server's value drops the draft entry again.
      if (data) storeSheetDraft(adminId, data.id, sheetDiff(snapshot, next));
      return next;
    });
    setError('');
  };

  function numberValue(key: string): number | null {
    if (form[key] === undefined || form[key] === '') return null;
    const value = Number(form[key]);
    return Number.isFinite(value) ? value : null;
  }

  async function save(): Promise<void> {
    if (!data) return;
    if (dirtyKeys.length === 0) {
      game.toast('Nothing to save — the sheet already matches the server.', 'info');
      return;
    }
    const body: Record<string, unknown> = {};
    const attrs: Record<string, number> = {};
    const professions: Record<string, number> = {};
    for (const key of dirtyKeys) {
      const raw = form[key] ?? '';
      if (key === 'titles') {
        body.titles = raw
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean);
        continue;
      }
      if (key.startsWith('attr.') || key.startsWith('pro.') || SHEET_NUMBER_KEYS.includes(key)) {
        const value = Number(raw);
        if (raw.trim() === '' || !Number.isFinite(value)) {
          setError(`${sheetKeyLabel(data, key)} needs a number.`);
          return;
        }
        if (key.startsWith('attr.')) attrs[key.slice(5)] = value;
        else if (key.startsWith('pro.')) professions[key.slice(4)] = value;
        else body[key] = value;
        continue;
      }
      body[key] = key === 'name' ? raw.trim() : raw;
    }
    if (Object.keys(attrs).length > 0) body.attrs = attrs;
    if (Object.keys(professions).length > 0) body.professions = professions;
    setBusy(true);
    setError('');
    try {
      const result = await http<{ customization: AdminCustomization; changes: string[]; message: string }>(
        `/api/admin/characters/${encodeURIComponent(charId)}/customization`,
        body,
      );
      storeSheetDraft(adminId, result.customization.id, null);
      fill(result.customization, false);
      game.toast(result.message, result.changes.length > 0 ? 'good' : 'info');
      await onSaved();
    } catch (err) {
      setError(errorMessage(err, 'Could not save that character.'));
    } finally {
      setBusy(false);
    }
  }

  function discard(): void {
    if (!data) return;
    storeSheetDraft(adminId, data.id, null);
    fill(data, false);
    setError('');
  }

  async function setAbility(entry: AdminAbilityEntry, action: 'learn' | 'forget'): Promise<void> {
    let mastery: number | undefined;
    if (action === 'learn') {
      mastery = numberValue(`ability.${entry.id}`) ?? entry.mastery;
      if (!Number.isInteger(mastery) || mastery < 0) {
        setError('Mastery must be a whole number of at least 0.');
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      const result = await http<{ customization: AdminCustomization; message: string }>(
        `/api/admin/characters/${encodeURIComponent(charId)}/abilities`,
        { abilityId: entry.id, action, ...(mastery === undefined ? {} : { mastery }) },
      );
      fill(result.customization, false);
      game.toast(result.message, action === 'learn' ? 'good' : 'info');
      await onSaved();
    } catch (err) {
      setError(errorMessage(err, 'Could not change that ability.'));
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return error ? <p className="admin-error">{error}</p> : <Empty>Reading that character's sheet…</Empty>;
  }

  const species = data.catalog.species.find((entry) => entry.id === form.species);
  const origin = data.catalog.origins.find((entry) => entry.id === form.origin);
  const background = data.catalog.backgrounds.find((entry) => entry.id === form.background);
  const talent = data.catalog.talents.find((entry) => entry.id === form.talent);
  const physique = data.catalog.physiques.find((entry) => entry.id === form.physique);
  const bloodline = data.catalog.bloodlines.find((entry) => entry.id === form.bloodline);
  const faction = data.catalog.factions.find((entry) => entry.id === form.faction);
  const trained = data.abilities.filter((entry) => entry.learned).length;

  return (
    <div className="admin-customizer">
      <p className="kicker admin-custom-kicker">identity</p>
      <div className="admin-custom-grid">
        <label className="admin-field">
          <span>Name</span>
          <input value={form.name} maxLength={16} onChange={set('name')} />
          <small className="admin-range">3–16 characters; uniqueness is checked on the server.</small>
        </label>
        <label className="admin-field">
          <span>Race / species</span>
          <select value={form.species} onChange={set('species')}>
            {data.catalog.species.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <small className="admin-range">{species?.note}</small>
        </label>
        <label className="admin-field">
          <span>Origin world</span>
          <select value={form.origin} onChange={set('origin')}>
            {data.catalog.origins.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <small className="admin-range">{origin?.note}</small>
        </label>
        <label className="admin-field">
          <span>Background</span>
          <select value={form.background} onChange={set('background')}>
            {data.catalog.backgrounds.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <small className="admin-range">{background?.note}</small>
        </label>
        <label className="admin-field">
          <span>Alignment</span>
          <select value={form.alignment} onChange={set('alignment')}>
            {data.catalog.alignments.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
          <small className="admin-range">Cosmetic leaning; shown on the character sheet.</small>
        </label>
      </div>

      <p className="kicker admin-custom-kicker">fate</p>
      <div className="admin-custom-grid">
        <label className="admin-field">
          <span>Talent</span>
          <select value={form.talent} onChange={set('talent')}>
            {data.catalog.talents.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <small className="admin-range">
            {talent?.note} · {talent?.description}
          </small>
        </label>
        <label className="admin-field">
          <span>Physique</span>
          <select value={form.physique} onChange={set('physique')}>
            {data.catalog.physiques.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <small className="admin-range">{physique?.note}</small>
        </label>
        <label className="admin-field">
          <span>Bloodline</span>
          <select value={form.bloodline} onChange={set('bloodline')}>
            {data.catalog.bloodlines.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <small className="admin-range">{bloodline?.note}</small>
        </label>
        <label className="admin-field">
          <span>Potential</span>
          <input type="number" min={0.5} step={0.01} value={form.potential} onChange={set('potential')} />
          <small className="admin-range">0.5 or more · multiplies all experience with the talent.</small>
        </label>
      </div>

      <p className="kicker admin-custom-kicker">progression</p>
      <div className="admin-custom-grid">
        <label className="admin-field">
          <span>Level</span>
          <input type="number" min={1} value={form.level} onChange={set('level')} />
          <small className="admin-range">1 or more · does not grant titles or refill health.</small>
        </label>
        <label className="admin-field">
          <span>Experience</span>
          <input type="number" min={0} value={form.xp} onChange={set('xp')} />
          <small className="admin-range">Must stay below the current level's requirement.</small>
        </label>
        <label className="admin-field">
          <span>Skill points</span>
          <input type="number" min={0} value={form.skillPoints} onChange={set('skillPoints')} />
          <small className="admin-range">Spendable on trainers.</small>
        </label>
        <label className="admin-field">
          <span>Attribute points</span>
          <input type="number" min={0} value={form.attributePoints} onChange={set('attributePoints')} />
          <small className="admin-range">Spendable on the character sheet.</small>
        </label>
        <label className="admin-field">
          <span>Prestige</span>
          <input type="number" min={0} value={form.prestige} onChange={set('prestige')} />
          <small className="admin-range">Seasonal standing; no cap in the sheet.</small>
        </label>
      </div>

      <p className="kicker admin-custom-kicker">attributes</p>
      <div className="admin-custom-grid admin-attr-grid">
        {data.catalog.attributes.map((attr) => (
          <label key={attr.key} className="admin-field">
            <span>{attr.label}</span>
            <input type="number" min={1} value={form[`attr.${attr.key}`] ?? '1'} onChange={set(`attr.${attr.key}`)} />
            <small className="admin-range">{attr.key}</small>
          </label>
        ))}
      </div>

      <p className="kicker admin-custom-kicker">professions &amp; standing</p>
      <div className="admin-custom-grid">
        {data.catalog.professions.map((key) => (
          <label key={key} className="admin-field">
            <span>{key}</span>
            <input type="number" min={0} value={form[`pro.${key}`] ?? '0'} onChange={set(`pro.${key}`)} />
            <small className="admin-range">0 or more ranks</small>
          </label>
        ))}
        <label className="admin-field">
          <span>Faction</span>
          <select value={form.faction} onChange={set('faction')}>
            <option value="">No faction</option>
            {data.catalog.factions.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <small className="admin-range">
            {faction ? `${faction.ranks.map((rank) => rank.name).join(' → ')}` : 'Unaligned'}
          </small>
        </label>
        <label className="admin-field">
          <span>Faction reputation</span>
          <input type="number" min={0} value={form.factionRep} onChange={set('factionRep')} />
          <small className="admin-range">0 or more</small>
        </label>
        <label className="admin-field">
          <span>Faction rank</span>
          <input type="number" min={0} max={4} value={form.factionRank} onChange={set('factionRank')} />
          <small className="admin-range">0–4 · the rank the sheet displays</small>
        </label>
      </div>

      <p className="kicker admin-custom-kicker">titles</p>
      <label className="admin-field">
        <span>Awarded titles</span>
        <textarea
          value={form.titles ?? ''}
          maxLength={1200}
          placeholder="Comma separated, e.g. Initiate of the Collapse, Marshal of the Thornwall"
          onChange={set('titles')}
        />
        <small className="admin-range">Up to 40 titles; duplicates and blanks are dropped on save.</small>
      </label>

      <div className="admin-custom-section">
        <div className="admin-custom-head">
          <p className="kicker">
            techniques · {trained}/{data.abilities.length} known
          </p>
          <input
            className="admin-search"
            value={abilityQuery}
            placeholder="Search arts"
            aria-label="Search abilities"
            onChange={(event) => setAbilityQuery(event.target.value)}
          />
        </div>
        <div className="admin-kind-tabs admin-tree-tabs">
          <button
            className={`chip-button ${abilityTree === 'all' ? 'active' : ''}`}
            onClick={() => setAbilityTree('all')}
          >
            All
          </button>
          {trees.map((tree) => (
            <button
              key={tree}
              className={`chip-button ${abilityTree === tree ? 'active' : ''}`}
              onClick={() => setAbilityTree(tree)}
            >
              {tree}
            </button>
          ))}
        </div>
        <div className="admin-ability-list">
          {abilities.length === 0 && <Empty>No art matches that search.</Empty>}
          {abilities.map((entry) => (
            <div key={entry.id} className={`admin-ability-row ${entry.learned ? 'learned' : ''}`}>
              <div className="admin-ability-copy">
                <strong>{entry.name}</strong>
                <small>
                  {entry.tree} · {entry.category} · {entry.rarity} · L{entry.minLevel}
                  {entry.learned ? ` · mastery ${entry.mastery} · ${entry.uses} uses` : ''}
                </small>
              </div>
              {entry.learned && (
                <input
                  type="number"
                  min={0}
                  aria-label={`${entry.name} mastery`}
                  value={form[`ability.${entry.id}`] ?? String(entry.mastery)}
                  onChange={set(`ability.${entry.id}`)}
                />
              )}
              <button
                className={`btn tiny ${entry.learned ? 'ghost' : 'primary'}`}
                disabled={busy}
                onClick={() => void setAbility(entry, entry.learned ? 'forget' : 'learn')}
              >
                {entry.learned ? 'Forget' : 'Learn'}
              </button>
              {entry.learned && (
                <button className="btn tiny ghost" disabled={busy} onClick={() => void setAbility(entry, 'learn')}>
                  Set mastery
                </button>
              )}
            </div>
          ))}
        </div>
        <p className="fineprint admin-custom-note">
          Teaching an art does not spend skill points; mastery 0 or more feeds the power rating immediately. Forgetting
          removes the art from the character, not from the content registry.
        </p>
      </div>

      <div className="admin-custom-footer">
        {error && <p className="admin-error">{error}</p>}
        <button
          className="btn primary"
          disabled={busy || dirtyKeys.length === 0}
          onClick={() => void save()}
          title={dirtyKeys.length === 0 ? 'Nothing has changed on this sheet yet.' : undefined}
        >
          {dirtyKeys.length > 0
            ? `Save ${dirtyKeys.length} change${dirtyKeys.length === 1 ? '' : 's'}`
            : 'No changes to save'}
        </button>
        <button className="btn ghost" disabled={busy || dirtyKeys.length === 0} onClick={discard}>
          Discard edits
        </button>
        <span className="fineprint">
          {restored ? 'Unsaved edits restored. ' : ''}
          Only the fields you changed are sent; race, fate, attributes, points, professions, titles and faction are
          written in one audited transaction. Edits stay on this device across a page reload until you save or discard
          them, and are restored only for the operator account that made them. Changing race does not re-apply its
          creation-time attribute modifiers — edit attributes directly.
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- event manager --- */

function EventManager({ game, boot }: { game: GameApi; boot: PanelProps['boot'] }) {
  const [overview, setOverview] = useState<AdminEventsOverview | null>(null);
  const [olderEvents, setOlderEvents] = useState<LiveEventView[]>([]);
  const [eventsTotal, setEventsTotal] = useState(0);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [kind, setKind] = useState<LiveEventKind>('xp');
  const [label, setLabel] = useState('Double experience');
  const [multiplier, setMultiplier] = useState('2');
  const [worldId, setWorldId] = useState('');
  const [duration, setDuration] = useState('120');
  const [startsIn, setStartsIn] = useState('0');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await http<AdminEventsOverview>('/api/admin/events');
      setOverview(data);
      setOlderEvents([]);
      setEventsTotal(data.eventsTotal ?? data.total ?? data.events.length);
    } catch (err) {
      setError(errorMessage(err, 'Could not load live events.'));
    } finally {
      setBusy(false);
    }
  }, []);

  const loadOlderEvents = useCallback(async () => {
    const allEvents = [...(overview?.events ?? []), ...olderEvents];
    const last = allEvents[allEvents.length - 1];
    if (!last || loadingEvents) return;
    setLoadingEvents(true);
    try {
      const data = await http<{ events: LiveEventView[]; total: number; pageSize: number }>(
        `/api/admin/events?limit=50&before=${encodeURIComponent(`${last.startsAt}:${last.createdAt}:${last.id}`)}`,
      );
      setOlderEvents((rows) => {
        const seen = new Set([...(overview?.events ?? []), ...rows].map((event) => event.id));
        return [...rows, ...data.events.filter((event) => !seen.has(event.id))];
      });
      setEventsTotal(data.total ?? eventsTotal);
    } catch (err) {
      setError(errorMessage(err, 'Could not load older events.'));
    } finally {
      setLoadingEvents(false);
    }
  }, [overview, olderEvents, loadingEvents, eventsTotal]);

  useEffect(() => {
    void load();
  }, [load]);

  function preset(nextKind: LiveEventKind, nextLabel: string, nextMultiplier: string, hours: string): void {
    setKind(nextKind);
    setLabel(nextLabel);
    setMultiplier(nextMultiplier);
    setDuration(String(Math.round(Number(hours) * 60)));
    setStartsIn('0');
  }

  async function create(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await http<{ message?: string }>('/api/admin/events', {
        kind,
        label,
        note,
        multiplier: Number(multiplier),
        ...(worldId ? { worldId } : {}),
        durationMinutes: Number(duration),
        startsInMinutes: Number(startsIn),
      });
      game.toast(result.message ?? 'Event created.', 'good');
      await load();
    } catch (err) {
      setError(errorMessage(err, 'Could not create that event.'));
    } finally {
      setBusy(false);
    }
  }

  async function end(event: LiveEventView): Promise<void> {
    if (!window.confirm(`End “${event.label}” now?`)) return;
    setBusy(true);
    setError('');
    try {
      const result = await http<{ message?: string }>(`/api/admin/events/${encodeURIComponent(event.id)}/end`, {});
      game.toast(result.message ?? 'Event ended.', 'info');
      await load();
    } catch (err) {
      setError(errorMessage(err, 'Could not end that event.'));
    } finally {
      setBusy(false);
    }
  }

  const active = overview?.active ?? [];

  return (
    <>
      {error && <p className="admin-error">{error}</p>}

      <Panel title="Run an event" kicker="live modifiers, applied server-side">
        <div className="admin-presets">
          <button className="chip-button" onClick={() => preset('xp', 'Double experience', '2', '2')}>
            Double XP · 2h
          </button>
          <button className="chip-button" onClick={() => preset('gold', 'Double gold', '2', '2')}>
            Double gold · 2h
          </button>
          <button className="chip-button" onClick={() => preset('drops', 'Double drops', '2', '1')}>
            Double drops · 1h
          </button>
          <button className="chip-button" onClick={() => preset('war', 'Double war contribution', '2', '2')}>
            Double war · 2h
          </button>
          <button className="chip-button" onClick={() => preset('quest', 'Double quest gold', '2', '2')}>
            Double quest gold · 2h
          </button>
          <button className="chip-button" onClick={() => preset('xp', 'Triple experience weekend', '3', '48')}>
            Triple XP · 48h
          </button>
        </div>

        <form className="admin-event-form" onSubmit={create}>
          <label className="admin-field">
            <span>Channel</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as LiveEventKind)}>
              {(overview?.kinds ?? [{ kind: 'xp', label: 'Experience boost', short: 'XP', unit: 'experience' }]).map(
                (entry) => (
                  <option key={entry.kind} value={entry.kind}>
                    {entry.label}
                  </option>
                ),
              )}
            </select>
            <small className="admin-range">Multiplies XP, combat gold or drop chance.</small>
          </label>
          <label className="admin-field">
            <span>Label</span>
            <input value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} />
            <small className="admin-range">Shown to players in the header and in chat.</small>
          </label>
          <label className="admin-field">
            <span>Multiplier</span>
            <input
              type="number"
              min={1.1}
              step={0.1}
              value={multiplier}
              onChange={(event) => setMultiplier(event.target.value)}
            />
            <small className="admin-range">2 = double. At least 1.1 per event.</small>
          </label>
          <label className="admin-field">
            <span>Scope</span>
            <select value={worldId} onChange={(event) => setWorldId(event.target.value)}>
              <option value="">Every world</option>
              {boot.worlds.map((world) => (
                <option key={world.id} value={world.id}>
                  {world.name}
                </option>
              ))}
            </select>
            <small className="admin-range">A world event applies only to characters in that world.</small>
          </label>
          <label className="admin-field">
            <span>Duration (minutes)</span>
            <input type="number" min={5} value={duration} onChange={(event) => setDuration(event.target.value)} />
            <small className="admin-range">At least 5 minutes.</small>
          </label>
          <label className="admin-field">
            <span>Starts in (minutes)</span>
            <input type="number" min={0} value={startsIn} onChange={(event) => setStartsIn(event.target.value)} />
            <small className="admin-range">0 starts it now; anything else schedules it.</small>
          </label>
          <label className="admin-field admin-event-note">
            <span>Note (optional)</span>
            <input
              value={note}
              maxLength={200}
              placeholder="Why this event is running"
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="admin-event-submit">
            <button className="btn primary" type="submit" disabled={busy}>
              {Number(startsIn) > 0 ? 'Schedule event' : 'Start event'}
            </button>
            <span className="fineprint">
              {active.length > 0
                ? `${active.length} event${active.length === 1 ? '' : 's'} live right now.`
                : 'No events are live right now.'}
            </span>
          </div>
        </form>
      </Panel>

      <Panel
        title="Event schedule"
        kicker={
          eventsTotal === 0 && (overview?.events.length ?? 0) + olderEvents.length === 0
            ? 'none yet'
            : `${Math.min((overview?.events.length ?? 0) + olderEvents.length, eventsTotal)} of ${eventsTotal} shown`
        }
      >
        {!overview && !error && <Empty>Reading the event ledger…</Empty>}
        {overview && eventsTotal === 0 && (overview.events.length + olderEvents.length === 0) && (
          <Empty>No events have been run yet.</Empty>
        )}
        {overview && ((overview.events.length > 0) || olderEvents.length > 0 || eventsTotal > 0) && (
          <div className="admin-event-list">
            {[...(overview?.events ?? []), ...olderEvents].map((event) => (
              <div key={event.id} className={`admin-event-row ${event.status}`}>
                <span className={`admin-event-kind ${event.kind}`}>{event.kindLabel}</span>
                <div className="admin-event-copy">
                  <strong>
                    {event.label} <span className="mono">×{event.multiplier}</span>
                  </strong>
                  <small>
                    {event.worldName ?? 'every world'} · {when(event.startsAt)} → {when(event.endsAt)}
                    {event.status === 'active' ? ` · ${remaining(event.remainingMs)} left` : ''}
                    {' · '}
                    {event.source === 'rotation' ? 'rotation' : 'operator'}
                    {event.createdBy ? ` · ${event.createdBy}` : ''}
                  </small>
                  {event.note && <small className="fineprint">{event.note}</small>}
                </div>
                <div className="admin-event-actions">
                  <Chip
                    color={
                      event.status === 'active'
                        ? 'var(--good)'
                        : event.status === 'scheduled'
                          ? 'var(--gold)'
                          : 'var(--ink-2)'
                    }
                  >
                    {event.status}
                  </Chip>
                  {event.status !== 'ended' && (
                    <button className="btn tiny ghost" disabled={busy} onClick={() => void end(event)}>
                      End now
                    </button>
                  )}
                </div>
              </div>
            ))}
            {(overview?.events.length ?? 0) + olderEvents.length < eventsTotal && (
              <div className="ladder-more">
                <button
                  className="btn small ghost"
                  disabled={loadingEvents}
                  onClick={() => void loadOlderEvents()}
                >
                  {loadingEvents
                    ? 'Loading older events…'
                    : `Show more events (${eventsTotal - ((overview?.events.length ?? 0) + olderEvents.length)} more)`}
                </button>
                {error && <p className="fineprint ladder-error">{error}</p>}
              </div>
            )}
          </div>
        )}
      </Panel>
    </>
  );
}

/* -------------------------------------------------------------- beta report --- */

function BetaReport() {
  const [overview, setOverview] = useState<AdminBetaOverview | null>(null);
  const [days, setDays] = useState(14);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (windowDays: number) => {
    setBusy(true);
    setError('');
    try {
      setOverview(await http<AdminBetaOverview>(`/api/admin/beta?days=${windowDays}`));
    } catch (err) {
      setError(errorMessage(err, 'Could not load the beta report.'));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load(days);
  }, [days, load]);

  const accounts = overview?.funnel[0]?.users ?? 0;
  const activity = overview?.activity ?? [];
  const peak = Math.max(1, ...activity.map((day) => day.users));
  const combat = overview?.balance.combat;
  const economy = overview?.balance.economy;
  const characters = Math.max(1, economy?.characters ?? 1);

  return (
    <>
      {error && <p className="admin-error">{error}</p>}

      <Panel
        title="Onboarding funnel"
        kicker={overview ? `${overview.windowDays} days · ${accounts} accounts` : 'loading'}
      >
        <div className="admin-kind-tabs">
          {[7, 14, 30].map((option) => (
            <button
              key={option}
              className={`chip-button ${days === option ? 'active' : ''}`}
              disabled={busy}
              onClick={() => setDays(option)}
            >
              {option} days
            </button>
          ))}
        </div>
        {!overview && !error && <Empty>Reading the telemetry window…</Empty>}
        {overview && accounts === 0 && <Empty>No account started inside this window.</Empty>}
        {overview && accounts > 0 && (
          <div className="beta-funnel">
            {overview.funnel.map((step) => (
              <div key={step.step} className="beta-row">
                <span className="beta-row-label">{step.label}</span>
                <span className="beta-bar">
                  <i style={{ width: `${Math.max(2, Math.round((step.users / accounts) * 100))}%` }} />
                </span>
                <strong>{step.users}</strong>
                <small>{step.conversion === null ? 'start' : `${step.conversion}%`}</small>
              </div>
            ))}
          </div>
        )}
        <p className="fineprint">
          Each row counts distinct accounts that reached that step after the window opened. The steps are fixed in
          order, so a later row is not a subset of the one above. No name, e-mail, IP or chat text is stored.
        </p>
      </Panel>

      <Panel title="Balance sweep" kicker="plain counts, not a model">
        {!overview && !error && <Empty>Loading the balance sweep…</Empty>}
        {overview && (
          <>
            <div className="beta-figures">
              <div>
                <strong>{combat?.started ?? 0}</strong>
                <span>fights</span>
              </div>
              <div>
                <strong>{combat?.winRate === null || combat === undefined ? '—' : `${combat.winRate}%`}</strong>
                <span>win rate</span>
              </div>
              <div>
                <strong>{(economy?.avgGold ?? 0).toLocaleString()}</strong>
                <span>average gold</span>
              </div>
              <div>
                <strong>{economy?.openListings ?? 0}</strong>
                <span>open listings</span>
              </div>
            </div>
            <div className="beta-funnel">
              {overview.balance.levels.map((band) => (
                <div key={band.band} className="beta-row">
                  <span className="beta-row-label">level {band.band}</span>
                  <span className="beta-bar">
                    <i style={{ width: `${Math.max(2, Math.round((band.count / characters) * 100))}%` }} />
                  </span>
                  <strong>{band.count}</strong>
                  <small>chars</small>
                </div>
              ))}
            </div>
            <p className="fineprint">
              {combat?.victories ?? 0} wins and {combat?.defeats ?? 0} losses among those fights;{' '}
              {economy?.characters ?? 0} characters hold {(economy?.gold ?? 0).toLocaleString()} gold in total. Bands
              count all characters, not only those active in the window.
            </p>
          </>
        )}
      </Panel>

      <Panel title="Active accounts" kicker="unique accounts with an event that day">
        {activity.length === 0 && <Empty>No activity in this window.</Empty>}
        {activity.length > 0 && (
          <div className="beta-days">
            {activity.map((day) => (
              <div key={day.day} className="beta-day">
                <span className="mono">{day.day}</span>
                <span className="beta-day-bar">
                  <i style={{ width: `${Math.round((day.users / peak) * 100)}%` }} />
                </span>
                <strong>{day.users}</strong>
              </div>
            ))}
          </div>
        )}
        <p className="fineprint">
          {overview ? `${overview.telemetry.events.toLocaleString()} telemetry rows` : 'A bounded window of rows'} are
          kept in this database and pruned after the retention period. The same report is printed by{' '}
          <code>npm run beta:report</code>.
        </p>
      </Panel>
    </>
  );
}

/* ------------------------------------------------------------------- panel --- */

export default function AdminPanel({ game, boot, me }: PanelProps) {
  const [section, setSection] = useState<'content' | 'players' | 'events' | 'beta' | 'paperdoll'>('content');

  return (
    <div className="admin-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">operator tools · control room</p>
          <h1 className="display">Admin</h1>
          <p className="lede">
            Tune live content, manage the accounts playing it, and run timed reward events. Every change is validated
            server-side and written to the audit trail.
          </p>
        </div>
        <div className="admin-kind-tabs admin-section-tabs">
          <button
            className={`chip-button ${section === 'content' ? 'active' : ''}`}
            onClick={() => setSection('content')}
          >
            Content
          </button>
          <button
            className={`chip-button ${section === 'players' ? 'active' : ''}`}
            onClick={() => setSection('players')}
          >
            Players
          </button>
          <button
            className={`chip-button ${section === 'events' ? 'active' : ''}`}
            onClick={() => setSection('events')}
          >
            Events
          </button>
          <button className={`chip-button ${section === 'beta' ? 'active' : ''}`} onClick={() => setSection('beta')}>
            Beta
          </button>
          <button
            className={`chip-button ${section === 'paperdoll' ? 'active' : ''}`}
            onClick={() => setSection('paperdoll')}
          >
            Paperdoll
          </button>
        </div>
      </header>

      {section === 'content' && <ContentStudio game={game} />}
      {section === 'players' && <PlayerManager game={game} adminId={me.user.id} />}
      {section === 'events' && <EventManager game={game} boot={boot} />}
      {section === 'beta' && <BetaReport />}
      {section === 'paperdoll' && <PaperdollStudio boot={boot} />}
    </div>
  );
}
