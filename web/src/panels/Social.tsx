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
  Sigil,
  Toolbar,
  makeMatcher,
  timeAgo,
  useCollapse,
  useUiPref,
} from '../ui.tsx';
import { http } from '../api.ts';
import type { FriendsView, Profile } from '../types.ts';
import './social-kit.css';

export default function SocialPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const self = state.character.name;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [target, setTarget] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [friends, setFriends] = useState<FriendsView>({ friends: [], incoming: [] });
  const [remove, setRemove] = useState<{ charId: string; name: string } | null>(null);
  const [pending, setPending] = useState('');
  const { isOpen, toggle } = useCollapse('social', { requests: true, friends: true, nearby: true });
  const [query, setQuery] = useUiPref('social.search', '');
  const [ledgerAll, setLedgerAll] = useUiPref('social.ledgerAll', false);

  const loadFriends = useCallback(async () => {
    try {
      setFriends(await http<FriendsView>('/api/friends'));
    } catch {
      /* the panel still works without the friend list */
    }
  }, []);

  const { onSocial } = game;
  useEffect(() => {
    void loadFriends();
    return onSocial(() => void loadFriends());
  }, [loadFriends, onSocial]);

  const matches = useMemo(() => makeMatcher(query), [query]);

  const here = state.nearby.filter((player) => player.name !== self && matches(player.name, player.locationName));
  const friendsShown = friends.friends.filter((friend) => matches(friend.name));
  const requestsShown = friends.incoming.filter((request) => matches(request.name));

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
    game.sendPm(target, message);
    setMessage('');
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

  const waiting = friends.incoming.length;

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
          <strong className={`socket-text ${game.socketStatus}`}>{game.socketStatus}</strong>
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

      <div className="social-columns">
        <div>
          <Group
            label="Waiting on you"
            count={requestsShown.length}
            open={isOpen('requests')}
            onToggle={() => toggle('requests')}
          >
            {requestsShown.length === 0 ? (
              <Empty>No friend request is waiting on your answer.</Empty>
            ) : (
              <div className="player-list">
                {requestsShown.map((request) => (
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
                    <Sigil icon="aura" size={34} color="var(--gold)" />
                    <div className="player-meta">
                      <strong>{friend.name}</strong>
                      <small>
                        level {friend.level} · {friend.species} · friends since {timeAgo(friend.friendsSince)}
                      </small>
                    </div>
                    <div className="ps-row-actions">
                      <button className="btn tiny ghost" onClick={() => setTarget(friend.name)}>
                        Whisper
                      </button>
                      <button className="btn tiny ghost" disabled={loading} onClick={() => openProfile(friend.name)}>
                        Profile
                      </button>
                      <button
                        className="btn tiny danger"
                        onClick={() => setRemove({ charId: friend.charId, name: friend.name })}
                      >
                        Remove
                      </button>
                    </div>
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
                  <div key={player.name} className="player-row">
                    <Sigil icon="aura" size={36} color="var(--accent)" />
                    <div className="player-meta">
                      <strong>{player.name}</strong>
                      <small>
                        level {player.level} · power {player.power} · {player.locationName}
                      </small>
                    </div>
                    <div className="ps-row-actions">
                      <button className="btn tiny ghost" disabled={loading} onClick={() => openProfile(player.name)}>
                        Profile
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
              <Sigil icon="aura" size={54} color="var(--gold)" />
              <div>
                <h3>{profile.name}</h3>
                <p className="fineprint">
                  {profile.speciesName} · level {profile.level} · power {profile.power}
                </p>
                <p className="fineprint">
                  {profile.factionName ?? 'unaffiliated'} · boss damage {profile.bossDamage.toLocaleString()}
                </p>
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
            </div>
          </div>
        )}
      </Modal>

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
    </div>
  );
}
