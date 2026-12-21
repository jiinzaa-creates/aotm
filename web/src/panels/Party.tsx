import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Chip,
  ConfirmDialog,
  Empty,
  FilterChips,
  Panel,
  SearchInput,
  Sigil,
  SortSelect,
  Toolbar,
  makeMatcher,
  timeAgo,
  useUiPref,
  type SegmentedOption,
} from '../ui.tsx';
import { AvatarCard } from '../components/AvatarCard.tsx';
import { CompanionChip } from '../components/CompanionChip.tsx';
import { http } from '../api.ts';
import type {
  FriendsView,
  LootRollView,
  OpenPartyPage,
  OpenPartyView,
  PartyInviteView,
  PartyView,
  SpoilPage,
  SpoilView,
} from '../types.ts';
import './social-kit.css';

const LOOT_LABELS: Record<string, string> = {
  need_greed: 'need / greed',
  round_robin: 'round robin',
  leader: 'leader takes',
};

const OUTCOME_TEXT: Record<string, string> = {
  won: 'you won it',
  lost: 'you lost the roll',
  passed: 'you passed',
  unclaimed: 'nobody took it',
};

/** An empty vote group reads as "nobody", never as a blank the player must guess at. */
function nameList(names: string[]): string {
  return names.length === 0 ? 'nobody' : names.join(', ');
}

const STATUS_TONE: Record<string, string> = {
  open: 'var(--good)',
  closed: 'var(--muted)',
  disbanded: 'var(--muted)',
};

type RuleFilter = 'all' | 'need_greed' | 'round_robin' | 'leader';
type SizeFilter = 'all' | 'small' | 'large';
type OpenSort = 'newest' | 'members' | 'space';

const RULE_LABELS: [RuleFilter, string][] = [
  ['all', 'Any rule'],
  ['need_greed', 'Need / greed'],
  ['round_robin', 'Round robin'],
  ['leader', 'Leader takes'],
];

const SIZE_LABELS: [SizeFilter, string][] = [
  ['all', 'Any size'],
  ['small', 'Up to 4'],
  ['large', '5 or more'],
];

const SORTS: { id: OpenSort; label: string }[] = [
  { id: 'newest', label: 'Newest' },
  { id: 'members', label: 'Most members' },
  { id: 'space', label: 'Most room' },
];

type Pending = { kind: 'kick'; charId: string; name: string } | { kind: 'leave'; leader: boolean } | null;

