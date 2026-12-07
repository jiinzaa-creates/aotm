import { useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, Modal, Panel, Sigil } from '../ui.tsx';
import { http } from '../api.ts';
import type { Profile } from '../types.ts';

export default function SocialPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [target, setTarget] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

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
    if (!target.trim() || !message.trim()) return;
    game.sendPm(target, message);
    setMessage('');
    game.toast(`Whisper sent to ${target}.`, 'good');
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
          <strong className={`socket-text ${game.socketStatus}`}>{game.socketStatus}</strong>
        </div>
      </header>

      <div className="social-columns">
        <Panel title="In this world" kicker={state.world.name}>
          {state.nearby.length === 0 && (
            <Empty>Nobody else is in this world. Try the Crossroads — the plaza is usually busy.</Empty>
          )}
          <div className="player-list">
            {state.nearby.map((player) => (
              <div key={player.name} className={`player-row ${player.name === state.character.name ? 'self' : ''}`}>
                <Sigil
                  icon="aura"
                  size={36}
                  color={player.name === state.character.name ? 'var(--gold)' : 'var(--accent)'}
                />
                <div className="player-meta">
                  <strong>
                    {player.name}
                    {player.name === state.character.name ? ' (you)' : ''}
                  </strong>
                  <small>
                    level {player.level} · power {player.power} · {player.locationName}
                  </small>
                </div>
                <div className="button-row">
                  <button className="btn tiny ghost" disabled={loading} onClick={() => openProfile(player.name)}>
                    Profile
                  </button>
                  {player.name !== state.character.name && (
                    <button className="btn tiny" onClick={() => setTarget(player.name)}>
                      Whisper
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Whisper" kicker="private, server-relayed">
          <form className="whisper-form" onSubmit={whisper}>
            <label className="field">
              <span>To</span>
              <input
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="character name"
                maxLength={20}
              />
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
            <button className="btn primary small" type="submit">
              Send whisper
            </button>
            <p className="fineprint">
              Whispers only reach characters who are online. Offline mail is not implemented yet.
            </p>
          </form>
        </Panel>

        <Panel title="Live ledger" kicker="what has happened recently" className="span-2">
          <div className="chat-replay">
            {game.chat.filter((line) => line.channel === 'system').length === 0 && (
              <Empty>No world events yet in this session.</Empty>
            )}
            {game.chat
              .filter((line) => line.channel === 'system')
              .slice(-10)
              .map((line) => (
                <p key={line.id} className="chat-line system">
                  <span className="chat-channel">[world]</span>
                  <span className="chat-text">{line.text}</span>
                </p>
              ))}
          </div>
        </Panel>

        <Panel title="Bands and bonds" kicker="party and friends">
          <p className="fineprint">
            Parties and friendships are live. Form a band, join one with room in this world, and answer the requests
            waiting on you.
          </p>
          <div className="chips">
            <Chip color="var(--accent)">parties</Chip>
            <Chip color="var(--gold)">friends</Chip>
            <Chip color="#6b7280">guilds</Chip>
            <Chip color="#6b7280">arenas</Chip>
          </div>
          <p className="fineprint mt">
            Guilds, arenas and raids are still absent rather than present as broken buttons. The reputation, market and
            combat systems they will use are already live.
          </p>
          <div className="button-row mt">
            <button className="btn small primary" onClick={() => navigate('party')}>
              Open party &amp; friends
            </button>
            <button className="btn small ghost" onClick={() => navigate('rankings')}>
              See the current ladders
            </button>
          </div>
        </Panel>
      </div>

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
    </div>
  );
}
