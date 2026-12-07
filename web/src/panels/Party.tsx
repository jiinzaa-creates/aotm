import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, Panel, Sigil } from '../ui.tsx';
import { http, timeAgo } from '../api.ts';
import type { FriendsView, LootRollView, OpenPartyView, PartyInviteView, PartyView } from '../types.ts';

const LOOT_LABELS: Record<string, string> = {
  need_greed: 'need / greed',
  round_robin: 'round robin',
  leader: 'leader takes',
};

const STATUS_TONE: Record<string, string> = {
  open: 'var(--good)',
  closed: '#8b93a7',
  disbanded: '#8b93a7',
};

export default function PartyPanel({ game }: PanelProps) {
  const state = game.state!;
  const character = state.character;
  const { onSocial } = game;
  const [party, setParty] = useState<PartyView | null>(null);
  const [open, setOpen] = useState<OpenPartyView[]>([]);
  const [friends, setFriends] = useState<FriendsView>({ friends: [], incoming: [] });
  const [invites, setInvites] = useState<PartyInviteView[]>([]);
  const [loot, setLoot] = useState<LootRollView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [maxSize, setMaxSize] = useState(4);
  const [friendName, setFriendName] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [pending, setPending] = useState('');

  const load = useCallback(async () => {
    try {
      // One parallel round trip: this reload is now driven by pushed events, so
      // every serial request here would be latency the player sees.
      const [mine, roster, listing] = await Promise.all([
        http<{ party: PartyView | null; invites: PartyInviteView[]; loot: LootRollView[] }>('/api/party'),
        http<FriendsView>('/api/friends'),
        http<{ parties: OpenPartyView[] }>('/api/party/open'),
      ]);
      setParty(mine.party);
      setInvites(mine.invites ?? []);
      setLoot(mine.loot ?? []);
      setFriends(roster);
      setOpen(mine.party ? [] : listing.parties);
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

  const self = party?.members.find((member) => member.charId === character.id);
  const isLeader = party?.leaderCharId === character.id;
  const readyCount = party?.members.filter((member) => member.ready).length ?? 0;

  return (
    <div className="party-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">bands and bonds</p>
          <h1 className="display">Party &amp; friends</h1>
          <p className="lede">
            Membership, leadership, readiness and friendships are decided by the server. This window only asks; it never
            decides who is in a party or who counts as a friend.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">group</span>
          <strong>{party ? `${party.members.length}/${party.maxSize}` : 'solo'}</strong>
          <span className="fineprint">{friends.incoming.length} request(s) waiting</span>
        </div>
      </header>

      {error && <p className="error-banner">{error}</p>}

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
          {invites.length > 0 && (
            <div className="mt">
              <p className="kicker">invitations</p>
              <div className="player-list">
                {invites.map((invite) => (
                  <div key={invite.id} className="player-row">
                    <Sigil icon="thread" size={34} color="var(--gold)" />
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
            </div>
          )}

          {loading && !party && <Empty>Reading the roster…</Empty>}

          {!loading && !party && (
            <>
              <Empty>You are travelling alone. Form a band, or take a seat at one that has room.</Empty>
              <div className="party-create">
                <label className="field">
                  <span>Party size</span>
                  <select value={maxSize} onChange={(e) => setMaxSize(Number(e.target.value))}>
                    {Array.from({ length: 11 }, (_, i) => i + 2).map((size) => (
                      <option key={size} value={size}>
                        {size}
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
              </div>

              <div className="player-list">
                {party.members.map((member) => {
                  const isSelf = member.charId === character.id;
                  return (
                    <div key={member.charId} className={`player-row ${isSelf ? 'self' : ''}`}>
                      <Sigil icon="aura" size={34} color={member.leader ? 'var(--gold)' : 'var(--accent)'} />
                      <div className="player-meta">
                        <strong>
                          {member.name}
                          {isSelf ? ' (you)' : ''}
                        </strong>
                        <small>
                          level {member.level} · {member.species}
                        </small>
                      </div>
                      <div className="chips">
                        {member.leader && <Chip color="var(--gold)">leader</Chip>}
                        <Chip color={member.ready ? 'var(--good)' : '#6b7280'}>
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
                            onClick={() =>
                              void run(`kick:${member.charId}`, '/api/party/kick', {
                                charId: member.charId,
                              })
                            }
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
                  onClick={() => void run('leave', '/api/party/leave', {})}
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
                <Sigil icon="mask" size={34} color="var(--accent)" />
                <div className="player-meta">
                  <strong>{request.name}</strong>
                  <small>
                    level {request.level} · asked {timeAgo(request.createdAt)}
                  </small>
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
                <Sigil icon="aura" size={34} color="var(--gold)" />
                <div className="player-meta">
                  <strong>{friend.name}</strong>
                  <small>
                    level {friend.level} · friends since {timeAgo(friend.friendsSince)}
                  </small>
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
            requests stay private until they are answered.
          </p>
        </Panel>

        {loot.length > 0 && (
          <Panel title="Loot to roll" kicker={`${loot.length} drop${loot.length > 1 ? 's' : ''}`} className="span-2">
            <div className="player-list">
              {loot.map((roll) => (
                <div key={roll.id} className="player-row">
                  <Sigil icon="orb" size={34} color="var(--gold)" />
                  <div className="player-meta">
                    <strong>{roll.item.name}</strong>
                    <small>
                      {roll.item.rarity} · {LOOT_LABELS[roll.rule] ?? roll.rule} · {roll.votes.length}/{roll.eligible}{' '}
                      voted
                    </small>
                  </div>
                  <div className="button-row">
                    {(['need', 'greed', 'pass'] as const).map((choice) => (
                      <button
                        key={choice}
                        className={`btn tiny ${roll.myChoice === choice ? 'primary' : 'ghost'}`}
                        disabled={pending === `roll:${roll.id}`}
                        onClick={() => void run(`roll:${roll.id}`, '/api/party/loot/roll', { rollId: roll.id, choice })}
                      >
                        {choice[0]!.toUpperCase() + choice.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <p className="fineprint">
              The server rolls the winner once everyone has voted; an untaken drop is settled with the votes cast after
              five minutes. The item reaches the winner&apos;s inventory, not yours.
            </p>
          </Panel>
        )}

        {!party && (
          <Panel title="Open parties" kicker={`${state.world.name} · room to join`} className="span-2">
            {open.length === 0 && (
              <Empty>No open party in this world has a free slot. Form one and it will appear here.</Empty>
            )}
            <div className="player-list">
              {open.map((row) => (
                <div key={row.id} className="player-row">
                  <Sigil icon="thread" size={34} color="var(--accent)" />
                  <div className="player-meta">
                    <strong>{row.leaderName}&apos;s party</strong>
                    <small>
                      {row.members}/{row.maxSize} members · {LOOT_LABELS[row.lootRule] ?? row.lootRule} · formed{' '}
                      {timeAgo(row.createdAt)}
                    </small>
                  </div>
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
            <p className="fineprint">
              Only parties with a free slot in your world are listed; full or closed parties are not shown at all.
            </p>
          </Panel>
        )}
      </div>
    </div>
  );
}