export default function PartyPanel({ game }: PanelProps) {
  const state = game.state!;
  const character = state.character;
  const { onSocial } = game;
  const [party, setParty] = useState<PartyView | null>(null);
  const [open, setOpen] = useState<OpenPartyView[]>([]);
  // The listing is paged: one read carries the newest 20 open parties. Older
  // pages load on request and the list is their sum, so a party formed before
  // the newest twenty still has a Join button.
  const [olderOpen, setOlderOpen] = useState<OpenPartyView[]>([]);
  const [openTotal, setOpenTotal] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [friends, setFriends] = useState<FriendsView>({ friends: [], incoming: [], outgoing: [], lapsed: [], blocked: [] });
  const [invites, setInvites] = useState<PartyInviteView[]>([]);
  const [loot, setLoot] = useState<LootRollView[]>([]);
  const [spoils, setSpoils] = useState<SpoilView[]>([]);
  const [olderSpoils, setOlderSpoils] = useState<SpoilView[]>([]);
  const [spoilsTotal, setSpoilsTotal] = useState(0);
  const [loadingOlderSpoils, setLoadingOlderSpoils] = useState(false);
  const [olderSpoilsError, setOlderSpoilsError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [maxSize, setMaxSize] = useState(4);
  const [friendName, setFriendName] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [pending, setPending] = useState('');
  const [confirm, setConfirm] = useState<Pending>(null);

  const [query, setQuery] = useUiPref('party.openSearch', '');
  const [rule, setRule] = useUiPref<RuleFilter>('party.openRule', 'all');
  const [size, setSize] = useUiPref<SizeFilter>('party.openSize', 'all');
  const [sort, setSort] = useUiPref<OpenSort>('party.openSort', 'newest');

  const load = useCallback(async () => {
    try {
      // One parallel round trip: this reload is now driven by pushed events, so
      // every serial request here would be latency the player sees.
      const [mine, roster, listing] = await Promise.all([
        http<{ party: PartyView | null; invites: PartyInviteView[]; loot: LootRollView[]; spoils: SpoilView[]; spoilsTotal?: number }>(
          '/api/party',
        ),
        http<FriendsView>('/api/friends'),
        http<OpenPartyPage>('/api/party/open'),
      ]);
      setParty(mine.party);
      setInvites(mine.invites ?? []);
      setLoot(mine.loot ?? []);
      setSpoils(mine.spoils ?? []);
      setSpoilsTotal(mine.spoilsTotal ?? (mine.spoils ?? []).length);
      setOlderSpoils([]);
      setOlderSpoilsError('');
      setFriends(roster);
      setOpen(mine.party ? [] : listing.parties);
      setOpenTotal(mine.party ? 0 : (listing.total ?? listing.parties.length));
      // A pushed event means someone joined, left, formed a party or changed
      // one, so an older page loaded before it could offer a party that is now
      // full. It goes back to the newest page rather than a stale Join.
      setOlderOpen([]);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read your party.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // The server pushes every roster and friend change, so an open panel follows
    // the group live instead of waiting for someone to press Refresh.
    return onSocial(() => void load());
  }, [load, onSocial]);

  /** Read one more page of parties older than the last row on screen. */
  async function loadOlderParties() {
    const last = openRows[openRows.length - 1];
    if (!last || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError('');
    try {
      const page = await http<OpenPartyPage>(
        `/api/party/open?before=${encodeURIComponent(`${last.createdAt}:${last.id}`)}`,
      );
      setOpenTotal((count) => Math.max(count, page.total));
      setOlderOpen((rows) => {
        const seen = new Set([...open, ...rows].map((row) => row.id));
        return [...rows, ...page.parties.filter((row) => !seen.has(row.id))];
      });
    } catch (err) {
      setOlderError(err instanceof Error ? err.message : 'Could not read older parties.');
    } finally {
      setLoadingOlder(false);
    }
  }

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

  async function askFriend(e: React.FormEvent) {
    e.preventDefault();
    const name = friendName.trim();
    if (!name) return;
    if (await run('ask', '/api/friends/request', { name })) setFriendName('');
  }

  async function invitePlayer(e: React.FormEvent) {
    e.preventDefault();
    const name = inviteName.trim();
    if (!name) return;
    if (await run('invite', '/api/party/invite', { name })) setInviteName('');
  }

  const spoilsAll = [...spoils, ...olderSpoils];

  /** Read one more page of spoils older than the last row on screen. */
  async function loadOlderSpoils() {
    const last = spoilsAll[spoilsAll.length - 1];
    if (!last || loadingOlderSpoils) return;
    setLoadingOlderSpoils(true);
    setOlderSpoilsError('');
    try {
      const page = await http<SpoilPage>(
        `/api/party/spoils?before=${encodeURIComponent(last.cursor)}`,
      );
      setSpoilsTotal((count) => Math.max(count, page.total ?? page.spoilsTotal ?? count));
      setOlderSpoils((rows) => {
        const seen = new Set([...spoils, ...rows].map((row) => row.id));
        return [...rows, ...(page.spoils ?? page.entries ?? []).filter((row) => !seen.has(row.id))];
      });
    } catch (err) {
      setOlderSpoilsError(err instanceof Error ? err.message : 'Could not read older spoils.');
    } finally {
      setLoadingOlderSpoils(false);
    }
  }

  const self = party?.members.find((member) => member.charId === character.id);
  const isLeader = party?.leaderCharId === character.id;
  const readyCount = party?.members.filter((member) => member.ready).length ?? 0;

  const matches = useMemo(() => makeMatcher(query), [query]);

  // Newest page plus every older page loaded, in one fixed order. Two parties
  // can be formed in the same millisecond, so the id breaks the tie the same way
  // the server does and a row can never appear twice.
  const openRows = useMemo(() => {
    const extra = olderOpen.filter((row) => !open.some((first) => first.id === row.id));
    return [...open, ...extra].sort((a, b) =>
      b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    );
  }, [open, olderOpen]);
  // The server's count is the whole world's listing; the rows are only what is
  // loaded. The panel says which one it is showing.
  const openCount = Math.max(openTotal, openRows.length);
  const openHasMore = openRows.length < openCount;

  const ruleOptions = useMemo<SegmentedOption<RuleFilter>[]>(() => {
    const counts: Record<string, number> = {};
    for (const row of openRows) counts[row.lootRule] = (counts[row.lootRule] ?? 0) + 1;
    return RULE_LABELS.map(([id, label]) => ({
      id,
      label,
      count: id === 'all' ? openRows.length : (counts[id] ?? 0),
    }));
  }, [openRows]);

  const sizeOptions = useMemo<SegmentedOption<SizeFilter>[]>(
    () => [
      { id: 'all', label: SIZE_LABELS[0]![1], count: openRows.length },
      { id: 'small', label: SIZE_LABELS[1]![1], count: openRows.filter((row) => row.maxSize <= 4).length },
      { id: 'large', label: SIZE_LABELS[2]![1], count: openRows.filter((row) => row.maxSize > 4).length },
    ],
    [openRows],
  );

  const visibleOpen = useMemo(() => {
    const rows = openRows.filter((row) => {
      if (!matches(row.leaderName, LOOT_LABELS[row.lootRule] ?? row.lootRule)) return false;
      if (rule !== 'all' && row.lootRule !== rule) return false;
      if (size === 'small' && row.maxSize > 4) return false;
      if (size === 'large' && row.maxSize <= 4) return false;
      return true;
    });
    return rows.sort((a, b) => {
      if (sort === 'members') return b.members - a.members || b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1);
      if (sort === 'space') {
        return (
          b.maxSize - b.members - (a.maxSize - a.members) ||
          b.createdAt - a.createdAt ||
          (a.id < b.id ? 1 : -1)
        );
      }
      return b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    });
  }, [openRows, matches, rule, size, sort]);

  return (
    <div className="party-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">bands and bonds</p>
          <h1 className="display">Party</h1>
          <p className="lede">
            Invitations and loot votes come first. Membership, leadership, readiness and friendships are decided by the
            server. This window only asks; it never decides who is in a party or who counts as a friend.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">group</span>
          <strong>{party ? `${party.members.length}/${party.maxSize}` : 'solo'}</strong>
          <span className="fineprint">
            {invites.length} invitation(s) · {friends.incoming.length} friend request(s)
          </span>
        </div>
      </header>

      {error && <p className="error-banner">{error}</p>}

      <div className="social-columns">
        <Panel
          title="Invitations"
          kicker={`${invites.length} waiting on your answer`}
          actions={invites.length > 0 ? <Chip color="var(--gold)">answer these first</Chip> : undefined}
        >
          {invites.length === 0 ? (
            <Empty>Nobody has asked you to join a party. Invitations land here and lapse after ten minutes.</Empty>
          ) : (
            <div className="player-list">
              {invites.map((invite) => (
                <div key={invite.id} className="player-row">
                  <AvatarCard avatar={invite.inviterAvatar} size="sm" />
                  <div className="player-meta">
                    <strong>{invite.inviterName}&apos;s party</strong>
                    <small>
                      {invite.members} of {invite.maxSize} · {LOOT_LABELS[invite.lootRule] ?? invite.lootRule} · asked{' '}
                      {timeAgo(invite.createdAt)}
                    </small>
                  </div>
                  <div className="button-row">
                    <button
                      className="btn tiny primary"
                      disabled={pending === `invite:${invite.id}`}
                      onClick={() =>
                        void run(`invite:${invite.id}`, '/api/party/invites/respond', {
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
                        void run(`invite:${invite.id}`, '/api/party/invites/respond', {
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

        <Panel title="Loot to roll" kicker={`${loot.length} drop${loot.length === 1 ? '' : 's'} on the table`}>
          {loot.length === 0 ? (
            <Empty>
              No drop is waiting on a vote. A party kill that drops loot opens a roll here until every member answers.
            </Empty>
          ) : (
            <>
              <div className="player-list">
                {loot.map((roll) => (
                  <div key={roll.id} className="player-row">
                    <Sigil icon="orb" size={34} color="var(--gold)" />
                    <div className="player-meta">
                      <strong>{roll.item.name}</strong>
                      <small>
                        {roll.item.rarity} · {LOOT_LABELS[roll.rule] ?? roll.rule} · {roll.votes.length}/{roll.eligible}{' '}
                        voted · {timeAgo(roll.createdAt)}
                      </small>
                    </div>
                    <div className="button-row">
                      {(['need', 'greed', 'pass'] as const).map((choice) => (
                        <button
                          key={choice}
                          className={`btn tiny ${roll.myChoice === choice ? 'primary' : 'ghost'}`}
                          disabled={pending === `roll:${roll.id}`}
                          onClick={() =>
                            void run(`roll:${roll.id}`, '/api/party/loot/roll', { rollId: roll.id, choice })
                          }
                        >
                          {choice[0]!.toUpperCase() + choice.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <p className="fineprint">
                Need beats greed, and a greed beats silence. When more than one contender stands in the winning tier,
                each rolls 1 to 100 on the server, ties re-roll until the values are distinct, and the highest value
                wins. An untaken drop is settled with the votes cast after five minutes. The item reaches the winner&apos;s
                inventory, not yours.
              </p>
            </>
          )}
        </Panel>
      </div>

      <Panel
        title="Recent spoils"
        kicker={
          spoilsAll.length === 0
            ? 'nothing settled yet'
            : `${spoilsAll.length} of ${spoilsTotal || spoilsAll.length} settled drop${spoilsAll.length === 1 ? '' : 's'} you could roll on`
        }
      >
        {spoilsAll.length === 0 ? (
          <Empty>
            No settled drop yet. When your party finishes a vote, the record appears here with who chose what and how
            the spoils were decided.
          </Empty>
        ) : (
          <>
            <div className="player-list">
              {spoilsAll.map((entry) => (
                <div key={entry.id} className="player-row">
                  <Sigil icon="orb" size={34} color={entry.unclaimed ? 'var(--muted)' : 'var(--gold)'} />
                  <div className="player-meta">
                    <strong>{entry.item.name}</strong>
                    <small>
                      {entry.item.rarity} · {LOOT_LABELS[entry.rule] ?? entry.rule} ·{' '}
                      {entry.unclaimed ? 'no one claimed it' : `${entry.winner ?? 'someone'} won`} · settled{' '}
                      {timeAgo(entry.resolvedAt)} · {entry.eligible} could roll
                    </small>
                    <small>
                      need: {nameList(entry.need)} · greed: {nameList(entry.greed)} · pass: {nameList(entry.pass)} · no
                      answer: {nameList(entry.noAnswer)}
                    </small>
                    {entry.rolls.length > 0 && (
                      <small>
                        rolled: {entry.rolls.map((roll) => `${roll.name} ${roll.value}`).join(', ')}
                      </small>
                    )}
                    <small>{OUTCOME_TEXT[entry.outcome] ?? entry.outcome}</small>
                  </div>
                </div>
              ))}
            </div>
            {spoilsAll.length < spoilsTotal && (
              <button
                className="btn tiny ghost"
                disabled={loadingOlderSpoils}
                onClick={() => void loadOlderSpoils()}
              >
                {loadingOlderSpoils
                  ? 'Reading older spoils…'
                  : `Show older spoils (${spoilsTotal - spoilsAll.length} more)`}
              </button>
            )}
            {olderSpoilsError && <p className="fineprint">{olderSpoilsError}</p>}
            <p className="fineprint">
              This record keeps the 20 newest settled drops you could roll on, for 30 days. A character who was not
              eligible never sees a drop, and a pass or a missing answer is kept as it was.
              {spoilsAll.length < spoilsTotal
                ? ` You are looking at the newest ${spoilsAll.length} of ${spoilsTotal} settled drops.`
                : ''}
              {party?.nextSpoilsName ? ` ${party.nextSpoilsName} takes the next round-robin drop.` : ''}
            </p>
          </>
        )}
      </Panel>

      <div className="social-columns">
        <Panel
          title="Your party"
          kicker={
            party
              ? `${party.members.length} of ${party.maxSize} · ${LOOT_LABELS[party.lootRule] ?? party.lootRule}`
              : 'not grouped'
          }
          actions={
            <button className="btn tiny ghost" disabled={loading} onClick={() => void load()}>
              Refresh
            </button>
          }
        >
          {loading && !party && <Empty>Reading the roster…</Empty>}

          {!loading && !party && (
            <>
              <Empty>You are travelling alone. Form a band, or take a seat at one that has room below.</Empty>
              <div className="party-create">
                <label className="field">
                  <span>Party size</span>
                  <select value={maxSize} onChange={(e) => setMaxSize(Number(e.target.value))}>
                    {Array.from({ length: 11 }, (_, i) => i + 2).map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="btn primary"
                  disabled={pending === 'create'}
                  onClick={() => void run('create', '/api/party/create', { maxSize })}
                >
                  Form party
                </button>
              </div>
              <p className="fineprint">
                A party is anchored to {state.world.name}. Characters in another world cannot join it.
              </p>
            </>
          )}

          {party && (
            <>
              <div className="chips">
                <Chip color={STATUS_TONE[party.status]}>{party.status}</Chip>
                <Chip color="var(--gold)">
                  {readyCount}/{party.members.length} ready
                </Chip>
                <Chip color="var(--muted)">formed {timeAgo(party.createdAt)}</Chip>
              </div>

              <div className="player-list">
                {party.members.map((member) => {
                  const isSelf = member.charId === character.id;
                  return (
                    <div key={member.charId} className={`player-row ${isSelf ? 'self' : ''}`}>
                      <AvatarCard avatar={member.avatar} size="sm" />
                      <div className="player-meta">
                        <small>
                          {isSelf ? 'you · ' : ''}
                          {member.species}
                          {member.companion ? ` · ${member.companion.name} walks with ${isSelf ? 'you' : 'them'}` : ''}
                        </small>
                        {member.companion && <CompanionChip companion={member.companion} />}
                      </div>
                      <div className="chips">
                        {member.leader && <Chip color="var(--gold)">leader</Chip>}
                        <Chip color={member.ready ? 'var(--good)' : 'var(--muted)'}>
                          {member.ready ? 'ready' : 'waiting'}
                        </Chip>
                      </div>
                      {isLeader && !isSelf && (
                        <div className="button-row">
                          <button
                            className="btn tiny ghost"
                            disabled={pending === `promote:${member.charId}`}
                            onClick={() =>
                              void run(`promote:${member.charId}`, '/api/party/promote', {
                                charId: member.charId,
                              })
                            }
                          >
                            Promote
                          </button>
                          <button
                            className="btn tiny danger"
                            disabled={pending === `kick:${member.charId}`}
                            onClick={() => setConfirm({ kind: 'kick', charId: member.charId, name: member.name })}
                          >
                            Kick
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="button-row mt">
                <button
                  className={`btn small ${self?.ready ? 'ghost' : 'primary'}`}
                  disabled={pending === 'ready'}
                  onClick={() => void run('ready', '/api/party/ready', { ready: !self?.ready })}
                >
                  {self?.ready ? 'Stand down' : 'Ready'}
                </button>
                <button
                  className="btn small danger"
                  disabled={pending === 'leave'}
                  onClick={() => setConfirm({ kind: 'leave', leader: Boolean(isLeader) })}
                >
                  {isLeader ? 'Disband party' : 'Leave party'}
                </button>
              </div>
              {isLeader && (
                <p className="fineprint">
                  As leader, leaving disbands the party. Promote someone first if you want it to continue.
                </p>
              )}
              <form className="lookup friend-add" onSubmit={invitePlayer}>
                <input
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="invite someone in this world"
                  maxLength={20}
                />
                <button className="btn small" type="submit" disabled={pending === 'invite' || !inviteName.trim()}>
                  Invite
                </button>
              </form>
              <p className="fineprint">
                An invitation is answered from the invitee&apos;s own Party window and lapses after ten minutes. The
                answer is the same whether or not that character exists, so it reveals nothing about who is online.
              </p>
            </>
          )}
        </Panel>

        <Panel title="Friends" kicker={`${friends.friends.length} bonded · ${friends.incoming.length} waiting`}>
          <p className="kicker">waiting on you</p>
          {friends.incoming.length === 0 && <Empty>Nobody is waiting on an answer.</Empty>}
          <div className="player-list">
            {friends.incoming.map((request) => (
              <div key={request.requestId} className="player-row">
                <AvatarCard avatar={request.avatar} size="sm" />
                <div className="player-meta">
                  <small>asked {timeAgo(request.createdAt)}</small>
                </div>
                <div className="button-row">
                  <button
                    className="btn tiny primary"
                    disabled={pending === `request:${request.requestId}`}
                    onClick={() =>
                      void run(`request:${request.requestId}`, '/api/friends/respond', {
                        requestId: request.requestId,
                        accept: true,
                      })
                    }
                  >
                    Accept
                  </button>
                  <button
                    className="btn tiny ghost"
                    disabled={pending === `request:${request.requestId}`}
                    onClick={() =>
                      void run(`request:${request.requestId}`, '/api/friends/respond', {
                        requestId: request.requestId,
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

          <p className="kicker mt">friends</p>
          {friends.friends.length === 0 && <Empty>No friends yet. Ask someone below.</Empty>}
          <div className="player-list">
            {friends.friends.map((friend) => (
              <div key={friend.charId} className="player-row">
                <AvatarCard avatar={friend.avatar} size="sm" />
                <div className="player-meta">
                  <small>friends since {timeAgo(friend.friendsSince)}</small>
                </div>
                <button
                  className="btn tiny ghost"
                  disabled={pending === `unfriend:${friend.charId}`}
                  onClick={() =>
                    void run(`unfriend:${friend.charId}`, '/api/friends/remove', { charId: friend.charId })
                  }
                >
                  Remove
                </button>
              </div>
            ))}
          </div>

          <form className="lookup friend-add" onSubmit={askFriend}>
            <input
              value={friendName}
              onChange={(e) => setFriendName(e.target.value)}
              placeholder="character name"
              maxLength={20}
            />
            <button className="btn small" type="submit" disabled={pending === 'ask' || !friendName.trim()}>
              Ask
            </button>
          </form>
          <p className="fineprint">
            The answer is the same whether or not that character exists, so this cannot be used to look people up. Sent
            requests stay private until they are answered, and unanswered requests lapse after seven days. A manual
            decline is never shown to the sender; only a lapse appears in their Lapsed requests list.
          </p>
        </Panel>
      </div>

      {!party && (
        <Panel
          title="Open parties"
          kicker={`${state.world.name} · ${
            openHasMore ? `${openRows.length} of ${openCount} shown` : `${openCount} with room`
          }`}
        >
          <Toolbar right={<SortSelect value={sort} onChange={setSort} options={SORTS} label="Sort" />}>
            <SearchInput value={query} onChange={setQuery} placeholder="search a leader" label="Search open parties" />
            <FilterChips value={rule} onChange={setRule} options={ruleOptions} label="Loot rule" />
            <FilterChips value={size} onChange={setSize} options={sizeOptions} label="Party size" />
          </Toolbar>

          {openCount === 0 && (
            <Empty>
              No party in {state.world.name} is open with a free slot. Form one and it will appear here.
            </Empty>
          )}

          {openCount > 0 && visibleOpen.length === 0 && (
            <Empty
              action={
                <button
                  className="btn small ghost"
                  onClick={() => {
                    setQuery('');
                    setRule('all');
                    setSize('all');
                  }}
                >
                  Clear filters
                </button>
              }
            >
              No open party matches these filters.
            </Empty>
          )}

          <div className="player-list">
            {visibleOpen.map((row) => (
              <div key={row.id} className="player-row">
                <AvatarCard avatar={row.leaderAvatar} size="sm" />
                <div className="player-meta">
                  <strong>{row.leaderName}&apos;s party</strong>
                  <small>
                    {row.members}/{row.maxSize} members · {LOOT_LABELS[row.lootRule] ?? row.lootRule} · formed{' '}
                    {timeAgo(row.createdAt)}
                  </small>
                </div>
                <Chip color="var(--accent)">{row.maxSize - row.members} slot(s) free</Chip>
                <button
                  className="btn tiny primary"
                  disabled={pending === `join:${row.id}`}
                  onClick={() => void run(`join:${row.id}`, '/api/party/join', { partyId: row.id })}
                >
                  Join
                </button>
              </div>
            ))}
          </div>
          {openHasMore && (
            <div className="mail-more">
              <button className="btn small ghost" disabled={loadingOlder} onClick={() => void loadOlderParties()}>
                {loadingOlder
                  ? 'Loading older parties…'
                  : `Show older parties (${openCount - openRows.length} more)`}
              </button>
              <p className="fineprint">
                You are looking at the newest {openRows.length} of {openCount} open parties in {state.world.name}. The
                order is fixed: newest first, and two parties formed in the same moment keep a steady place. Older
                parties still take joiners, so check the rest before you form your own.
              </p>
              {olderError && <p className="fineprint mail-error">{olderError}</p>}
            </div>
          )}
          <p className="fineprint">
            Only parties that are open, in your world, and have a free slot are listed. Full or closed parties never
            appear, so a Join button is never offered for a party that would refuse you.
          </p>
        </Panel>
      )}

      <ConfirmDialog
        open={confirm?.kind === 'kick'}
        title={confirm?.kind === 'kick' ? `Kick ${confirm.name}?` : 'Kick member'}
        confirmLabel="Kick"
        busy={pending.startsWith('kick')}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm?.kind !== 'kick') return;
          const { charId } = confirm;
          setConfirm(null);
          void run(`kick:${charId}`, '/api/party/kick', { charId });
        }}
      >
        They leave the party at once and lose their place in any loot vote already open.
      </ConfirmDialog>

      <ConfirmDialog
        open={confirm?.kind === 'leave'}
        title={confirm?.kind === 'leave' && confirm.leader ? 'Disband this party?' : 'Leave this party?'}
        confirmLabel={confirm?.kind === 'leave' && confirm.leader ? 'Disband' : 'Leave'}
        busy={pending === 'leave'}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run('leave', '/api/party/leave', {});
        }}
      >
        {confirm?.kind === 'leave' && confirm.leader
          ? 'Every member is removed and the party is gone. This cannot be undone.'
          : 'You leave the roster and lose your place in any loot vote already open.'}
      </ConfirmDialog>
    </div>
  );
}
