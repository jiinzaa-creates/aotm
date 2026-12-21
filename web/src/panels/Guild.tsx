import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Bar,
  Chip,
  ConfirmDialog,
  Empty,
  Panel,
  SearchInput,
  Segmented,
  Sigil,
  Toolbar,
  makeMatcher,
  timeAgo,
  useUiPref,
  useUnsavedWarning,
  type SegmentedOption,
} from '../ui.tsx';
import { reconcileTextDraft } from '../drafts.ts';
import { AvatarCard } from '../components/AvatarCard.tsx';
import { CompanionChip } from '../components/CompanionChip.tsx';
import { PrestigePips } from '../components/PrestigePips.tsx';
import { http } from '../api.ts';
import { localText, relativeText, resetText } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';
import type {
  ExpeditionContributorView,
  ExpeditionContributorsPage,
  ExpeditionHistoryPage,
  ExpeditionHistoryView,
  ExpeditionView,
  GuildBankLogPage,
  GuildBankLogView,
  GuildInviteView,
  GuildView,
} from '../types.ts';
import './social-kit.css';

const RANK_ORDER: Record<string, number> = { leader: 4, officer: 3, member: 2, recruit: 1 };

const RANK_TONE: Record<string, string> = {
  leader: 'var(--gold)',
  officer: 'var(--accent)',
  member: 'var(--accent)',
  recruit: 'var(--muted)',
};

const RANK_LABELS: Record<string, string> = {
  officer: 'officer',
  member: 'member',
  recruit: 'recruit',
};

const LOG_LABELS: Record<string, string> = {
  deposit: 'deposited',
  withdraw: 'withdrew',
  gold_deposit: 'banked',
  gold_spend: 'spent',
  founded: 'founded',
  member_join: 'joined',
  member_leave: 'left',
  member_kick: 'removed',
  member_rank: 'changed the rank of',
  member_transfer: 'handed leadership to',
};

type GuildTab = 'roster' | 'vault' | 'missions' | 'expedition' | 'manage';

type Confirm =
  | { kind: 'kick'; charId: string; name: string }
  | { kind: 'rank'; charId: string; name: string; rank: string; rankName: string }
  | { kind: 'transfer'; charId: string; name: string }
  | { kind: 'disband' }
  | { kind: 'leave' }
  | null;

