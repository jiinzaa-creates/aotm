import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Chip,
  ConfirmDialog,
  Empty,
  Group,
  Modal,
  Panel,
  SearchInput,
  Toolbar,
  makeMatcher,
  timeAgo,
  useCollapse,
  useUiPref,
  useUnsavedWarning,
} from '../ui.tsx';
import { http } from '../api.ts';
import { connectionChip } from '../connection.ts';
import { clockNow, localText, relativeText } from '../time.ts';
import type {
  FriendsView,
  MailEntry,
  MailInbox,
  MentorshipHistoryPage,
  MentorshipPairView,
  MentorshipView,
  NoticeAction,
  NoticeKind,
  NoticeList,
  PlayerSearchResult,
  PlayerSearchView,
  Profile,
  ReportReason,
} from '../types.ts';
import { AvatarCard } from '../components/AvatarCard.tsx';
import { LegalOverlay, type LegalDocId } from './Legal.tsx';
import './social-kit.css';

/**
 * Where a notice sends the reader. The action is the server's intent; a social
 * board is narrowed by kind, because one intent covers People and Factions.
 */
function noticeTab(action: NoticeAction, kind: NoticeKind): Parameters<PanelProps['navigate']>[0] {
  if (action === 'open-social') return kind === 'faction_war_closed' ? 'factions' : 'social';
  return action;
}

type MailCompose = {
  to: string;
  subject: string;
  body: string;
  gold: string;
  items: { inventoryId: string; qty: number }[];
};

