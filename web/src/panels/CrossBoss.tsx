import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, Group, Modal, Panel, useCollapse } from '../ui.tsx';
import { http } from '../api.ts';
import type { BossBoardEntry, BossBoardPage } from '../types.ts';
import { localText, relativeText } from '../time.ts';
import { useResetRefresh, useServerNow } from '../useClock.ts';
import './gameplay.css';

interface WorldShare {
  worldId: string;
  worldName: string;
  damage: number;
  share: number;
  contributors: number;
}

interface Rendezvous {
  worldId: string;
  worldName: string;
  locationId: string;
  locationName: string;
  here: boolean;
}

interface CrossBoss {
  id: string;
  name: string;
  tagline: string;
  bossId: string;
  bossName: string;
  bossLevel: number;
  colors: [string, string];
  callToArms: string;
  hp: number;
  maxHp: number;
  status: string;
  respawnAt: number;
  totalDamage: number;
  contributors: number;
  mine: number;
  worlds: WorldShare[];
  top: BossBoardEntry[];
  topTotal: number;
  topPageSize: number;
  standing: BossBoardEntry | null;
  rendezvous: Rendezvous[];
}

const alive = (boss: CrossBoss) => boss.status === 'alive' && boss.hp > 0;
const doorHere = (boss: CrossBoss) => boss.rendezvous.some((door) => door.here);

