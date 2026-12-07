import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, Panel, Sigil } from '../ui.tsx';
import { http, timeAgo } from '../api.ts';
import type { GuildInviteView, GuildView } from '../types.ts';

const RANK_ORDER: Record<string, number> = { leader: 4, officer: 3, member: 2, recruit: 1 };

const RANK_TONE: Record<string, string> = {
  leader: 'var(--gold)',
  officer: 'var(--accent)',
  member: '#8fb4ff',
  recruit: '#8b93a7',
};

/** An invitation expiry is in the future, so it needs its own wording. */
function lapsesIn(at: number): string {
  const ms = at - Date.now();
  if (ms <= 0) return 'lapsed';
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return `lapses in ${minutes}m`;
}

const LOG_LABELS: Record<string, string> = {
  deposit: 'deposited',
  withdraw: 'withdrew',
  gold_deposit: 'banked',
  gold_spend: 'spent',
};

export default function GuildPanel({ game }: PanelProps) {
  const state = game.state!;
  const character = state.character;
  const { onSocial } = game;
  const [guild, setGuild] = useState<GuildView | null>(null);
  const [invites, setInvites] = useState<GuildInviteView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [motto, setMotto] = useState('');
  const [gold, setGold] = useState(100);

  const load = useCallback(async () => {
    try {
      const data = await http<{ guild: GuildView | null; invites: GuildInviteView[] }>('/api/guild');
      setGuild(data.guild);
      setInvites(data.invites ?? []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read your guild.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // The server pushes every roster, bank and mission change, so an open window
    // follows the guild instead of waiting for Refresh.
    return onSocial(() => void load());
  }, [load, onSocial]);

  useEffect(() => {
    setMotto(guild?.motto ?? '');
  }, [guild?.motto]);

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

  return (
    <div className="party-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">banners and vaults</p>
          <h1 className="display">{guild ? `${guild.name} [${guild.tag}]` : 'Guild'}</h1>
          <p className="lede">
            Ranks, permissions, the vault and every upgrade are decided by the server. This window shows what your rank
            may do and asks for the rest.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">guild</span>
          <strong>{guild ? `level ${guild.level}` : 'unguilded'}</strong>
          <span className="fineprint">
            {guild ? `${guild.memberCount}/${guild.memberLimit} members` : `${invites.length} invitation(s) waiting`}
          </span>
        </div>
      </header>

      {error && <p className="error-banner">{error}</p>}

      {!guild && (
        <div className="social-columns">
          <Panel title="Found a guild" kicker="500 gold">
            {invites.length > 0 && (
              <div className="mt">
                <p className="kicker">invitations</p>
                <div className="player-list">
                  {invites.map((invite) => (
                    <div key={invite.id} className="player-row">
                      <Sigil icon="ward" size={34} color="var(--gold)" />
                      <div className="player-meta">
                        <strong>
                          {invite.guildName} [{invite.guildTag}]
                        </strong>
                        <small>
                          {invite.inviterName} · {invite.members}/{invite.memberLimit} members · asked{' '}
                          {timeAgo(invite.createdAt)}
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
              </div>
            )}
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
                <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="IRON" maxLength={5} required />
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
              <li>Members withdraw from the vault. Officers invite, kick and edit the motto.</li>
              <li>Only the leader hands over leadership, buys upgrades or disbands.</li>
              <li>Shared missions pay the guild experience and gold; levels raise the vault and roster.</li>
            </ul>
          </Panel>
        </div>
      )}

      {guild && (
        <div className="social-columns">
          <div>
            <Panel
              title="Roster"
              kicker={`${guild.memberCount}/${guild.memberLimit} · your rank: ${guild.rank}`}
              actions={
                <button className="btn tiny ghost" disabled={loading} onClick={() => void load()}>
                  Refresh
                </button>
              }
            >
              <div className="chips">
                <Chip color="var(--gold)">treasury {guild.treasury}g</Chip>
                <Chip color="var(--accent)">
                  vault {guild.bankSlotsUsed}/{guild.bankSlotLimit}
                </Chip>
                {guild.rank === 'recruit' && <Chip color="#8b93a7">deposit only</Chip>}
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
                <p className="fineprint">Level {guild.level} — the highest a guild reaches.</p>
              )}
              <div className="player-list">
                {guild.members.map((member) => {
                  const isSelf = member.charId === character.id;
                  const targetOrder = RANK_ORDER[member.rank] ?? 0;
                  const canRank = can('promote') && !member.leader && !isSelf && actorOrder > targetOrder;
                  const canKick = can('kick') && !member.leader && !isSelf && actorOrder > targetOrder;
                  return (
                    <div key={member.charId} className={`player-row ${isSelf ? 'self' : ''}`}>
                      <Sigil icon="ward" size={34} color={RANK_TONE[member.rank] ?? 'var(--accent)'} />
                      <div className="player-meta">
                        <strong>
                          {member.name}
                          {isSelf ? ' (you)' : ''}
                        </strong>
                        <small>
                          level {member.level} · {member.species} · banked {member.contributedGold}g ·{' '}
                          {member.contributedXp} guild xp
                        </small>
                      </div>
                      <div className="chips">
                        <Chip color={RANK_TONE[member.rank] ?? '#8b93a7'}>{member.rankName}</Chip>
                      </div>
                      {(canRank || canKick || (guild.rank === 'leader' && !member.leader)) && (
                        <div className="button-row">
                          {canRank && (
                            <select
                              className="select tiny"
                              value={member.rank}
                              disabled={pending === `rank:${member.charId}`}
                              onChange={(e) =>
                                void run(`rank:${member.charId}`, '/api/guild/rank', {
                                  charId: member.charId,
                                  rank: e.target.value,
                                })
                              }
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
                          {guild.rank === 'leader' && !member.leader && (
                            <button
                              className="btn tiny ghost"
                              disabled={pending === `transfer:${member.charId}`}
                              onClick={() =>
                                void run(`transfer:${member.charId}`, '/api/guild/transfer', {
                                  charId: member.charId,
                                })
                              }
                            >
                              Make leader
                            </button>
                          )}
                          {canKick && (
                            <button
                              className="btn tiny ghost"
                              disabled={pending === `kick:${member.charId}`}
                              onClick={() =>
                                void run(`kick:${member.charId}`, '/api/guild/kick', { charId: member.charId })
                              }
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
                {guild.invites.length > 0 && (
                  <div className="player-list mt">
                    {guild.invites.map((invite) => (
                      <div key={invite.id} className="player-row">
                        <div className="player-meta">
                          <strong>{invite.inviteeName}</strong>
                          <small>
                            invited {timeAgo(invite.createdAt)} · {lapsesIn(invite.expiresAt)}
                          </small>
                        </div>
                        <Chip color="#8b93a7">pending</Chip>
                      </div>
                    ))}
                  </div>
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
                  <button className="btn" disabled={pending === 'motto'}>
                    Save
                  </button>
                </form>
              </Panel>
            )}

            <Panel title={guild.rank === 'leader' ? 'Disband' : 'Leave'} kicker="this cannot be undone">
              {guild.rank === 'leader' ? (
                <>
                  <p className="fineprint">
                    Disbanding removes the roster, the vault and every mission. Hand leadership over first if the guild
                    should continue.
                  </p>
                  <button
                    className="btn danger"
                    disabled={pending === 'disband'}
                    onClick={() => void run('disband', '/api/guild/disband')}
                  >
                    Disband {guild.name}
                  </button>
                </>
              ) : (
                <>
                  <p className="fineprint">You keep nothing that is in the vault. Your contributions stay recorded.</p>
                  <button
                    className="btn ghost"
                    disabled={pending === 'leave'}
                    onClick={() => void run('leave', '/api/guild/leave')}
                  >
                    Leave guild
                  </button>
                </>
              )}
            </Panel>
          </div>

          <div>
            <Panel
              title="Vault"
              kicker={`${guild.bankSlotsUsed} of ${guild.bankSlotLimit} slots · ${guild.treasury} gold`}
            >
              {can('bank_deposit') && (
                <form
                  className="party-create"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await run('gold', '/api/guild/bank/gold', { amount: Math.max(1, Math.round(gold)) });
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
                  <button className="btn" disabled={pending === 'gold' || character.gold < 1}>
                    Bank gold
                  </button>
                </form>
              )}
              <p className="kicker mt">items to deposit</p>
              {depositables.length === 0 ? (
                <Empty>Nothing in your bag is free to deposit.</Empty>
              ) : (
                <div className="player-list">
                  {depositables.slice(0, 12).map((item) => (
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
              ) : (
                <div className="player-list">
                  {guild.bank.map((item) => (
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
              <p className="kicker mt">vault history</p>
              {guild.log.length === 0 ? (
                <Empty>No movements yet.</Empty>
              ) : (
                <ul className="plain-list">
                  {guild.log.map((entry) => (
                    <li key={entry.id}>
                      <span className="mono">{timeAgo(entry.at)}</span> — {entry.charName}{' '}
                      {LOG_LABELS[entry.action] ?? entry.action} {entry.detail}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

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
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