export default function SocialPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const self = state.character.name;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [target, setTarget] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [friends, setFriends] = useState<FriendsView>({ friends: [], incoming: [], outgoing: [], lapsed: [], blocked: [] });
  const [remove, setRemove] = useState<{ charId: string; name: string } | null>(null);
  const [blockTarget, setBlockTarget] = useState<{ name: string } | null>(null);
  const [letters, setLetters] = useState<MailInbox | null>(null);
  // Batch 81: a mailbox may hold up to 100 letters but one read carries 50.
  // Older pages load on request, and the list is their sum, so a letter that
  // waits below the first page can still be opened and claimed.
  const [olderLetters, setOlderLetters] = useState<MailEntry[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');
  // Mentorship pairs older than the newest page, read by cursor.
  const [olderMentorship, setOlderMentorship] = useState<MentorshipPairView[]>([]);
  const [loadingOlderMentorship, setLoadingOlderMentorship] = useState(false);
  const [olderMentorshipError, setOlderMentorshipError] = useState('');
  const [mentorshipHistoryDone, setMentorshipHistoryDone] = useState(false);
  const [openLetter, setOpenLetter] = useState<MailEntry | null>(null);
  const [discard, setDiscard] = useState<MailEntry | null>(null);
  const [compose, setCompose] = useState<MailCompose | null>(null);
  const [composeDirty, setComposeDirty] = useState(false);
  const [discardCompose, setDiscardCompose] = useState(false);
  const [mailBusy, setMailBusy] = useState('');
  const [pending, setPending] = useState('');
  // Batch 51: find a character by part of a name, then open the same doors the
  // other rows use — profile, friend request, block and a report to the operator.
  const [nameQuery, setNameQuery] = useState('');
  const [found, setFound] = useState<PlayerSearchView | null>(null);
  // Batch 111: a crowded search pages by cursor, and the panel keeps the rows
  // it already has while the next page is read.
  const [searchResults, setSearchResults] = useState<PlayerSearchResult[]>([]);
  const [searchCursor, setSearchCursor] = useState<string | null>(null);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  // Batch 78: a search the server refused says why, instead of going quiet.
  const [searchProblem, setSearchProblem] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ name: string } | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>('harassment');
  const [reportNote, setReportNote] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [legal, setLegal] = useState<LegalDocId | null>(null);
  // Batch 54: the notice board. The server writes every row; this panel reads,
  // marks read and follows an action to a tab the game already has.
  const [notices, setNotices] = useState<NoticeList | null>(null);
  const [noticeBusy, setNoticeBusy] = useState(false);
  const [mentorship, setMentorship] = useState<MentorshipView | null>(null);
  const [mentorName, setMentorName] = useState('');
  const [mentorBusy, setMentorBusy] = useState('');
  const [endPair, setEndPair] = useState<{ id: string; otherName: string; role: string } | null>(null);
  const { isOpen, toggle } = useCollapse('social', {
    letters: true,
    requests: true,
    friends: true,
    mentorship: true,
    blocked: true,
    nearby: true,
  });
  const [query, setQuery] = useUiPref('social.search', '');
  const [ledgerAll, setLedgerAll] = useUiPref('social.ledgerAll', false);
  const unsavedMessage =
    compose && composeDirty
      ? `The letter${compose.to.trim() ? ` to ${compose.to.trim()}` : ''} has not been sent.`
      : message.trim()
        ? 'Your unsent whisper will be lost.'
        : reportNote.trim()
          ? 'Your unsent report note will be lost.'
          : mentorName.trim()
            ? 'Your typed mentorship name will be lost.'
            : '';
  useUnsavedWarning(Boolean(unsavedMessage), unsavedMessage);

  const loadFriends = useCallback(async () => {
    try {
      setFriends(await http<FriendsView>('/api/friends'));
    } catch {
      /* the panel still works without the friend list */
    }
  }, []);

  const loadMail = useCallback(async () => {
    try {
      const page = await http<MailInbox>('/api/mail');
      setLetters(page);
      // Nothing waits beyond the newest page any more: drop the older rows so a
      // deleted letter cannot linger in the list.
      if (page.total <= page.mail.length) setOlderLetters([]);
    } catch {
      /* the panel still shows people when mail is unavailable */
    }
  }, []);

  const loadMentorship = useCallback(async () => {
    try {
      setMentorship(await http<MentorshipView>('/api/mentorship'));
      setOlderMentorship([]);
      setOlderMentorshipError('');
      setMentorshipHistoryDone(false);
    } catch {
      /* the rest of People still works when the road is unavailable */
    }
  }, []);

  const mentorshipAll = useMemo(() => {
    const seen = new Set<string>();
    return [...(mentorship?.history ?? []), ...olderMentorship].filter((entry) => {
      if (seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    });
  }, [mentorship?.history, olderMentorship]);
  const mentorshipHistoryTotal = mentorship?.historyTotal ?? 0;

  async function loadOlderMentorshipHistory() {
    const last = mentorshipAll[mentorshipAll.length - 1];
    if (!last || loadingOlderMentorship) return;
    setLoadingOlderMentorship(true);
    setOlderMentorshipError('');
    try {
      const page = await http<MentorshipHistoryPage>(
        `/api/mentorship/history?before=${encodeURIComponent(last.cursor)}`,
      );
      if (page.history.length === 0) setMentorshipHistoryDone(true);
      setOlderMentorship((rows) => {
        const seen = new Set([...(mentorship?.history ?? []), ...rows].map((row) => row.id));
        return [...rows, ...page.history.filter((row) => !seen.has(row.id))];
      });
    } catch (err) {
      setOlderMentorshipError(err instanceof Error ? err.message : 'Could not read older roads.');
    } finally {
      setLoadingOlderMentorship(false);
    }
  }

  const loadNotices = useCallback(async () => {
    try {
      setNotices(await http<NoticeList>('/api/notices'));
    } catch {
      /* the board is optional: the rest of People still works */
    }
  }, []);

  const refreshSearch = useCallback(async () => {
    const needle = nameQuery.trim();
    if (needle.length < 2) return;
    try {
      const view = await http<PlayerSearchView>(`/api/players/search?q=${encodeURIComponent(needle)}`);
      setFound(view);
      setSearchResults(view.results);
      setSearchCursor(view.cursor ?? view.nextCursor ?? view.next ?? view.before ?? view.nextBefore ?? (view.nextOffset != null ? String(view.nextOffset) : null));
      setSearchHasMore(view.hasMore);
      setSearchProblem('');
    } catch (err) {
      setFound(null);
      setSearchResults([]);
      setSearchCursor(null);
      setSearchHasMore(false);
      setSearchProblem(err instanceof Error ? err.message : 'The search did not answer. Type again.');
    }
  }, [nameQuery]);

  const { onSocial } = game;
  useEffect(() => {
    void loadFriends();
    void loadMail();
    void loadMentorship();
    void loadNotices();
    return onSocial((event) => {
      void loadFriends();
      if (event.type === 'mail') void loadMail();
      if (event.type === 'mentorship') void loadMentorship();
      // Invitations land on the board as well as in their own tab.
      void loadNotices();
    });
  }, [loadFriends, loadMail, loadMentorship, loadNotices, onSocial]);

  // A partial, case-insensitive search goes to the server after a short pause.
  // Two letters are the floor there too; the note explains it.
  useEffect(() => {
    const needle = nameQuery.trim();
    if (needle.length < 2) {
      setFound(null);
      setSearchResults([]);
      setSearchCursor(null);
      setSearchHasMore(false);
      setSearchProblem('');
      setSearchBusy(false);
      return;
    }
    setFound(null);
    setSearchResults([]);
    setSearchCursor(null);
    setSearchHasMore(false);
    let alive = true;
    const timer = setTimeout(() => {
      setSearchBusy(true);
      http<PlayerSearchView>(`/api/players/search?q=${encodeURIComponent(needle)}`)
        .then((view) => {
          if (alive) {
            setFound(view);
            setSearchResults(view.results);
            setSearchCursor(view.cursor ?? view.nextCursor ?? view.next ?? view.before ?? view.nextBefore ?? (view.nextOffset != null ? String(view.nextOffset) : null));
            setSearchHasMore(view.hasMore);
            setSearchProblem('');
          }
        })
        .catch((err: unknown) => {
          if (alive) {
            setFound(null);
            setSearchResults([]);
            setSearchCursor(null);
            setSearchHasMore(false);
            setSearchProblem(err instanceof Error ? err.message : 'The search did not answer. Type again.');
          }
        })
        .finally(() => {
          if (alive) setSearchBusy(false);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [nameQuery]);

  async function loadMoreSearch() {
    const needle = nameQuery.trim();
    if (needle.length < 2 || loadingMoreSearch || !searchCursor || !searchHasMore) return;
    setLoadingMoreSearch(true);
    try {
      const view = await http<PlayerSearchView>(
        `/api/players/search?q=${encodeURIComponent(needle)}&before=${encodeURIComponent(searchCursor)}`,
      );
      setSearchResults((rows) => {
        const seen = new Set(rows.map((row) => row.name));
        return [...rows, ...view.results.filter((row) => !seen.has(row.name))];
      });
      setFound(view);
      setSearchCursor(view.cursor ?? view.nextCursor ?? view.next ?? view.before ?? view.nextBefore ?? (view.nextOffset != null ? String(view.nextOffset) : null));
      setSearchHasMore(view.hasMore);
      setSearchProblem('');
    } catch (err) {
      setSearchProblem(err instanceof Error ? err.message : 'The search did not answer. Type again.');
    } finally {
      setLoadingMoreSearch(false);
    }
  }

  const matches = useMemo(() => makeMatcher(query), [query]);

  const here = state.nearby.filter((player) => player.name !== self && matches(player.name, player.locationName));
  const friendsShown = friends.friends.filter((friend) => matches(friend.name));
  const requestsShown = friends.incoming.filter((request) => matches(request.name));
  const outgoingShown = (friends.outgoing ?? []).filter((request) => matches(request.name));
  const lapsedShown = (friends.lapsed ?? []).filter((request) => matches(request.name));

  const candidates = useMemo(
    () =>
      [...new Set([...friends.friends.map((friend) => friend.name), ...state.nearby.map((player) => player.name)])]
        .filter((name) => name !== self)
        .sort((a, b) => a.localeCompare(b)),
    [friends, state.nearby, self],
  );

  const ledger = game.chat.filter((line) => line.channel === 'system');
  const ledgerShown = ledgerAll ? ledger : ledger.slice(-10);

  async function openProfile(name: string) {
    setLoading(true);
    try {
      setProfile(await http<Profile>(`/api/profile/${encodeURIComponent(name)}`));
    } catch (err) {
      game.toast(err instanceof Error ? err.message : 'No such legend.', 'bad');
    } finally {
      setLoading(false);
    }
  }

  function whisper(e: React.FormEvent) {
    e.preventDefault();
    // The server refuses a whisper to an offline character and the gateway
    // reports it, so nothing is claimed here that did not happen.
    if (!target.trim() || !message.trim()) return;
    if (game.sendPm(target, message)) setMessage('');
  }

  async function removeFriend(charId: string) {
    setPending('remove');
    try {
      const result = await game.act('/api/friends/remove', { charId });
      if (result) await loadFriends();
    } finally {
      setPending('');
      setRemove(null);
    }
  }

  async function blockName(name: string) {
    setPending('block');
    try {
      const result = await game.act('/api/friends/block', { name });
      if (result) {
        await loadFriends();
        await refreshSearch();
      }
    } finally {
      setPending('');
      setBlockTarget(null);
    }
  }

  async function unblockName(name: string) {
    setPending('unblock');
    try {
      const result = await game.act('/api/friends/unblock', { name });
      if (result) {
        await loadFriends();
        await refreshSearch();
      }
    } finally {
      setPending('');
    }
  }

  async function askFriend(name: string) {
    const result = await game.act('/api/friends/request', { name });
    if (result) {
      await loadFriends();
      await refreshSearch();
    }
  }

  function offerTrade(name: string) {
    void game.act('/api/trade/invite', { name });
    navigate('trade');
  }

  async function sendReport(event: React.FormEvent) {
    event.preventDefault();
    if (!reportTarget || reportBusy) return;
    setReportBusy(true);
    try {
      const result = await game.act('/api/players/report', {
        name: reportTarget.name,
        reason: reportReason,
        note: reportNote.trim(),
      });
      if (result) {
        setReportTarget(null);
        setReportNote('');
        setReportReason('harassment');
      }
    } finally {
      setReportBusy(false);
    }
  }

  async function mentorshipAct(path: string, body: Record<string, unknown> = {}) {
    if (mentorBusy) return null;
    setMentorBusy(path);
    try {
      const result = await game.act(path, body);
      const view = result?.view as MentorshipView | undefined;
      if (view) {
        setMentorship(view);
        setOlderMentorship([]);
        setOlderMentorshipError('');
        setMentorshipHistoryDone(false);
      } else await loadMentorship();
      return result;
    } finally {
      setMentorBusy('');
    }
  }

  async function askMentor(e: React.FormEvent) {
    e.preventDefault();
    if (!mentorName.trim()) return;
    const result = await mentorshipAct('/api/mentorship/request', { name: mentorName.trim() });
    // Keep the typed name when the request failed so the player can retry.
    if (result) setMentorName('');
  }

  async function openMail(letter: MailEntry) {
    setOpenLetter(letter);
    if (letter.readAt !== null) return;
    const result = await game.act(`/api/mail/${encodeURIComponent(letter.id)}/read`);
    const entry = result?.entry as MailEntry | undefined;
    if (entry) {
      setOpenLetter(entry);
      setOlderLetters((rows) => rows.map((row) => (row.id === entry.id ? entry : row)));
    }
    await loadMail();
  }

  async function loadOlderLetters() {
    const last = mailItems[mailItems.length - 1];
    if (!last || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError('');
    try {
      const page = await http<MailInbox>(
        `/api/mail?before=${encodeURIComponent(`${last.createdAt}:${last.id}`)}`,
      );
      setOlderLetters((prev) => [...prev, ...page.mail]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The mailbox did not answer. Try again.';
      setOlderError(message);
      game.toast(message, 'bad');
    } finally {
      setLoadingOlder(false);
    }
  }

  async function claimLetter(letter: MailEntry) {
    setMailBusy(letter.id);
    try {
      const result = await game.act(`/api/mail/${encodeURIComponent(letter.id)}/claim`);
      if (result) {
        // The server moved the value, so the loaded older row follows it.
        setOlderLetters((rows) =>
          rows.map((row) =>
            row.id === letter.id ? { ...row, claimedAt: Date.now(), readAt: row.readAt ?? Date.now() } : row,
          ),
        );
        setOpenLetter(null);
        await loadMail();
        void game.refresh();
      }
    } finally {
      setMailBusy('');
    }
  }

  async function deleteLetter(letter: MailEntry, discardAttachments = false) {
    setMailBusy(letter.id);
    try {
      const result = await game.act(`/api/mail/${encodeURIComponent(letter.id)}/delete`, { discardAttachments });
      if (result) {
        setOlderLetters((rows) => rows.filter((row) => row.id !== letter.id));
        setOpenLetter(null);
        setDiscard(null);
        await loadMail();
      }
    } finally {
      setMailBusy('');
    }
  }

  function startCompose(to = '', subject = '') {
    setCompose({ to, subject: subject.slice(0, 80), body: '', gold: '', items: [] });
    setComposeDirty(false);
    setDiscardCompose(false);
  }

  function editCompose(next: MailCompose) {
    setCompose(next);
    setComposeDirty(true);
  }

  function closeCompose() {
    setCompose(null);
    setComposeDirty(false);
    setDiscardCompose(false);
  }

  function requestCloseCompose() {
    if (mailBusy === 'send') return;
    if (composeDirty && compose) setDiscardCompose(true);
    else closeCompose();
  }

  function replyTo(letter: MailEntry) {
    if (letter.fromSystem) return;
    const subject = letter.subject.startsWith('Re: ') ? letter.subject : `Re: ${letter.subject}`;
    setOpenLetter(null);
    startCompose(letter.senderName, subject.slice(0, 80));
  }

  function attachItem(inventoryId: string) {
    if (!compose) return;
    if (compose.items.some((entry) => entry.inventoryId === inventoryId)) return;
    editCompose({ ...compose, items: [...compose.items, { inventoryId, qty: 1 }] });
  }

  function setAttachQty(inventoryId: string, qty: number) {
    if (!compose) return;
    editCompose({
      ...compose,
      items: compose.items.map((entry) =>
        entry.inventoryId === inventoryId ? { ...entry, qty } : entry,
      ),
    });
  }

  async function sendLetter(e: React.FormEvent) {
    e.preventDefault();
    if (!compose) return;
    setMailBusy('send');
    try {
      const result = await game.act('/api/mail/send', {
        toName: compose.to,
        subject: compose.subject,
        body: compose.body,
        gold: Number(compose.gold) || 0,
        items: compose.items.map((entry) => ({ inventoryId: entry.inventoryId, qty: entry.qty })),
      });
      if (result) {
        closeCompose();
        await loadMail();
        void game.refresh();
      }
    } finally {
      setMailBusy('');
    }
  }

  async function markNoticesRead(ids?: string[]) {
    setNoticeBusy(true);
    try {
      const result = await game.act('/api/notices/read', ids ? { ids } : { all: true });
      if (result) setNotices(result as unknown as NoticeList);
      void game.refresh();
    } finally {
      setNoticeBusy(false);
    }
  }

  const waiting = friends.incoming.length;
  const unread = letters?.unread ?? 0;
  const noticesUnread = notices?.unread ?? 0;
  // Newest page plus every older page loaded, in one fixed order. Two letters
  // can share a millisecond, so the id breaks the tie the same way the server
  // does and a row can never appear twice.
  const mailItems = useMemo(() => {
    const newest = letters?.mail ?? [];
    const extra = olderLetters.filter((row) => !newest.some((first) => first.id === row.id));
    return [...newest, ...extra].sort((a, b) =>
      b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    );
  }, [letters, olderLetters]);
  const mailCount = Math.max(letters?.total ?? 0, mailItems.length);
  const mailHasMore = mailItems.length < mailCount;
  const eligible = state.inventory.items.filter(
    (item) =>
      !item.equipped &&
      item.upgrade === 0 &&
      item.affixes.length === 0 &&
      item.rarity === 'common' &&
      (item.kind === 'material' || item.kind === 'consumable'),
  );

  function expiryWords(expiresAt: number): string {
    return relativeText(expiresAt, clockNow(), 'expires', 'expired');
  }

  return (
    <div className="social-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">{state.onlineCount} traveller(s) online</p>
          <h1 className="display">People</h1>
          <p className="lede">
            Presence is live over WebSocket. Anyone in the same world appears here; whispers reach anyone online, in any
            world.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">channel</span>
          <strong className={`socket-text ${game.socketStatus}`}>
            {game.socketStatus === 'online' ? 'online' : connectionChip(game.socketStatus, game.online)}
          </strong>
          <span className="fineprint">{waiting} friend request(s) waiting</span>
        </div>
      </header>

      <Toolbar
        right={
          <span className="ps-count">
            {here.length} here · {friendsShown.length} friends
          </span>
        }
      >
        <SearchInput value={query} onChange={setQuery} placeholder="search people" label="Search people" />
      </Toolbar>

      <Panel
        title="Find a character"
        kicker={searchBusy ? 'searching…' : found ? `${found.total} match${found.total === 1 ? '' : 'es'}` : 'by name'}
      >
        <label className="field">
          <span>Part of a name</span>
          <input
            value={nameQuery}
            onChange={(event) => setNameQuery(event.target.value)}
            maxLength={32}
            placeholder="at least two letters, any case"
            aria-label="Search characters by name"
          />
        </label>
        {searchProblem && <p className="fineprint">{searchProblem}</p>}
        {found && (
          <>
            <p className="fineprint">{found.note}</p>
            {searchResults.length > 0 && (
              <div className="player-list ps-search-results">
                {searchResults.map((person) => (
                  <div key={person.name} className="player-row">
                    <AvatarCard avatar={person.avatar} size="sm" name={person.name} />
                    <div className="player-meta">
                      <strong>{person.name}</strong>
                      <small>
                        {person.speciesName} · level {person.level} · power {person.power}
                      </small>
                      {person.guild ? (
                        <Chip color="var(--gold)">
                          [{person.guild.tag}] {person.guild.name}
                        </Chip>
                      ) : (
                        <small>no guild</small>
                      )}
                    </div>
                    <div className="ps-row-actions">
                      <button className="btn tiny ghost" disabled={loading} onClick={() => openProfile(person.name)}>
                        Profile
                      </button>
                      {person.isSelf && <span className="fineprint">This is you.</span>}
                      {person.blockedByMe && (
                        <>
                          <span className="fineprint">You blocked this character.</span>
                          <button
                            className="btn tiny ghost"
                            disabled={pending === 'unblock'}
                            onClick={() => void unblockName(person.name)}
                          >
                            Unblock
                          </button>
                          <button className="btn tiny danger" onClick={() => setReportTarget({ name: person.name })}>
                            Report
                          </button>
                        </>
                      )}
                      {!person.isSelf && !person.blockedByMe && (
                        <>
                          <button className="btn tiny" onClick={() => offerTrade(person.name)}>
                            Trade
                          </button>
                          <button className="btn tiny ghost" onClick={() => startCompose(person.name)}>
                            Send letter
                          </button>
                          {person.isFriend ? (
                            <button className="btn tiny ghost" disabled>
                              Friends
                            </button>
                          ) : person.requestPending ? (
                            <button className="btn tiny ghost" disabled>
                              {person.pendingDirection === 'outgoing' ? 'Request sent' : 'Request waiting'}
                            </button>
                          ) : (
                            <button className="btn tiny ghost" onClick={() => void askFriend(person.name)}>
                              Add friend
                            </button>
                          )}
                          <button className="btn tiny ghost" onClick={() => setBlockTarget({ name: person.name })}>
                            Block
                          </button>
                          <button className="btn tiny danger" onClick={() => setReportTarget({ name: person.name })}>
                            Report
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {searchHasMore && (
              <button
                className="btn small ghost"
                disabled={loadingMoreSearch}
                onClick={() => void loadMoreSearch()}
              >
                {loadingMoreSearch
                  ? 'Reading…'
                  : `Show more (${Math.max(0, (found?.total ?? 0) - searchResults.length)} more)`}
              </button>
            )}
          </>
        )}
        <p className="fineprint">
          Search is partial and ignores case. A card shows name, species, level, power and guild only — never gold,
          account, world or location.
        </p>
      </Panel>

      <Panel
        title="Notices"
        kicker={noticesUnread > 0 ? `${noticesUnread} unread` : 'nothing waiting'}
        actions={
          noticesUnread > 0 ? (
            <button className="btn small ghost" disabled={noticeBusy} onClick={() => void markNoticesRead()}>
              Mark all read
            </button>
          ) : undefined
        }
      >
        {!notices || notices.notices.length === 0 ? (
          <Empty>Nothing needs you. The doors are quiet.</Empty>
        ) : (
          <>
            <div className="notice-list">
              {notices.notices.map((notice) => (
                <div key={notice.id} className={`notice-row ${notice.read ? '' : 'unread'}`}>
                  <div className="notice-meta">
                    <span className="notice-label">{notice.label}</span>
                    <span className="fineprint">{timeAgo(notice.createdAt)}</span>
                  </div>
                  <strong className="notice-title">{notice.title}</strong>
                  <p className="notice-body">{notice.body}</p>
                  <div className="ps-row-actions">
                    {notice.action && (
                      <button
                        className="btn tiny ghost"
                        onClick={() => {
                          if (!notice.read) void markNoticesRead([notice.id]);
                          navigate(noticeTab(notice.action!, notice.kind));
                        }}
                      >
                        Open
                      </button>
                    )}
                    {!notice.read && (
                      <button
                        className="btn tiny ghost"
                        disabled={noticeBusy}
                        onClick={() => void markNoticesRead([notice.id])}
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className="fineprint">
              {notices.total} kept, up to {notices.cap}. Older rows leave after 30 days. An invitation stops waiting
              when it is answered or lapses: party and guild invitations after ten minutes, friend requests after
              seven days.
            </p>
          </>
        )}
      </Panel>

      <div className="social-columns">
        <div>
          <Group label="Letters" count={unread} open={isOpen('letters')} onToggle={() => toggle('letters')}>
            <div className="mail-toolbar">
              <button className="btn small primary" onClick={() => startCompose()}>
                Write a letter
              </button>
              <span className="fineprint">
                {unread} unread ·{' '}
                {mailHasMore
                  ? `${mailItems.length} of ${mailCount} shown`
                  : `${mailCount} letter${mailCount === 1 ? '' : 's'}`}{' '}
                · letters wait 30 days
              </span>
            </div>
            {mailCount === 0 ? (
              <Empty>No letters. Post one to a friend.</Empty>
            ) : (
              <div className="mail-list">
                {mailItems.map((letter) => {
                  const value = letter.gold > 0 || letter.items.length > 0;
                  return (
                    <button
                      key={letter.id}
                      className={`mail-row ${letter.readAt === null ? 'unread' : ''}`}
                      onClick={() => void openMail(letter)}
                      aria-label={`${letter.readAt === null ? 'Unread letter' : 'Letter'}: ${letter.subject}`}
                    >
                      <span className="mail-sender">{letter.senderName}</span>
                      <span className="mail-subject">{letter.subject}</span>
                      <span className="mail-meta">
                        {letter.gold > 0 && <span className="mail-gold">{letter.gold} gold</span>}
                        {letter.items.map((item) => (
                          <span key={item.templateId} className="mail-attach">
                            {item.name} × {item.qty}
                          </span>
                        ))}
                        {letter.claimedAt !== null ? 'claimed' : expiryWords(letter.expiresAt)}
                        {!value && letter.claimedAt === null ? ' · no attachments' : ''}
                      </span>
                    </button>
                  );
                })}
                {mailHasMore && (
                  <div className="mail-more">
                    <button className="btn small ghost" disabled={loadingOlder} onClick={() => void loadOlderLetters()}>
                      {loadingOlder
                        ? 'Loading older letters…'
                        : `Show older letters (${mailCount - mailItems.length} more)`}
                    </button>
                    <p className="fineprint">
                      You are looking at the newest {mailItems.length} of {mailCount} letters. The unread count covers
                      the whole mailbox. Older letters still wait, and the gold and items inside them can be claimed,
                      until their thirty days are gone.
                    </p>
                    {olderError && <p className="fineprint mail-error">{olderError}</p>}
                  </div>
                )}
              </div>
            )}
          </Group>

          <Group
            label="Waiting on you"
            count={requestsShown.length}
            open={isOpen('requests')}
            onToggle={() => toggle('requests')}
          >
            {requestsShown.length === 0 ? (
              <Empty>No friend request is waiting on your answer. A request lapses after seven days.</Empty>
            ) : (
              <div className="player-list">
                {requestsShown.map((request) => (
                  <div key={request.requestId} className="player-row">
                    <AvatarCard avatar={request.avatar} size="sm" />
                    <div className="player-meta">
                      <small>asked {timeAgo(request.createdAt)}</small>
                    </div>
                    <div className="button-row">
                      <button
                        className="btn tiny primary"
                        onClick={() => {
                          void game
                            .act('/api/friends/respond', { requestId: request.requestId, accept: true })
                            .then(loadFriends);
                        }}
                      >
                        Accept
                      </button>
                      <button
                        className="btn tiny ghost"
                        onClick={() => {
                          void game
                            .act('/api/friends/respond', { requestId: request.requestId, accept: false })
                            .then(loadFriends);
                        }}
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Group>

          <Group
            label="Waiting on them"
            count={outgoingShown.length}
            open={isOpen('requests')}
            onToggle={() => toggle('requests')}
          >
            {outgoingShown.length === 0 ? (
              <Empty>No request of yours is waiting on an answer. Unanswered requests lapse after seven days.</Empty>
            ) : (
              <div className="player-list">
                {outgoingShown.map((request) => (
                  <div key={request.requestId} className="player-row">
                    <AvatarCard avatar={request.avatar} size="sm" />
                    <div className="player-meta">
                      <small>asked {timeAgo(request.createdAt)}</small>
                    </div>
                    <div className="button-row">
                      <button
                        className="btn tiny ghost"
                        onClick={() => {
                          void game
                            .act('/api/friends/withdraw', { requestId: request.requestId })
                            .then(loadFriends);
                        }}
                      >
                        Withdraw
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Group>

          <Group
            label="Lapsed requests"
            count={lapsedShown.length}
            open={isOpen('requests')}
            onToggle={() => toggle('requests')}
          >
            {lapsedShown.length === 0 ? (
              <Empty>No request of yours has lapsed.</Empty>
            ) : (
              <div className="player-list">
                {lapsedShown.map((request) => (
                  <div key={request.requestId} className="player-row">
                    <AvatarCard avatar={request.avatar} size="sm" />
                    <div className="player-meta">
                      <small>
                        asked {timeAgo(request.createdAt)} · lapsed after seven days
                        {request.lapsedAt ? ` · ${timeAgo(request.lapsedAt)}` : ''}
                      </small>
                    </div>
                    <div className="button-row">
                      <button
                        className="btn tiny ghost"
                        onClick={() => void askFriend(request.name)}
                      >
                        Ask again
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Group>

          <Group
            label="Friends"
            count={friendsShown.length}
            open={isOpen('friends')}
            onToggle={() => toggle('friends')}
          >
            {friendsShown.length === 0 ? (
              <Empty
                action={
                  <button className="btn small ghost" onClick={() => navigate('party')}>
                    Ask someone in Party
                  </button>
                }
              >
                {friends.friends.length === 0 ? 'No friends yet.' : 'No friend matches this search.'}
              </Empty>
            ) : (
              <div className="player-list">
                {friendsShown.map((friend) => (
                  <div key={friend.charId} className="player-row">
                    <AvatarCard avatar={friend.avatar} size="sm" />
                    <div className="player-meta">
                      <small>
                        {friend.species} · friends since {timeAgo(friend.friendsSince)}
                      </small>
                    </div>
                    <div className="ps-row-actions">
                      <button className="btn tiny ghost" onClick={() => setTarget(friend.name)}>
                        Whisper
                      </button>
                      <button className="btn tiny ghost" disabled={loading} onClick={() => openProfile(friend.name)}>
                        Profile
                      </button>
                      <button className="btn tiny" onClick={() => offerTrade(friend.name)}>
                        Trade
                      </button>
                      <button
                        className="btn tiny danger"
                        onClick={() => setRemove({ charId: friend.charId, name: friend.name })}
                      >
                        Remove
                      </button>
                      <button className="btn tiny ghost" onClick={() => setBlockTarget({ name: friend.name })}>
                        Block
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Group>

          <Group
            label="Mentorship"
            count={mentorship?.pairs.length ?? 0}
            open={isOpen('mentorship')}
            onToggle={() => toggle('mentorship')}
          >
            {!mentorship ? (
              <Empty>Reading the road…</Empty>
            ) : (
              <>
                <p className="fineprint">{mentorship.eligibility.reason}</p>
                <div className="chips mt">
                  <Chip color="var(--gold)">{mentorship.points.mentorPoints} honour</Chip>
                  {mentorship.role && (
                    <Chip color="var(--accent)">{mentorship.role === 'mentor' ? 'mentor' : 'mentee'}</Chip>
                  )}
                  {mentorship.eligibility.canMentor && (
                    <Chip>
                      {mentorship.activeMentees}/{mentorship.maxMentees} mentees · {mentorship.acceptedToday} new today
                    </Chip>
                  )}
                  {mentorship.points.nextLifetime && (
                    <Chip>
                      next title {mentorship.points.nextLifetime.title} at {mentorship.points.nextLifetime.points}
                    </Chip>
                  )}
                </div>

                {mentorship.incoming.length > 0 && (
                  <div className="mentorship-requests">
                    <p className="kicker">waiting on you</p>
                    {mentorship.incoming.map((request) => (
                      <div key={request.id} className="player-row">
                        <div className="player-meta">
                          <strong>{request.name}</strong>
                          <small>
                            level {request.level} · asks you as {request.role} · {timeAgo(request.createdAt)}
                          </small>
                        </div>
                        <div className="button-row">
                          <button
                            className="btn tiny primary"
                            disabled={Boolean(mentorBusy)}
                            onClick={() => void mentorshipAct('/api/mentorship/accept', { id: request.id })}
                          >
                            Accept
                          </button>
                          <button
                            className="btn tiny ghost"
                            disabled={Boolean(mentorBusy)}
                            onClick={() => void mentorshipAct('/api/mentorship/decline', { id: request.id })}
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {mentorship.outgoing.length > 0 && (
                  <div className="mentorship-requests">
                    <p className="kicker">your request</p>
                    {mentorship.outgoing.map((request) => (
                      <p key={request.id} className="fineprint">
                        {request.name} · level {request.level} · as {request.role} · waits until{' '}
                        {localText(request.expiresAt, clockNow())}
                      </p>
                    ))}
                  </div>
                )}

                {mentorship.pairs.length === 0 ? (
                  <Empty>No active pair. A hand on the road starts with a name.</Empty>
                ) : (
                  mentorship.pairs.map((pair) => (
                    <div key={pair.id} className="mentorship-pair">
                      <div className="ps-section-title">
                        <strong>
                          {pair.role === 'mentor' ? 'Mentor to' : 'Mentee of'} {pair.otherName}
                        </strong>
                        <span className="fineprint">
                          level {pair.otherLevel} · {pair.claimedCount} claimed · {pair.pointsEarned} honour
                        </span>
                      </div>
                      <ul className="mentorship-checklist">
                        {pair.milestones.map((milestone) => (
                          <li
                            key={milestone.id}
                            className={`${milestone.claimed ? 'claimed' : ''} ${milestone.reached ? 'reached' : ''}`}
                          >
                            <span className="mentorship-mark">
                              {milestone.claimed ? '✓' : milestone.reached ? '•' : '○'}
                            </span>
                            <span className="mentorship-label">
                              {milestone.label}
                              <small>
                                {milestone.claimed
                                  ? 'claimed'
                                  : milestone.preMet
                                    ? 'already true before pairing — pays nothing'
                                    : milestone.reached
                                      ? `${milestone.gold} gold + ${milestone.itemName} · ${milestone.points} honour`
                                      : milestone.description}
                              </small>
                            </span>
                            {milestone.reached && !milestone.claimed && (
                              <button
                                className="btn tiny primary"
                                disabled={Boolean(mentorBusy)}
                                onClick={() =>
                                  void mentorshipAct(`/api/mentorship/milestones/${pair.id}/claim`, {
                                    milestoneId: milestone.id,
                                  })
                                }
                              >
                                Claim
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                      <button
                        className="btn tiny danger"
                        disabled={Boolean(mentorBusy)}
                        onClick={() => setEndPair({ id: pair.id, otherName: pair.otherName, role: pair.role })}
                      >
                        End pair
                      </button>
                    </div>
                  ))
                )}

                <form className="mentorship-ask" onSubmit={askMentor}>
                  <label className="field">
                    <span>Ask by name</span>
                    <input
                      value={mentorName}
                      onChange={(e) => setMentorName(e.target.value)}
                      maxLength={40}
                      placeholder="exact character name"
                    />
                  </label>
                  <button
                    className="btn small primary"
                    type="submit"
                    disabled={!mentorName.trim() || Boolean(mentorBusy)}
                  >
                    Ask to walk together
                  </button>
                </form>
                <p className="fineprint">
                  A request waits {mentorship.catalog.caps.requestTtlDays} days. Either side may end a pair at any time;
                  claimed milestones are kept and the rest are forfeited. A mentor who ends a pair cannot take a new one
                  until the next UTC day.
                </p>

                {mentorshipAll.length > 0 && (
                  <div className="mentorship-history">
                    <p className="kicker">
                      recent roads
                      {mentorshipHistoryTotal > 0 ? ` · ${mentorshipAll.length} of ${mentorshipHistoryTotal}` : ''}
                    </p>
                    {mentorshipAll.map((pair) => (
                      <p key={pair.id} className="fineprint">
                        {pair.role === 'mentor' ? 'Mentored' : 'Walked with'} {pair.otherName} · {pair.status} ·{' '}
                        {pair.claimedCount} claimed
                      </p>
                    ))}
                    {!mentorshipHistoryDone && mentorshipAll.length < mentorshipHistoryTotal && (
                      <div className="ladder-more">
                        <button
                          className="btn small ghost"
                          disabled={loadingOlderMentorship}
                          onClick={() => void loadOlderMentorshipHistory()}
                        >
                          {loadingOlderMentorship
                            ? 'Loading older roads…'
                            : `Show older roads (${mentorshipHistoryTotal - mentorshipAll.length} more)`}
                        </button>
                        {olderMentorshipError && <p className="fineprint ladder-error">{olderMentorshipError}</p>}
                      </div>
                    )}
                    {mentorshipHistoryTotal > 0 && (
                      <p className="fineprint ladder-note">
                        {mentorshipAll.length < mentorshipHistoryTotal
                          ? `You are looking at the newest ${mentorshipAll.length} of ${mentorshipHistoryTotal} settled roads.`
                          : `That is all ${mentorshipHistoryTotal} settled road${mentorshipHistoryTotal === 1 ? '' : 's'}.`}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </Group>

          <Group
            label="Blocked"
            count={friends.blocked.length}
            open={isOpen('blocked')}
            onToggle={() => toggle('blocked')}
          >
            {friends.blocked.length === 0 ? (
              <Empty>You have blocked nobody.</Empty>
            ) : (
              <div className="player-list">
                {friends.blocked.map((entry) => (
                  <div key={entry.charId} className="player-row">
                    <AvatarCard avatar={entry.avatar} size="sm" />
                    <div className="player-meta">
                      <small>
                        level {entry.level} · blocked {timeAgo(entry.blockedSince)}
                      </small>
                    </div>
                    <button
                      className="btn tiny ghost"
                      disabled={pending === 'unblock'}
                      onClick={() => void unblockName(entry.name)}
                    >
                      Unblock
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Group>

          <Group label="In this world" count={here.length} open={isOpen('nearby')} onToggle={() => toggle('nearby')}>
            {here.length === 0 ? (
              <Empty>
                {state.nearby.length <= 1
                  ? 'Nobody else is in this world. Try the Crossroads — the plaza is usually busy.'
                  : 'No traveller matches this search.'}
              </Empty>
            ) : (
              <div className="player-list">
                {here.map((player) => (
                  <div key={player.charId} className="player-row">
                    <AvatarCard avatar={player.avatar} size="sm" name={player.name} />
                    <div className="player-meta">
                      <small>
                        power {player.power} · {player.locationName}
                      </small>
                    </div>
                    <div className="ps-row-actions">
                      <button className="btn tiny ghost" disabled={loading} onClick={() => openProfile(player.name)}>
                        Profile
                      </button>
                      <button className="btn tiny" onClick={() => offerTrade(player.name)}>
                        Trade
                      </button>
                      <button className="btn tiny" onClick={() => setTarget(player.name)}>
                        Whisper
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Group>
        </div>

        <div>
          <Panel title="Whisper" kicker="private, server-relayed">
            <form className="whisper-form" onSubmit={whisper}>
              <label className="field">
                <span>To</span>
                <div className="ps-picker">
                  <select
                    value={candidates.includes(target) ? target : ''}
                    onChange={(e) => setTarget(e.target.value)}
                    aria-label="Pick a whisper recipient"
                  >
                    <option value="">pick someone…</option>
                    {candidates.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder="or type a name"
                    maxLength={20}
                    autoComplete="off"
                    aria-label="Whisper recipient name"
                  />
                </div>
              </label>
              <label className="field">
                <span>Message</span>
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  maxLength={400}
                  rows={3}
                  placeholder="say it plainly"
                />
              </label>
              <button className="btn primary small" type="submit" disabled={!target.trim() || !message.trim()}>
                Send whisper
              </button>
              <p className="fineprint">
                The server delivers a whisper only to a character who is online and refuses the rest; nothing is stored
                for later.
              </p>
            </form>
          </Panel>

          <Panel title="Where to go next" kicker="all of these are live">
            <p className="fineprint">
              Friendships and parties are live in the Party panel. Guilds have rosters, vaults and missions. Arenas run
              rated bouts, and raids open for four players at the boss door.
            </p>
            <div className="chips mt">
              <Chip color="var(--accent)">parties</Chip>
              <Chip color="var(--gold)">friends</Chip>
              <Chip color="var(--good)">guilds</Chip>
              <Chip color="var(--danger)">arenas</Chip>
              <Chip color="var(--energy)">raids</Chip>
            </div>
            <div className="button-row mt">
              <button className="btn small primary" onClick={() => navigate('party')}>
                Party &amp; friends
              </button>
              <button className="btn small ghost" onClick={() => navigate('guild')}>
                Guild
              </button>
              <button className="btn small ghost" onClick={() => navigate('arena')}>
                Arena
              </button>
              <button className="btn small ghost" onClick={() => navigate('rankings')}>
                Rankings
              </button>
            </div>
          </Panel>
        </div>
      </div>

      <Panel
        title="Live ledger"
        kicker={`${ledger.length} world event(s) this session`}
        actions={
          ledger.length > 10 ? (
            <button className="btn tiny ghost" onClick={() => setLedgerAll(!ledgerAll)}>
              {ledgerAll ? 'Show last 10' : `Show all ${ledger.length}`}
            </button>
          ) : undefined
        }
      >
        <div className="chat-replay">
          {ledger.length === 0 && <Empty>No world events yet in this session.</Empty>}
          {ledgerShown.map((line) => (
            <p key={line.id} className="chat-line system">
              <span className="chat-channel">[world]</span>
              <span className="chat-text">{line.text}</span>
            </p>
          ))}
        </div>
        {!ledgerAll && ledger.length > 10 && (
          <p className="fineprint">Newest 10 shown. Use “Show all” for the rest of this session.</p>
        )}
      </Panel>

      <Modal open={Boolean(profile)} onClose={() => setProfile(null)} title={profile?.name} wide>
        {profile && (
          <div className="profile">
            <div className="profile-head">
              <AvatarCard avatar={profile.avatar} size="md" />
              <div>
                <h3>{profile.name}</h3>
                <p className="fineprint">
                  {profile.speciesName} · level {profile.level} · power {profile.power}
                </p>
                <p className="fineprint">
                  {profile.guild ? `${profile.guild.name} [${profile.guild.tag}]` : 'no guild'}
                </p>
                {profile.formerName && <p className="fineprint">Formerly {profile.formerName}.</p>}
                <p className="fineprint">
                  {profile.factionName ?? 'unaffiliated'} · boss damage {profile.bossDamage.toLocaleString()}
                </p>
                {profile.travelCompanion && (
                  <p className="fineprint profile-travel-companion">
                    <strong>Travel companion:</strong> {profile.travelCompanion.name} ({profile.travelCompanion.species}) —{' '}
                    {profile.travelCompanion.staminaDiscountPct}% less travel stamina after Wayfarer.
                  </p>
                )}
                {profile.mentorship && (
                  <p className="fineprint">
                    <Chip color="var(--gold)">
                      {profile.mentorship.role === 'mentor' ? 'mentor to' : 'mentee of'} {profile.mentorship.name}
                    </Chip>
                  </p>
                )}
              </div>
            </div>
            {profile.titles.length > 0 && (
              <div className="chips">
                {profile.titles.map((title) => (
                  <Chip key={title} color="var(--gold)">
                    {title}
                  </Chip>
                ))}
              </div>
            )}
            <p className="kicker mt">equipped</p>
            <ul className="equip-readout">
              {profile.equipped.length === 0 && <li>Nothing equipped. Bold.</li>}
              {profile.equipped.map((item) => (
                <li key={`${item.slot}-${item.name}`}>
                  <span className="mono">{item.slot}</span> {item.name} {item.upgrade > 0 ? `+${item.upgrade}` : ''}{' '}
                  <span className="fineprint">({item.rarity})</span>
                </li>
              ))}
            </ul>
            <div className="button-row">
              <button
                className="btn small"
                onClick={() => {
                  setTarget(profile.name);
                  setProfile(null);
                }}
              >
                Whisper
              </button>
              <button
                className="btn small"
                onClick={() => {
                  void game.act('/api/trade/invite', { name: profile.name });
                  setProfile(null);
                  navigate('trade');
                }}
              >
                Trade
              </button>
              <button
                className="btn small ghost"
                onClick={() => {
                  askFriend(profile.name);
                  setProfile(null);
                }}
              >
                Add friend
              </button>
              <button
                className="btn small ghost"
                onClick={() => {
                  setBlockTarget({ name: profile.name });
                  setProfile(null);
                }}
              >
                Block
              </button>
              <button
                className="btn small danger"
                onClick={() => {
                  setReportTarget({ name: profile.name });
                  setProfile(null);
                }}
              >
                Report
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(openLetter)} onClose={() => setOpenLetter(null)} title={openLetter?.subject} wide>
        {openLetter && (
          <div className="mail-letter">
            <p className="fineprint">
              {openLetter.fromSystem ? 'The Multiverse Post' : openLetter.senderName} · sent{' '}
              {timeAgo(openLetter.createdAt)} ·{' '}
              {openLetter.claimedAt !== null ? 'claimed' : expiryWords(openLetter.expiresAt)}
            </p>
            <div className="mail-letter-body">{openLetter.body || '(No words, only what is attached.)'}</div>
            {(openLetter.gold > 0 || openLetter.items.length > 0) && (
              <div className="mail-attachments">
                {openLetter.gold > 0 && <Chip color="var(--gold)">{openLetter.gold} gold</Chip>}
                {openLetter.items.map((item) => (
                  <Chip key={item.templateId} color="var(--accent)">
                    {item.name} × {item.qty}
                  </Chip>
                ))}
              </div>
            )}
            <div className="button-row mt">
              {openLetter.claimedAt === null && (
                <button
                  className="btn small primary"
                  disabled={mailBusy === openLetter.id}
                  onClick={() => void claimLetter(openLetter)}
                >
                  Claim {openLetter.gold > 0 ? `${openLetter.gold} gold` : ''}
                  {openLetter.gold > 0 && openLetter.items.length > 0 ? ' and' : ''}
                  {openLetter.items.length > 0 ? ' attachments' : ''}
                </button>
              )}
              {!openLetter.fromSystem && (
                <button className="btn small ghost" onClick={() => replyTo(openLetter)}>
                  Reply
                </button>
              )}
              <button
                className="btn small danger"
                disabled={mailBusy === openLetter.id}
                onClick={() => {
                  if (openLetter.claimedAt === null && (openLetter.gold > 0 || openLetter.items.length > 0)) {
                    setDiscard(openLetter);
                  } else void deleteLetter(openLetter);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(compose)} onClose={requestCloseCompose} title="Write a letter" wide>
        {compose && (
          <form className="mail-compose" onSubmit={sendLetter}>
            <label className="field">
              <span>To</span>
              <input
                value={compose.to}
                onChange={(e) => editCompose({ ...compose, to: e.target.value })}
                maxLength={32}
                autoComplete="off"
                placeholder="exact character name"
                required
              />
              {friends.friends.length > 0 && (
                <select
                  value=""
                  onChange={(e) => e.target.value && editCompose({ ...compose, to: e.target.value })}
                  aria-label="Pick a friend"
                >
                  <option value="">pick a friend…</option>
                  {friends.friends.map((friend) => (
                    <option key={friend.charId} value={friend.name}>
                      {friend.name}
                    </option>
                  ))}
                </select>
              )}
            </label>
            <label className="field">
              <span>Subject</span>
              <input
                value={compose.subject}
                onChange={(e) => editCompose({ ...compose, subject: e.target.value })}
                maxLength={80}
                autoComplete="off"
                required
              />
            </label>
            <label className="field">
              <span>Letter</span>
              <textarea
                value={compose.body}
                onChange={(e) => editCompose({ ...compose, body: e.target.value })}
                maxLength={4000}
                rows={6}
                autoComplete="off"
                placeholder="Words that wait until they read them."
              />
            </label>
            <label className="field">
              <span>Gold (optional)</span>
              <input
                type="number"
                min={0}
                max={state.character.gold}
                value={compose.gold}
                onChange={(e) => editCompose({ ...compose, gold: e.target.value })}
                autoComplete="off"
                placeholder={`you hold ${state.character.gold}`}
              />
            </label>
            <div className="mail-attach-pick">
              <span className="kicker">attachments · plain materials and potions only</span>
              {eligible.length === 0 ? (
                <p className="fineprint">
                  Nothing plain to attach. Equipped, enhanced, affixed and listed items stay put.
                </p>
              ) : (
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) attachItem(e.target.value);
                  }}
                  aria-label="Attach a plain stack"
                >
                  <option value="">attach an item…</option>
                  {eligible.map((item) => (
                    <option key={item.inventoryId} value={item.inventoryId}>
                      {item.name} × {item.qty}
                    </option>
                  ))}
                </select>
              )}
              {compose.items.map((entry) => {
                const item = state.inventory.items.find((row) => row.inventoryId === entry.inventoryId);
                if (!item) return null;
                return (
                  <div key={entry.inventoryId} className="mail-attach-row">
                    <span>{item.name}</span>
                    <input
                      type="number"
                      min={1}
                      max={item.qty}
                      value={entry.qty}
                      aria-label={`Quantity of ${item.name}`}
                      onChange={(e) => setAttachQty(entry.inventoryId, Number(e.target.value))}
                    />
                    <button
                      type="button"
                      className="btn tiny ghost"
                      onClick={() =>
                        editCompose({
                          ...compose,
                          items: compose.items.filter((row) => row.inventoryId !== entry.inventoryId),
                        })
                      }
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="button-row">
              <button className="btn primary" type="submit" disabled={mailBusy === 'send' || !compose.to.trim()}>
                Send letter
              </button>
              <button className="btn ghost" type="button" onClick={requestCloseCompose} disabled={mailBusy === 'send'}>
                Cancel
              </button>
            </div>
            <p className="fineprint">
              The recipient must exist and must not have blocked you. Their mailbox must also have room: it holds
              100 letters that are still unread or unclaimed. Nothing is sent until they open it.
            </p>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={discardCompose}
        title="Discard this letter?"
        confirmLabel="Discard letter"
        busy={mailBusy === 'send'}
        onClose={() => setDiscardCompose(false)}
        onConfirm={closeCompose}
      >
        {compose
          ? `The letter${compose.to.trim() ? ` to ${compose.to.trim()}` : ''} has not been sent. Its subject, words${compose.gold.trim() ? ', gold' : ''}${compose.items.length > 0 ? ', and attachments' : ''} will be lost.`
          : 'The letter has not been sent and will be lost.'}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(discard)}
        title="Delete this letter and its attachments?"
        confirmLabel="Delete anyway"
        busy={Boolean(discard && mailBusy === discard.id)}
        onClose={() => setDiscard(null)}
        onConfirm={() => {
          if (discard) void deleteLetter(discard, true);
        }}
      >
        The gold and items inside are destroyed with it. They cannot be returned.
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(blockTarget)}
        title={blockTarget ? `Block ${blockTarget.name}?` : 'Block'}
        confirmLabel="Block"
        busy={pending === 'block'}
        onClose={() => setBlockTarget(null)}
        onConfirm={() => {
          if (blockTarget) void blockName(blockTarget.name);
        }}
      >
        They are removed from your friends. They cannot send you letters or friend requests, and their whispers are
        refused. They are not told.
      </ConfirmDialog>

      <Modal
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        title={reportTarget ? `Report ${reportTarget.name}` : 'Report'}
      >
        {reportTarget && (
          <form className="mail-compose" onSubmit={sendReport}>
            <label className="field">
              <span>Reason</span>
              <select value={reportReason} onChange={(event) => setReportReason(event.target.value as ReportReason)}>
                <option value="harassment">Harassment</option>
                <option value="spam">Spam</option>
                <option value="scam">Scam or trade fraud</option>
                <option value="cheating">Cheating or exploit</option>
                <option value="name">Offensive name</option>
                <option value="other">Something else</option>
              </select>
            </label>
            <label className="field">
              <span>What happened (optional)</span>
              <textarea
                value={reportNote}
                onChange={(event) => setReportNote(event.target.value)}
                maxLength={400}
                rows={4}
                placeholder="Short and specific. Do not include passwords or private details."
              />
            </label>
            <div className="button-row">
              <button className="btn primary" type="submit" disabled={reportBusy}>
                Send report
              </button>
              <button className="btn ghost" type="button" onClick={() => setReportTarget(null)}>
                Cancel
              </button>
            </div>
            <p className="fineprint">
              An operator reads this. {reportTarget.name} is not told, and a report is not a block. The community rules are in the Terms.
            </p>
            <div className="button-row mt">
              <button type="button" className="btn tiny ghost" onClick={() => setLegal('terms')}>
                Read the rules
              </button>
            </div>
          </form>
        )}
      </Modal>
      {legal && <LegalOverlay id={legal} onClose={() => setLegal(null)} />}

      <ConfirmDialog
        open={Boolean(remove)}
        title={remove ? `Remove ${remove.name}?` : 'Remove friend'}
        confirmLabel="Remove"
        busy={pending === 'remove'}
        onClose={() => setRemove(null)}
        onConfirm={() => {
          if (remove) void removeFriend(remove.charId);
        }}
      >
        They are removed from your friend list. They are not told, and you can send a new request later.
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(endPair)}
        title={endPair ? `End the mentorship with ${endPair.otherName}?` : 'End mentorship'}
        confirmLabel="End the pair"
        busy={Boolean(mentorBusy)}
        onClose={() => setEndPair(null)}
        onConfirm={() => {
          if (!endPair) return;
          const id = endPair.id;
          setEndPair(null);
          void mentorshipAct('/api/mentorship/end', { id });
        }}
      >
        {endPair &&
          (endPair.role === 'mentor'
            ? `${endPair.otherName} stops being your mentee`
            : `${endPair.otherName} stops being your mentor`)}{' '}
        at once. Claimed milestones, gold, honour points and titles stay yours; anything unclaimed is forfeited. You can
        ask again later.
      </ConfirmDialog>
    </div>
  );
}