export default function CrossBossPanel({ game, navigate }: PanelProps) {
  const [bosses, setBosses] = useState<CrossBoss[] | null>(null);
  const [error, setError] = useState('');
  const down = useCollapse('rifts.down', { down: false });
  // Fighters below the newest ten places, read by cursor as the player asks.
  const [olderTop, setOlderTop] = useState<Record<string, BossBoardEntry[]>>({});
  const [loadingTop, setLoadingTop] = useState('');
  const [topError, setTopError] = useState('');
  const [topDone, setTopDone] = useState<Record<string, boolean>>({});
  const [shareText, setShareText] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const view = await http<{ bosses: CrossBoss[] }>('/api/crossboss');
      setBosses(view.bosses);
      // A fresh view reloads the newest page and drops the older ones.
      setOlderTop({});
      setTopDone({});
      setTopError('');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The rift will not open.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const now = useServerNow();
  // A fallen rift returns at a fixed instant; the board reloads then.
  useResetRefresh(
    (bosses ?? []).map((boss) => boss.respawnAt),
    load,
  );

  async function join() {
    const result = await game.act('/api/combat/worldboss', {});
    if (result) await load();
  }

  /** The newest page first, then any older page the player has asked for. */
  function topRows(boss: CrossBoss): BossBoardEntry[] {
    const seen = new Set<number>();
    return [...boss.top, ...(olderTop[boss.id] ?? [])]
      .filter((entry) => {
        if (seen.has(entry.rank)) return false;
        seen.add(entry.rank);
        return true;
      })
      .sort((a, b) => a.rank - b.rank);
  }

  /** Read the places below the last fighter on screen. */
  async function loadMore(boss: CrossBoss) {
    const rows = topRows(boss);
    const last = rows[rows.length - 1];
    if (!last || loadingTop) return;
    setLoadingTop(boss.id);
    setTopError('');
    try {
      const page = await http<BossBoardPage>(
        `/api/boss/board?instance=${encodeURIComponent(boss.id)}&before=${encodeURIComponent(last.cursor)}`,
      );
      if (page.entries.length === 0) setTopDone((done) => ({ ...done, [boss.id]: true }));
      setOlderTop((all) => {
        const seen = new Set([...boss.top, ...(all[boss.id] ?? [])].map((entry) => entry.rank));
        return {
          ...all,
          [boss.id]: [...(all[boss.id] ?? []), ...page.entries.filter((entry) => !seen.has(entry.rank))],
        };
      });
    } catch (err) {
      setTopError(err instanceof Error ? err.message : 'Could not read lower fighters.');
    } finally {
      setLoadingTop('');
    }
  }

  async function share(boss: CrossBoss, door: Rendezvous) {
    const text = `${boss.name} — ${boss.bossName} level ${boss.bossLevel}, door in ${door.worldName} at ${door.locationName}. ${Math.round((boss.hp / Math.max(1, boss.maxHp)) * 100)}% health left.`;
    if (!navigator?.clipboard) {
      setShareText(text);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      game.toast('Rift details copied. Paste them in chat.', 'good');
    } catch {
      setShareText(text);
    }
  }

  const living = useMemo(
    () => (bosses ?? []).filter(alive).sort((a, b) => Number(doorHere(b)) - Number(doorHere(a))),
    [bosses],
  );
  const fallen = useMemo(() => (bosses ?? []).filter((boss) => !alive(boss)), [bosses]);

  if (error) {
    return (
      <Panel title="Rifts" kicker="one boss, many worlds">
        <Empty
          action={
            <button className="btn small" onClick={() => void load()}>
              Try again
            </button>
          }
        >
          {error}
        </Empty>
      </Panel>
    );
  }

  if (!bosses) {
    return (
      <Panel title="Rifts" kicker="one boss, many worlds">
        <Empty>Reading the shared board…</Empty>
      </Panel>
    );
  }

  return (
    <>
    <Panel
      title="Rifts"
      kicker="one health pool, doors in several worlds"
      actions={
        <button className="btn tiny" disabled={game.busy} onClick={() => void load()}>
          Refresh
        </button>
      }
    >
      <p className="lede">
        A cross-server boss is one enemy that players from several worlds fight together. Every blow lands on the same
        health bar, and every contributor is paid when it falls. Rifts with a door in your world come first, and rifts
        that are already down sit at the bottom of this page.
      </p>

      {living.length === 0 && (
        <Empty>
          No rift is open.{' '}
          {fallen.length > 0
            ? `The next door ${relativeText(
                Math.min(...fallen.map((boss) => boss.respawnAt)),
                now,
                'returns',
                'returns now',
              )} · ${localText(Math.min(...fallen.map((boss) => boss.respawnAt)), now)}.`
            : 'The server has no rift scheduled right now.'}
        </Empty>
      )}

      {living.map((boss) => {
        const door = boss.rendezvous.find((entry) => entry.here) ?? boss.rendezvous[0];
        const biggest = Math.max(1, ...boss.worlds.map((world) => world.damage));
        const healthPct = Math.round((boss.hp / Math.max(1, boss.maxHp)) * 100);
        return (
          <section key={boss.id} className="rift">
            <div className="rift-head">
              <div
                className="sigil"
                style={{ background: `linear-gradient(135deg, ${boss.colors[0]}, ${boss.colors[1]})` }}
              />
              <div className="rift-meta">
                <strong>{boss.name}</strong>
                <small>{boss.tagline}</small>
                <div className="chips">
                  <Chip color="var(--danger)">
                    {boss.bossName} · level {boss.bossLevel}
                  </Chip>
                  <Chip color="var(--ink-2)">{boss.contributors} fighters</Chip>
                  <Chip color="var(--danger)">{healthPct}% health</Chip>
                  {door?.here && <Chip color="var(--good)">a door is here</Chip>}
                </div>
              </div>
              <div className="rift-actions">
                {door?.here ? (
                  <button className="btn tiny primary" disabled={game.busy} onClick={() => void join()}>
                    Join here
                  </button>
                ) : (
                  <button
                    className="btn tiny primary"
                    disabled={game.busy}
                    title="The door is in another world. This opens the World Map so you can walk there."
                    onClick={() => {
                      if (door) game.toast(`Door: ${door.worldName} — ${door.locationName}`, 'info');
                      navigate('map');
                    }}
                  >
                    Go to the door
                  </button>
                )}
                <button
                  className="btn tiny ghost"
                  onClick={() =>
                    void share(
                      boss,
                      door ?? {
                        worldId: '',
                        worldName: 'unknown',
                        locationId: '',
                        locationName: 'unknown',
                        here: false,
                      },
                    )
                  }
                >
                  Share
                </button>
              </div>
            </div>

            <Bar value={boss.hp} max={boss.maxHp} color="var(--danger)" thin />
            <div className="row-between">
              <span className="fineprint mono">
                {boss.hp.toLocaleString()} / {boss.maxHp.toLocaleString()} health
              </span>
              <span className="fineprint">
                {boss.totalDamage.toLocaleString()} damage dealt · your part {boss.mine.toLocaleString()}
              </span>
            </div>

            <div className="rift-grid">
              <div className="rift-card">
                <p className="kicker">doors in the multiverse</p>
                {[...boss.rendezvous]
                  .sort((a, b) => Number(b.here) - Number(a.here))
                  .map((entry) => (
                    <div key={entry.locationId} className="row-between rift-door">
                      <span>
                        {entry.worldName} · {entry.locationName}
                      </span>
                      <span className="rift-door-side">
                        <Chip color={entry.here ? 'var(--good)' : 'var(--ink-2)'}>
                          {entry.here ? 'you are here' : 'another world'}
                        </Chip>
                        {!entry.here && (
                          <button
                            className="btn tiny ghost"
                            title="Open the World Map to walk to this door"
                            onClick={() => {
                              game.toast(`Door: ${entry.worldName} — ${entry.locationName}`, 'info');
                              navigate('map');
                            }}
                          >
                            Go
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
              </div>
              <div className="rift-card">
                <p className="kicker">damage by world</p>
                {boss.worlds.length === 0 && <p className="fineprint">No world has struck this boss yet.</p>}
                {boss.worlds.map((world) => (
                  <div key={world.worldId} className="rift-world">
                    <div className="row-between">
                      <span>{world.worldName}</span>
                      <span className="fineprint mono">
                        {world.damage.toLocaleString()} · {Math.round(world.share * 100)}%
                      </span>
                    </div>
                    <Bar value={world.damage} max={biggest} color={boss.colors[0]} thin />
                    <span className="fineprint">
                      {world.contributors} fighter{world.contributors === 1 ? '' : 's'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {boss.top.length > 0 &&
              (() => {
                const rows = topRows(boss);
                return (
                  <div className="rift-card">
                    <p className="kicker">
                      top fighters · {rows.length} of {boss.topTotal}
                    </p>
                    {rows.map((fighter) => (
                      <div key={fighter.rank} className="row-between">
                        <span>
                          {fighter.rank}. {fighter.name}
                          {fighter.rank === boss.standing?.rank ? ' · you' : ''}
                        </span>
                        <span className="fineprint mono">
                          {fighter.damage.toLocaleString()} · {fighter.worldName || 'unknown world'}
                        </span>
                      </div>
                    ))}
                    {boss.standing && !rows.some((fighter) => fighter.rank === boss.standing!.rank) && (
                      <div className="row-between rift-you" aria-label="Your place on the board">
                        <span>
                          {boss.standing.rank}. {boss.standing.name} · you
                        </span>
                        <span className="fineprint mono">
                          {boss.standing.damage.toLocaleString()} · {boss.standing.worldName || 'unknown world'}
                        </span>
                      </div>
                    )}
                    {!topDone[boss.id] && rows.length < boss.topTotal && (
                      <div className="ladder-more">
                        <button
                          className="btn tiny ghost"
                          disabled={loadingTop === boss.id}
                          onClick={() => void loadMore(boss)}
                        >
                          {loadingTop === boss.id
                            ? 'Loading lower fighters…'
                            : `Show lower fighters (${boss.topTotal - rows.length} more)`}
                        </button>
                        {topError && <p className="fineprint ladder-error">{topError}</p>}
                      </div>
                    )}
                    <p className="fineprint ladder-note">
                      {rows.length < boss.topTotal
                        ? `You are looking at the top ${rows.length} of ${boss.topTotal} fighters. Damage decides the order; equal damage keeps a fixed place, so nobody moves between reads.`
                        : `That is every fighter who has struck this boss: ${boss.topTotal}. Damage decides the order; equal damage keeps a fixed place between reads.`}
                    </p>
                  </div>
                );
              })()}

            <p className="fineprint rift-call">{boss.callToArms}</p>
          </section>
        );
      })}

      {fallen.length > 0 && (
        <div className="mt">
          <Group
            label="Rifts that are down"
            count={fallen.length}
            open={down.isOpen('down')}
            onToggle={() => down.toggle('down')}
          >
            {fallen.map((boss) => (
              <div key={boss.id} className="row-between rift-down">
                <span>
                  <strong>{boss.name}</strong>
                  <span className="fineprint"> · {boss.bossName}</span>
                </span>
                <span className="fineprint">
                  down · {relativeText(boss.respawnAt, now, 'returns', 'returns now')} ·{' '}
                  {localText(boss.respawnAt, now)} · {boss.totalDamage.toLocaleString()} damage dealt
                </span>
              </div>
            ))}
          </Group>
        </div>
      )}
    </Panel>
      <Modal open={Boolean(shareText)} onClose={() => setShareText(null)} title="Rift details">
        <p className="fineprint" role="status" aria-live="polite">
          Copy did not work in this browser. Select the text below and copy it manually.
        </p>
        <textarea
          readOnly
          value={shareText ?? ''}
          aria-label="Rift details"
          rows={3}
          style={{ width: '100%' }}
          onFocus={(e) => e.target.select()}
        />
      </Modal>
  </>);
}