export default function GuildPanel({ game }: PanelProps) {
  const state = game.state!;
  const character = state.character;
  const { onSocial } = game;
  const [guild, setGuild] = useState<GuildView | null>(null);
  const [invites, setInvites] = useState<GuildInviteView[]>([]);
  // The shared weekly job is its own read: the guild payload keeps its shape.
  const [expedition, setExpedition] = useState<ExpeditionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [motto, setMotto] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [mottoNotice, setMottoNotice] = useState('');
  const [announcementNotice, setAnnouncementNotice] = useState('');
  const serverMotto = useRef<string | null>(null);
  const serverAnnouncement = useRef<string | null>(null);
  const [gold, setGold] = useState(100);
  const [confirm, setConfirm] = useState<Confirm>(null);

  const [tab, setTab] = useUiPref<GuildTab>('guild.tab', 'roster');
  const [memberQuery, setMemberQuery] = useUiPref('guild.memberSearch', '');
  const [vaultQuery, setVaultQuery] = useUiPref('guild.vaultSearch', '');
  const [logAll, setLogAll] = useUiPref('guild.logAll', false);
  // Movements older than the newest page, read by cursor as the leader asks.
  const [olderLog, setOlderLog] = useState<GuildBankLogView[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');
  // Settled weeks older than the newest page, read by cursor as the leader asks.
  const [olderHistory, setOlderHistory] = useState<ExpeditionHistoryView[]>([]);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);
  const [olderHistoryError, setOlderHistoryError] = useState('');
  const [historyDone, setHistoryDone] = useState(false);
  // Contributors below the first page of the current week, read by cursor.
  const [olderContributors, setOlderContributors] = useState<ExpeditionContributorView[]>([]);
  const [loadingMoreContributors, setLoadingMoreContributors] = useState(false);
  const [contributorsError, setContributorsError] = useState('');
  const [contributorsDone, setContributorsDone] = useState(false);
  // Contributors below the first page of each settled week, keyed by week cursor.
  const [olderWeekContributors, setOlderWeekContributors] = useState<Record<string, ExpeditionContributorView[]>>({});
  const [loadingWeekContributors, setLoadingWeekContributors] = useState('');
  const [weekContributorsError, setWeekContributorsError] = useState('');
  const [weekContributorsDone, setWeekContributorsDone] = useState<Record<string, boolean>>({});

  const loadExpedition = useCallback(async () => {
    try {
      const data = await http<{ expedition: ExpeditionView | null }>('/api/guild/expedition');
      setExpedition(data.expedition);
      // A fresh week or a pushed change starts again from the newest page.
      setOlderHistory([]);
      setOlderHistoryError('');
      setHistoryDone(false);
      setOlderContributors([]);
      setContributorsError('');
      setContributorsDone(false);
      setOlderWeekContributors({});
      setWeekContributorsError('');
      setWeekContributorsDone({});
    } catch {
      // No guild, or the week is still rolling over: the tab says so.
      setExpedition(null);
    }
  }, []);

  /** Read settled weeks older than the last one on screen. */
  async function loadOlderHistory() {
    const last = historyAll[historyAll.length - 1];
    if (!last || loadingOlderHistory) return;
    setLoadingOlderHistory(true);
    setOlderHistoryError('');
    try {
      const page = await http<ExpeditionHistoryPage>(
        `/api/guild/expedition/history?before=${encodeURIComponent(last.cursor)}`,
      );
      if (page.history.length === 0) setHistoryDone(true);
      setOlderHistory((rows) => {
        const seen = new Set([...(expedition?.history ?? []), ...rows].map((row) => row.cursor));
        return [...rows, ...page.history.filter((row) => !seen.has(row.cursor))];
      });
    } catch (err) {
      setOlderHistoryError(err instanceof Error ? err.message : 'Could not read older weeks.');
    } finally {
      setLoadingOlderHistory(false);
    }
  }

  const load = useCallback(async () => {
    try {
      const data = await http<{ guild: GuildView | null; invites: GuildInviteView[] }>('/api/guild');
      setGuild(data.guild);
      setInvites(data.invites ?? []);
      // A pushed change reloads the newest page and drops the older ones, so the
      // ledger never mixes a stale page with a fresh one.
      setOlderLog([]);
      setOlderError('');
      setOlderHistory([]);
      setOlderHistoryError('');
      setHistoryDone(false);
      setOlderContributors([]);
      setContributorsError('');
      setContributorsDone(false);
      setOlderWeekContributors({});
      setWeekContributorsError('');
      setWeekContributorsDone({});
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read your guild.');
    } finally {
      setLoading(false);
    }
    await loadExpedition();
  }, [loadExpedition]);

  useEffect(() => {
    void load();
    // The server pushes every roster, bank and mission change, so an open window
    // follows the guild instead of waiting for Refresh.
    return onSocial(() => void load());
  }, [load, onSocial]);

  /** The character id inside a contributor cursor (`points:charId`). */
  function contributorId(entry: ExpeditionContributorView): string {
    const cursor = entry.cursor ?? '';
    const cut = cursor.indexOf(':');
    return cut >= 0 ? cursor.slice(cut + 1) : '';
  }

  /**
   * The server's own order: points highest first, ties by character id. The
   * cursor points at that id, so the last row on screen is also the last row in
   * server order and the next page never repeats or skips a tied contributor.
   */
  function compareContributors(a: ExpeditionContributorView, b: ExpeditionContributorView): number {
    return b.points - a.points || contributorId(a).localeCompare(contributorId(b));
  }

  /** The current week's contributors, newest page first then any older page. */
  function currentContributorRows(): ExpeditionContributorView[] {
    const seen = new Set<string>();
    return [...(expedition?.contributors ?? []), ...olderContributors].filter((entry) => {
      const key = entry.cursor || `${entry.name}-${entry.points}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort(compareContributors);
  }

  /** One settled week's contributors, newest page first then any older page. */
  function weekContributorRows(week: ExpeditionHistoryView): ExpeditionContributorView[] {
    const older = olderWeekContributors[week.cursor] ?? [];
    const seen = new Set<string>();
    return [...(week.contributors ?? []), ...older].filter((entry) => {
      const key = entry.cursor || `${entry.name}-${entry.points}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort(compareContributors);
  }

  /** Read contributors below the last one on screen for the current week. */
  async function loadMoreContributors() {
    const rows = currentContributorRows();
    const last = rows[rows.length - 1];
    if (!last || loadingMoreContributors || !expedition) return;
    setLoadingMoreContributors(true);
    setContributorsError('');
    try {
      const page = await http<ExpeditionContributorsPage>(
        `/api/guild/expedition/contributors?before=${encodeURIComponent(last.cursor ?? '')}`,
      );
      if (page.contributors.length === 0) setContributorsDone(true);
      setOlderContributors((allRows) => {
        const seen = new Set([...(expedition?.contributors ?? []), ...allRows].map((entry) => entry.cursor || `${entry.name}-${entry.points}`));
        return [...allRows, ...page.contributors.filter((entry) => !seen.has(entry.cursor || `${entry.name}-${entry.points}`))];
      });
    } catch (err) {
      setContributorsError(err instanceof Error ? err.message : 'Could not read more contributors.');
    } finally {
      setLoadingMoreContributors(false);
    }
  }

  /** Read contributors below the last one on screen for one settled week. */
  async function loadMoreWeekContributors(week: ExpeditionHistoryView) {
    const rows = weekContributorRows(week);
    const last = rows[rows.length - 1];
    if (!last || loadingWeekContributors) return;
    setLoadingWeekContributors(week.cursor);
    setWeekContributorsError('');
    try {
      const page = await http<ExpeditionContributorsPage>(
        `/api/guild/expedition/history/contributors?week=${encodeURIComponent(week.cursor)}&before=${encodeURIComponent(last.cursor ?? '')}`,
      );
      if (page.contributors.length === 0) setWeekContributorsDone((done) => ({ ...done, [week.cursor]: true }));
      setOlderWeekContributors((allRows) => {
        const seen = new Set([...(week.contributors ?? []), ...(allRows[week.cursor] ?? [])].map((entry) => entry.cursor || `${entry.name}-${entry.points}`));
        return {
          ...allRows,
          [week.cursor]: [...(allRows[week.cursor] ?? []), ...page.contributors.filter((entry) => !seen.has(entry.cursor || `${entry.name}-${entry.points}`))],
        };
      });
    } catch (err) {
      setWeekContributorsError(err instanceof Error ? err.message : 'Could not read more contributors.');
    } finally {
      setLoadingWeekContributors('');
    }
  }

  const historyAll = useMemo(() => {
    const seen = new Set<string>();
    return [...(expedition?.history ?? []), ...olderHistory].filter((entry) => {
      const key = entry.cursor || `${entry.key}-${entry.periodStart}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [expedition?.history, olderHistory]);
  const historyTotal = expedition?.historyTotal ?? 0;

  const now = useServerNow();
  // The week rolls and the daily cap refills at fixed instants; reload at each.
  useResetRefresh([expedition?.periodEnd, expedition?.capResetsAt], loadExpedition);

  useEffect(() => {
    const next = guild?.motto ?? '';
    if (serverMotto.current === null) {
      serverMotto.current = next;
      setMotto(next);
      setMottoNotice('');
      return;
    }
    const merged = reconcileTextDraft(motto, serverMotto.current, next);
    serverMotto.current = next;
    setMotto(merged.value);
    setMottoNotice(
      merged.conflict
        ? 'The motto changed on another screen. Your unsaved text is still here; Save will replace the newer motto.'
        : '',
    );
  }, [guild?.motto]);

  useEffect(() => {
    const next = guild?.announcement?.text ?? '';
    if (serverAnnouncement.current === null) {
      serverAnnouncement.current = next;
      setAnnouncement(next);
      setAnnouncementNotice('');
      return;
    }
    const merged = reconcileTextDraft(announcement, serverAnnouncement.current, next);
    serverAnnouncement.current = next;
    setAnnouncement(merged.value);
    setAnnouncementNotice(
      merged.conflict
        ? 'The announcement changed on another screen. Your unsaved text is still here; Save will replace the newer announcement.'
        : '',
    );
  }, [guild?.announcement?.text]);

  const mottoDirty = Boolean(guild) && motto !== (guild?.motto ?? '');
  const announcementDirty = Boolean(guild) && announcement !== (guild?.announcement?.text ?? '');
  const guildUnsavedMessage = announcementDirty
    ? 'Your unsaved guild announcement will be lost.'
    : mottoDirty
      ? 'Your unsaved guild motto will be lost.'
      : name.trim() || tag.trim()
        ? 'Your unsaved new guild name or tag will be lost.'
        : inviteName.trim()
          ? 'Your unsaved guild invitation name will be lost.'
          : '';
  useUnsavedWarning(Boolean(guildUnsavedMessage), guildUnsavedMessage);

  /** Every mutation goes through the server; the toast is the server's own answer. */
  async function run(key: string, path: string, body: unknown = {}): Promise<boolean> {
    setPending(key);
    try {
      const result = await game.act(path, body);
      if (!result) return false;
      await load();
      return true;
    } finally {
      setPending('');
    }
  }

  const can = (permission: string) => guild?.permissions.includes(permission) ?? false;
  const actorOrder = guild ? (RANK_ORDER[guild.rank] ?? 0) : 0;
  const rankOptions = guild?.rank === 'leader' ? ['officer', 'member', 'recruit'] : ['member', 'recruit'];
  const depositables = state.inventory.items.filter((item) => !item.equipped);

  const memberMatch = useMemo(() => makeMatcher(memberQuery), [memberQuery]);
  const vaultMatch = useMemo(() => makeMatcher(vaultQuery), [vaultQuery]);

  const membersShown = (guild?.members ?? []).filter((member) =>
    memberMatch(member.name, member.rankName, member.species, member.level),
  );
  const depositShown = depositables.filter((item) => vaultMatch(item.name, item.rarity, item.slotLabel));
  const vaultShown = (guild?.bank ?? []).filter((item) =>
    vaultMatch(item.name, item.rarity, item.depositedByName ?? ''),
  );
  // The newest page arrives with the guild; older pages are read by cursor and
  // merged here, newest first, with the id breaking a same-millisecond tie.
  const log = useMemo(() => {
    const seen = new Set<string>();
    return [...(guild?.log ?? []), ...olderLog]
      .filter((entry) => {
        if (seen.has(entry.id)) return false;
        seen.add(entry.id);
        return true;
      })
      .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }, [guild?.log, olderLog]);
  const logTotal = guild?.logTotal ?? 0;
  const logShown = logAll ? log : log.slice(0, 8);

  /** Read one more page of movements older than the last entry on screen. */
  async function loadOlderLog() {
    const last = log[log.length - 1];
    if (!last || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError('');
    try {
      const page = await http<GuildBankLogPage>(
        `/api/guild/log?before=${encodeURIComponent(`${last.at}:${last.id}`)}`,
      );
      setOlderLog((rows) => {
        const seen = new Set([...(guild?.log ?? []), ...rows].map((row) => row.id));
        return [...rows, ...page.entries.filter((row) => !seen.has(row.id))];
      });
    } catch (err) {
      setOlderError(err instanceof Error ? err.message : 'Could not read older movements.');
    } finally {
      setLoadingOlder(false);
    }
  }

  async function found(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !tag.trim()) return;
    if (await run('create', '/api/guild/create', { name: name.trim(), tag: tag.trim() })) {
      setName('');
      setTag('');
    }
  }

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteName.trim()) return;
    if (await run('invite', '/api/guild/invite', { name: inviteName.trim() })) setInviteName('');
  }

  function confirmAction() {
    if (!confirm) return;
    const action = confirm;
    setConfirm(null);
    if (action.kind === 'kick') void run(`kick:${action.charId}`, '/api/guild/kick', { charId: action.charId });
    if (action.kind === 'rank')
      void run(`rank:${action.charId}`, '/api/guild/rank', {
        charId: action.charId,
        rank: action.rank,
      });
    if (action.kind === 'transfer')
      void run(`transfer:${action.charId}`, '/api/guild/transfer', { charId: action.charId });
    if (action.kind === 'disband') void run('disband', '/api/guild/disband');
    if (action.kind === 'leave') void run('leave', '/api/guild/leave');
  }

  const confirmCopy = (() => {
    if (!confirm) return { title: '', body: '', label: 'Confirm', busy: '' };
    switch (confirm.kind) {
      case 'kick':
        return {
          title: `Remove ${confirm.name}?`,
          body: 'They leave the roster at once. Anything they banked stays in the vault.',
          label: 'Remove',
          busy: `kick:${confirm.charId}`,
        };
      case 'rank':
        return {
          title: `Make ${confirm.name} ${confirm.rankName}?`,
          body: 'Their permissions change on the next server answer. You can change the rank again at any time.',
          label: `Make ${confirm.rankName}`,
          busy: `rank:${confirm.charId}`,
        };
      case 'transfer':
        return {
          title: `Hand leadership to ${confirm.name}?`,
          body: 'You become an officer and lose the leader-only actions: disband, upgrades and handing leadership on.',
          label: 'Hand over leadership',
          busy: `transfer:${confirm.charId}`,
        };
      case 'disband':
        return {
          title: 'Disband this guild?',
          body: 'The roster, the vault, the treasury and every mission are removed. Any expedition in progress is settled and its rewards paid first. This cannot be undone.',
          label: 'Disband guild',
          busy: 'disband',
        };
      case 'leave':
        return {
          title: 'Leave this guild?',
          body: 'You keep nothing that is in the vault. Your contributions stay recorded.',
          label: 'Leave guild',
          busy: 'leave',
        };
    }
  })();

  const tabs: SegmentedOption<GuildTab>[] = guild
    ? [
        { id: 'roster', label: 'Roster', count: guild.members.length },
        { id: 'vault', label: 'Vault', count: guild.bank.length },
        {
          id: 'missions',
          label: 'Missions',
          count: guild.missions.filter((mission) => mission.status === 'active').length,
        },
        { id: 'expedition', label: 'Expedition', count: expedition && expedition.stage >= 1 ? 1 : undefined },
        { id: 'manage', label: 'Manage', count: guild.invites.length },
      ]
    : [];

  return (
    <div className="party-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">banners and vaults{guild ? ` · ${guild.name} [${guild.tag}]` : ''}</p>
          <h1 className="display">Guild</h1>
          <p className="lede">
            Ranks, permissions, the vault and every upgrade are decided by the server. This window shows what your rank
            may do and asks for the rest.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">guild</span>
          <strong>{guild ? guild.name : 'unguilded'}</strong>
          <span className="fineprint">
            {guild
              ? `level ${guild.level} · ${guild.memberCount}/${guild.memberLimit} members`
              : `${invites.length} invitation(s) waiting`}
          </span>
        </div>
      </header>

      {error && <p className="error-banner">{error}</p>}

      {loading && !guild && <Empty>Reading the guild hall…</Empty>}

      {!guild && !loading && (
        <>
          <Panel title="Invitations" kicker={`${invites.length} waiting on your answer`}>
            {invites.length === 0 ? (
              <Empty>
                No guild has invited you. Officers invite by character name, and an invitation lapses after ten minutes.
              </Empty>
            ) : (
              <div className="player-list">
                {invites.map((invite) => (
                  <div key={invite.id} className="player-row">
                    <Sigil icon="tower" size={34} color="var(--gold)" />
                    <div className="player-meta">
                      <strong>
                        {invite.guildName} [{invite.guildTag}]
                      </strong>
                      <small>
                        {invite.inviterName} · {invite.members}/{invite.memberLimit} members · asked{' '}
                        {timeAgo(invite.createdAt)} · {relativeText(invite.expiresAt, now, 'lapses', 'lapsed')}
                      </small>
                    </div>
                    <div className="button-row">
                      <button
                        className="btn tiny primary"
                        disabled={pending === `invite:${invite.id}`}
                        onClick={() =>
                          void run(`invite:${invite.id}`, '/api/guild/invites/respond', {
                            inviteId: invite.id,
                            accept: true,
                          })
                        }
                      >
                        Join
                      </button>
                      <button
                        className="btn tiny ghost"
                        disabled={pending === `invite:${invite.id}`}
                        onClick={() =>
                          void run(`invite:${invite.id}`, '/api/guild/invites/respond', {
                            inviteId: invite.id,
                            accept: false,
                          })
                        }
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <div className="social-columns">
            <Panel title="Found a guild" kicker="500 gold">
              <Empty>
                A guild is a name, a vault and a roster. Founding one costs 500 gold and makes you its leader.
              </Empty>
              <form className="party-create" onSubmit={found}>
                <label className="field">
                  <span>Name</span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Iron Choir"
                    maxLength={32}
                    required
                  />
                </label>
                <label className="field">
                  <span>Tag</span>
                  <input
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    placeholder="IRON"
                    maxLength={5}
                    required
                  />
                </label>
                <button className="btn primary" disabled={pending === 'create'}>
                  Found guild · 500 gold
                </button>
              </form>
              <p className="fineprint">
                You hold {character.gold} gold. A name is 3-32 characters, a tag 2-5 letters, both unique.
              </p>
            </Panel>

            <Panel title="How guilds work" kicker="before you swear in">
              <ul className="plain-list">
                <li>Recruits may bank items and gold but cannot take anything out.</li>
                <li>Members withdraw from the vault. Officers invite, kick and edit the motto and announcement.</li>
                <li>Only the leader hands over leadership, buys upgrades or disbands.</li>
                <li>Shared missions pay the guild experience and gold; levels raise the vault and roster.</li>
              </ul>
            </Panel>
          </div>
        </>
      )}

      {guild && (
        <>
          <div className="ps-facts">
            <Chip color="var(--gold)">treasury {guild.treasury}g</Chip>
            <Chip color="var(--accent)">
              vault {guild.bankSlotsUsed}/{guild.bankSlotLimit}
            </Chip>
            <Chip color={RANK_TONE[guild.rank] ?? 'var(--muted)'}>your rank: {guild.rank}</Chip>
            {guild.rank === 'recruit' && <Chip color="var(--muted)">deposit only</Chip>}
            {guild.leaderName && <Chip color="var(--ink-3)">led by {guild.leaderName}</Chip>}
          </div>

          {guild.nextLevelXp !== null ? (
            <Bar
              value={guild.xp - guild.levelXp}
              max={guild.nextLevelXp - guild.levelXp}
              label={`Guild level ${guild.level}`}
              right={`${guild.xp} / ${guild.nextLevelXp} xp`}
              color="var(--gold)"
              thin
            />
          ) : (
            <p className="fineprint">
              Level {guild.level} — the highest a guild reaches. Guild experience earned past this adds nothing.
            </p>
          )}

          {guild.announcement && (
            <Panel title="Announcement" kicker="pinned for the roster">
              <p className="fineprint" style={{ whiteSpace: 'pre-wrap' }}>
                {guild.announcement.text}
              </p>
              <p className="fineprint mt">
                — {guild.announcement.byName ?? 'an officer'}, {timeAgo(guild.announcement.at)}
              </p>
            </Panel>
          )}

          {can('settings') && (
            <Panel title="Post announcement" kicker="officers only">
              <form
                className="party-create"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await run('announcement', '/api/guild/announcement', { text: announcement });
                }}
              >
                <label className="field">
                  <span>Announcement</span>
                  <textarea
                    value={announcement}
                    onChange={(e) => setAnnouncement(e.target.value)}
                    maxLength={500}
                    rows={4}
                  />
                </label>
                <span className="fineprint">{announcement.length}/500</span>
                {announcementNotice && (
                  <p className="fineprint" role="status">
                    {announcementNotice}
                  </p>
                )}
                <div className="button-row">
                  <button className="btn primary" disabled={pending === 'announcement'}>
                    Save
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={pending === 'announcement' || !guild.announcement}
                    onClick={() => {
                      setAnnouncement('');
                      void run('announcement', '/api/guild/announcement', { text: '' });
                    }}
                  >
                    Clear
                  </button>
                </div>
              </form>
            </Panel>
          )}

          <Toolbar
            right={
              <span className="ps-count">
                {guild.memberCount} members · {guild.bankSlotsUsed} vault slots
              </span>
            }
          >
            <Segmented value={tab} onChange={setTab} options={tabs} label="Guild sections" />
            <button className="btn tiny ghost" disabled={loading} onClick={() => void load()}>
              Refresh
            </button>
          </Toolbar>

          {tab === 'roster' && (
            <Panel title="Roster" kicker={`${guild.memberCount}/${guild.memberLimit} · your rank: ${guild.rank}`}>
              <Toolbar>
                <SearchInput
                  value={memberQuery}
                  onChange={setMemberQuery}
                  placeholder="search a member or rank"
                  label="Search members"
                />
              </Toolbar>
              {guild.members.length === 0 && <Empty>The roster is empty.</Empty>}
              {guild.members.length > 0 && membersShown.length === 0 && (
                <Empty
                  action={
                    <button className="btn small ghost" onClick={() => setMemberQuery('')}>
                      Clear search
                    </button>
                  }
                >
                  No member matches this search.
                </Empty>
              )}
              <div className="player-list">
                {membersShown.map((member) => {
                  const isSelf = member.charId === character.id;
                  const targetOrder = RANK_ORDER[member.rank] ?? 0;
                  const canRank = can('promote') && !member.leader && !isSelf && actorOrder > targetOrder;
                  const canKick = can('kick') && !member.leader && !isSelf && actorOrder > targetOrder;
                  const canTransfer = guild.rank === 'leader' && !member.leader && !isSelf;
                  return (
                    <div key={member.charId} className={`player-row ${isSelf ? 'self' : ''}`}>
                      <AvatarCard avatar={member.avatar} size="sm" />
                      <PrestigePips count={member.prestige} pips={member.pips} />
                      <div className="player-meta">
                        <small>
                          {isSelf ? 'you · ' : ''}
                          {member.species} · banked {member.contributedGold}g · {member.contributedXp} guild xp · joined{' '}
                          {timeAgo(member.joinedAt)}
                        </small>
                        {member.companion && <CompanionChip companion={member.companion} />}
                      </div>
                      <Chip color={RANK_TONE[member.rank] ?? 'var(--muted)'}>{member.rankName}</Chip>
                      {(canRank || canKick || canTransfer) && (
                        <div className="ps-row-actions">
                          {canRank && (
                            <select
                              className="select tiny"
                              value={member.rank}
                              disabled={pending === `rank:${member.charId}`}
                              onChange={(e) => {
                                const rank = e.target.value;
                                setConfirm({
                                  kind: 'rank',
                                  charId: member.charId,
                                  name: member.name,
                                  rank,
                                  rankName: RANK_LABELS[rank] ?? rank,
                                });
                              }}
                              aria-label={`Rank for ${member.name}`}
                            >
                              {rankOptions.includes(member.rank) && (
                                <option value={member.rank}>{member.rankName}</option>
                              )}
                              {rankOptions
                                .filter((rank) => rank !== member.rank)
                                .map((rank) => (
                                  <option key={rank} value={rank}>
                                    {rank}
                                  </option>
                                ))}
                            </select>
                          )}
                          {canTransfer && (
                            <button
                              className="btn tiny ghost"
                              disabled={pending === `transfer:${member.charId}`}
                              onClick={() => setConfirm({ kind: 'transfer', charId: member.charId, name: member.name })}
                            >
                              Make leader
                            </button>
                          )}
                          {canKick && (
                            <button
                              className="btn tiny danger"
                              disabled={pending === `kick:${member.charId}`}
                              onClick={() => setConfirm({ kind: 'kick', charId: member.charId, name: member.name })}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Panel>
          )}

          {tab === 'vault' && (
            <>
              <Panel
                title="Vault"
                kicker={`${guild.bankSlotsUsed} of ${guild.bankSlotLimit} slots · ${guild.treasury} gold`}
              >
                {can('bank_deposit') && (
                  <form
                    className="party-create"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await run('gold', '/api/guild/bank/gold', { amount: gold });
                    }}
                  >
                    <label className="field">
                      <span>Bank gold</span>
                      <input
                        type="number"
                        min={1}
                        max={character.gold}
                        value={gold}
                        onChange={(e) => setGold(Number(e.target.value))}
                      />
                    </label>
                    <button className="btn" disabled={pending === 'gold' || !Number.isInteger(gold) || gold < 1 || gold > character.gold}>
                      Bank gold
                    </button>
                  </form>
                )}

                <Toolbar>
                  <SearchInput
                    value={vaultQuery}
                    onChange={setVaultQuery}
                    placeholder="search items in your bag and the vault"
                    label="Search vault"
                  />
                </Toolbar>

                <p className="kicker">items to deposit</p>
                {depositables.length === 0 ? (
                  <Empty>Nothing in your bag is free to deposit.</Empty>
                ) : depositShown.length === 0 ? (
                  <Empty
                    action={
                      <button className="btn small ghost" onClick={() => setVaultQuery('')}>
                        Clear search
                      </button>
                    }
                  >
                    No item in your bag matches this search.
                  </Empty>
                ) : (
                  <div className="player-list">
                    {depositShown.map((item) => (
                      <div key={item.inventoryId} className="player-row">
                        <Sigil icon={item.icon} size={30} color={item.rarityColor} />
                        <div className="player-meta">
                          <strong style={{ color: item.rarityColor }}>{item.name}</strong>
                          <small>
                            {item.rarity} · {item.slotLabel} · x{item.qty}
                          </small>
                        </div>
                        <button
                          className="btn tiny"
                          disabled={pending === `deposit:${item.inventoryId}`}
                          onClick={() =>
                            void run(`deposit:${item.inventoryId}`, '/api/guild/bank/item', {
                              inventoryId: item.inventoryId,
                            })
                          }
                        >
                          Deposit
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <p className="kicker mt">in the vault</p>
                {guild.bank.length === 0 ? (
                  <Empty>The vault is empty.</Empty>
                ) : vaultShown.length === 0 ? (
                  <Empty
                    action={
                      <button className="btn small ghost" onClick={() => setVaultQuery('')}>
                        Clear search
                      </button>
                    }
                  >
                    No vault item matches this search.
                  </Empty>
                ) : (
                  <div className="player-list">
                    {vaultShown.map((item) => (
                      <div key={item.id} className="player-row">
                        <Sigil icon={item.icon} size={30} color={item.rarityColor} />
                        <div className="player-meta">
                          <strong style={{ color: item.rarityColor }}>{item.name}</strong>
                          <small>
                            {item.rarity} · x{item.qty} · {item.depositedByName ?? 'a former member'} ·{' '}
                            {timeAgo(item.depositedAt)}
                          </small>
                        </div>
                        {can('bank_withdraw') && (
                          <button
                            className="btn tiny"
                            disabled={pending === `withdraw:${item.id}`}
                            onClick={() =>
                              void run(`withdraw:${item.id}`, '/api/guild/bank/withdraw', { bankId: item.id })
                            }
                          >
                            Withdraw
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              <Panel
                title="Guild history"
                kicker={
                  logTotal > log.length
                    ? `${log.length} of ${logTotal} entries`
                    : `${logTotal} entr${logTotal === 1 ? 'y' : 'ies'}`
                }
                actions={
                  log.length > 8 ? (
                    <button className="btn tiny ghost" onClick={() => setLogAll(!logAll)}>
                      {logAll ? 'Show newest 8' : `Show all ${log.length}`}
                    </button>
                  ) : undefined
                }
              >
                {logTotal === 0 ? (
                  <Empty>No history yet. Membership changes, deposits, withdrawals and treasury spending appear here.</Empty>
                ) : (
                  <>
                    <ul className="plain-list">
                      {logShown.map((entry) => (
                        <li key={entry.id}>
                          <span className="mono">{timeAgo(entry.at)}</span> — {entry.charName}{' '}
                          {LOG_LABELS[entry.action] ?? entry.action} {entry.detail}
                        </li>
                      ))}
                    </ul>
                    {log.length < logTotal && (
                      <div className="mail-more">
                        <button
                          className="btn small ghost"
                          disabled={loadingOlder}
                          onClick={() => void loadOlderLog()}
                        >
                          {loadingOlder
                            ? 'Loading older movements…'
                            : `Show older movements (${logTotal - log.length} more)`}
                        </button>
                        {olderError && <p className="fineprint mail-error">{olderError}</p>}
                      </div>
                    )}
                    <p className="fineprint">
                      {log.length < logTotal
                        ? `You are looking at the newest ${log.length} of ${logTotal} entries. Every membership change and vault or treasury movement is kept, so the rest is still here.`
                        : 'That is everything this guild has logged. The order is fixed: newest first, and two entries in the same moment keep a steady place.'}
                    </p>
                  </>
                )}
              </Panel>
            </>
          )}

          {tab === 'missions' && (
            <Panel title="Missions" kicker="shared progress">
              {guild.missions.map((mission) => (
                <div key={mission.key} className="mt">
                  <Bar
                    value={mission.progress}
                    max={mission.target}
                    label={mission.name}
                    right={mission.status === 'complete' ? 'complete' : `${mission.progress}/${mission.target}`}
                    color={mission.status === 'complete' ? 'var(--good)' : 'var(--accent)'}
                    thin
                  />
                  <small className="fineprint">
                    {mission.description} · pays {mission.xp} guild xp{mission.gold ? ` and ${mission.gold}g` : ''}
                  </small>
                </div>
              ))}
              {guild.missions.length === 0 && <Empty>Every mission in the campaign is done.</Empty>}
            </Panel>
          )}

          {tab === 'expedition' &&
            (expedition ? (
              <Panel
                title={expedition.name}
                kicker={`${expedition.worldName} · ${relativeText(expedition.periodEnd, now, 'week ends', 'week ended')} · ${localText(expedition.periodEnd, now)}`}
                actions={
                  <button className="btn tiny ghost" onClick={() => void loadExpedition()}>
                    Refresh
                  </button>
                }
              >
                <p className="lede">{expedition.description}</p>

                <Bar
                  value={expedition.progress}
                  max={expedition.target}
                  label={`${expedition.percent}% of the shared bar`}
                  right={`${expedition.progress} / ${expedition.target} points`}
                  color={expedition.stage >= 3 ? 'var(--good)' : 'var(--accent)'}
                />
                <p className="fineprint">{expedition.targetNote}</p>

                <p className="kicker mt">stages</p>
                <div className="chips">
                  {expedition.stages.map((stage) => (
                    <Chip key={stage.label} color={stage.reached ? 'var(--good)' : 'var(--muted)'}>
                      {stage.label} · {stage.at} points{stage.reached ? ' · banked' : ''}
                    </Chip>
                  ))}
                </div>
                <p className="fineprint">
                  Stage {expedition.stage} of 3. A stage is banked the moment the bar reaches it, so an unfinished week
                  still pays what it reached.
                </p>

                <p className="kicker mt">your contribution</p>
                <div className="chips">
                  <Chip color="var(--accent)">{expedition.you.points} points this week</Chip>
                  <Chip color="var(--ink-3)">
                    {expedition.you.today} of {expedition.you.cap} points today
                  </Chip>
                </div>
                {expedition.you.overflow > 0 && (
                  <p className="fineprint">Past the cap today: {expedition.you.overflow} point(s) counted nothing.</p>
                )}
                <p className="fineprint">
                  Each member may add {expedition.you.cap} points a day, per member per UTC day. It{' '}
                  {resetText(expedition.capResetsAt, now)} — midnight UTC, the shared clock. Every victory counts, in
                  any world, so nothing has to be scheduled.
                </p>

                <p className="kicker mt">loot pool</p>
                <div className="chips">
                  <Chip color="var(--gold)">
                    {expedition.bankedGold} of {expedition.poolGold} gold banked
                  </Chip>
                  <Chip color="var(--accent)">{expedition.itemCount} items at the end</Chip>
                  <Chip color="var(--good)">{expedition.guildXp} guild xp across the stages</Chip>
                </div>
                <p className="fineprint">
                  Gold is split at settlement by points, with a minimum for anyone at 10 points or more. Items are drawn
                  then, weighted by points, at most two to one member. Their names appear in the history.
                </p>

                <p className="kicker mt">contributors</p>
                {currentContributorRows().length === 0 ? (
                  <Empty>
                    Nobody has added a point yet. The bar moves from ordinary victories: no sign-up, no meeting time.
                  </Empty>
                ) : (
                  <div className="player-list">
                    {currentContributorRows().map((contributor) => (
                      <div key={contributor.cursor || contributor.name} className={`player-row ${contributor.you ? 'self' : ''}`}>
                        <div className="player-meta">
                          <strong>
                            {contributor.name}
                            {contributor.you ? ' · you' : ''}
                          </strong>
                          <small>{contributor.points} points</small>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {currentContributorRows().length > 0 && (
                  <p className="fineprint">
                    Showing {currentContributorRows().length} of {expedition.contributorsTotal} contributors this week,
                    ordered by points, highest first.
                  </p>
                )}
                {!contributorsDone && currentContributorRows().length < expedition.contributorsTotal && (
                  <div className="mail-more">
                    <button
                      className="btn small ghost"
                      disabled={loadingMoreContributors}
                      onClick={() => void loadMoreContributors()}
                    >
                      {loadingMoreContributors
                        ? 'Loading more contributors…'
                        : `Show more contributors (${expedition.contributorsTotal - currentContributorRows().length} more)`}
                    </button>
                    {contributorsError && <p className="fineprint mail-error">{contributorsError}</p>}
                  </div>
                )}

                <p className="kicker mt">
                  last settled weeks
                  {historyTotal > 0 ? ` · ${historyAll.length} of ${historyTotal}` : ''}
                </p>
                {historyAll.length === 0 ? (
                  <Empty>No week has settled yet. The first one settles when this week ends.</Empty>
                ) : (
                  <>
                    <ul className="plain-list">
                      {historyAll.map((week) => (
                        <li key={`${week.key}-${week.periodStart}`}>
                          <strong>{week.name}</strong> · stage {week.stage} of 3 · {week.progress}/{week.target} points ·
                          you: {week.yourGold} gold and {week.yourPoints} points
                          {week.yourItems.length > 0 ? `. Items: ${week.yourItems.join(', ')}` : ''}.
                          <small className="fineprint">
                            {' '}
                            {weekContributorRows(week).length > 0
                              ? `Points: ${weekContributorRows(week).map((entry) => `${entry.name} ${entry.points}`).join(' · ')}`
                              : 'Nobody contributed.'}
                            {weekContributorRows(week).length > 0
                              ? ` · showing ${weekContributorRows(week).length} of ${week.contributorsTotal} contributors`
                              : ''}
                          </small>
                          {!weekContributorsDone[week.cursor] && weekContributorRows(week).length < week.contributorsTotal && (
                            <div className="mail-more">
                              <button
                                className="btn tiny ghost"
                                disabled={loadingWeekContributors === week.cursor}
                                onClick={() => void loadMoreWeekContributors(week)}
                              >
                                {loadingWeekContributors === week.cursor
                                  ? 'Loading more contributors…'
                                  : `Show more contributors (${week.contributorsTotal - weekContributorRows(week).length} more)`}
                              </button>
                              {weekContributorsError && <p className="fineprint mail-error">{weekContributorsError}</p>}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                    {!historyDone && historyAll.length < historyTotal && (
                      <div className="ladder-more">
                        <button
                          className="btn small ghost"
                          disabled={loadingOlderHistory}
                          onClick={() => void loadOlderHistory()}
                        >
                          {loadingOlderHistory
                            ? 'Loading older weeks…'
                            : `Show older weeks (${historyTotal - historyAll.length} more)`}
                        </button>
                        {olderHistoryError && <p className="fineprint ladder-error">{olderHistoryError}</p>}
                      </div>
                    )}
                    {historyTotal > 0 && (
                      <p className="fineprint ladder-note">
                        {historyAll.length < historyTotal
                          ? `You are looking at the newest ${historyAll.length} of ${historyTotal} settled weeks. The counts above cover only the weeks you have loaded.`
                          : `That is all ${historyTotal} settled week${historyTotal === 1 ? '' : 's'}.`}
                      </p>
                    )}
                  </>
                )}
              </Panel>
            ) : (
              <Panel title="Expedition" kicker="this week">
                <Empty>
                  No expedition is open yet. It starts with the first victory of the week, and this window reads it once
                  the guild has one.
                </Empty>
              </Panel>
            ))}

          {tab === 'manage' && (
            <div className="ps-grid">
              {can('invite') && (
                <Panel title="Invite" kicker="officers and the leader">
                  <form className="party-create" onSubmit={invite}>
                    <label className="field">
                      <span>Character name</span>
                      <input
                        value={inviteName}
                        onChange={(e) => setInviteName(e.target.value)}
                        placeholder="A name in this world"
                        maxLength={32}
                      />
                    </label>
                    <button className="btn primary" disabled={pending === 'invite'}>
                      Invite
                    </button>
                  </form>
                  <p className="fineprint">
                    The answer is the same whether or not that adventurer exists. Invitations lapse after ten minutes.
                  </p>
                  {guild.invites.length > 0 ? (
                    <>
                      <p className="kicker mt">pending invitations</p>
                      <div className="player-list">
                        {guild.invites.map((pendingInvite) => (
                          <div key={pendingInvite.id} className="player-row">
                            <div className="player-meta">
                              <strong>{pendingInvite.inviteeName}</strong>
                              <small>
                                invited {timeAgo(pendingInvite.createdAt)} ·{' '}
                                {relativeText(pendingInvite.expiresAt, now, 'lapses', 'lapsed')}
                              </small>
                            </div>
                            <Chip color="var(--muted)">pending</Chip>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="fineprint mt">No invitation is outstanding.</p>
                  )}
                </Panel>
              )}

              {can('settings') && (
                <Panel title="Motto" kicker="shared with the roster">
                  <form
                    className="party-create"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await run('motto', '/api/guild/settings', { motto });
                    }}
                  >
                    <label className="field">
                      <span>Motto</span>
                      <input value={motto} onChange={(e) => setMotto(e.target.value)} maxLength={160} />
                    </label>
                    {mottoNotice && (
                      <p className="fineprint" role="status">
                        {mottoNotice}
                      </p>
                    )}
                    <button className="btn" disabled={pending === 'motto'}>
                      Save
                    </button>
                  </form>
                </Panel>
              )}

              <Panel title="Upgrades" kicker="paid from the treasury">
                {guild.upgrades.map((upgrade) => (
                  <div key={upgrade.key} className="mt">
                    <div className="chips">
                      <Chip color="var(--accent)">
                        {upgrade.name} {upgrade.level}/{upgrade.maxLevel}
                      </Chip>
                      {upgrade.nextCost !== null && <Chip color="var(--gold)">{upgrade.nextCost}g</Chip>}
                    </div>
                    <p className="fineprint">
                      {upgrade.description} {upgrade.effectText}
                    </p>
                    {can('upgrade') && upgrade.nextCost !== null && (
                      <button
                        className="btn tiny primary"
                        disabled={pending === `buy:${upgrade.key}` || guild.treasury < upgrade.nextCost}
                        onClick={() => void run(`buy:${upgrade.key}`, '/api/guild/upgrade', { upgrade: upgrade.key })}
                      >
                        {guild.treasury < upgrade.nextCost ? 'Treasury short' : `Buy · ${upgrade.nextCost}g`}
                      </button>
                    )}
                  </div>
                ))}
                {guild.upgrades.length === 0 && <Empty>This guild has no upgrades left to buy.</Empty>}
              </Panel>

              <Panel title={guild.rank === 'leader' ? 'Disband' : 'Leave'} kicker="this cannot be undone">
                {guild.rank === 'leader' ? (
                  <>
                    <p className="fineprint">
                      Disbanding removes the roster, the vault and every mission. Hand leadership over first if the
                      guild should continue.
                    </p>
                    <button
                      className="btn danger"
                      disabled={pending === 'disband'}
                      onClick={() => setConfirm({ kind: 'disband' })}
                    >
                      Disband {guild.name}
                    </button>
                  </>
                ) : (
                  <>
                    <p className="fineprint">
                      You keep nothing that is in the vault. Your contributions stay recorded.
                    </p>
                    <button
                      className="btn ghost"
                      disabled={pending === 'leave'}
                      onClick={() => setConfirm({ kind: 'leave' })}
                    >
                      Leave guild
                    </button>
                  </>
                )}
              </Panel>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirmCopy.title}
        confirmLabel={confirmCopy.label}
        busy={pending === confirmCopy.busy}
        onClose={() => setConfirm(null)}
        onConfirm={confirmAction}
      >
        {confirmCopy.body}
      </ConfirmDialog>
    </div>
  );
}
