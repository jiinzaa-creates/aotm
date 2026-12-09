import { useCallback, useEffect, useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, Panel } from '../ui.tsx';
import { http } from '../api.ts';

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
  top: { name: string; damage: number; worldId: string; worldName: string }[];
  rendezvous: Rendezvous[];
}

function minutesLeft(at: number): number {
  return Math.max(0, Math.ceil((at - Date.now()) / 60_000));
}

export default function CrossBossPanel({ game }: PanelProps) {
  const [bosses, setBosses] = useState<CrossBoss[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const view = await http<{ bosses: CrossBoss[] }>('/api/crossboss');
      setBosses(view.bosses);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The rift will not open.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function join() {
    const result = await game.act('/api/combat/worldboss', {});
    if (result) await load();
  }

  if (error) {
    return (
      <Panel title="Cross-server bosses" kicker="one boss, many worlds">
        <Empty>{error}</Empty>
      </Panel>
    );
  }

  if (!bosses) {
    return (
      <Panel title="Cross-server bosses" kicker="one boss, many worlds">
        <Empty>Reading the shared board…</Empty>
      </Panel>
    );
  }

  return (
    <Panel
      title="Cross-server bosses"
      kicker="one health pool, doors in several worlds"
      actions={
        <button className="btn tiny" disabled={game.busy} onClick={() => void load()}>
          Refresh
        </button>
      }
    >
      <p className="lede">
        A cross-server boss is one enemy that players from several worlds fight together. Every blow lands on the same
        health bar, and every contributor is paid when it falls.
      </p>

      {bosses.map((boss) => {
        const here = boss.rendezvous.find((door) => door.here);
        const alive = boss.status === 'alive' && boss.hp > 0;
        const biggest = Math.max(1, ...boss.worlds.map((world) => world.damage));
        return (
          <section key={boss.id} style={{ marginTop: 22 }}>
            <div className="shop-entry" style={{ alignItems: 'center' }}>
              <div
                className="sigil"
                style={{ background: `linear-gradient(135deg, ${boss.colors[0]}, ${boss.colors[1]})` }}
              />
              <div className="shop-meta">
                <strong>{boss.name}</strong>
                <small>{boss.tagline}</small>
                <div className="chips">
                  <Chip color={alive ? '#ff8a8a' : '#9aa4b2'}>
                    {alive
                      ? `${boss.bossName} · level ${boss.bossLevel}`
                      : `Down · returns in ${minutesLeft(boss.respawnAt)} min`}
                  </Chip>
                  <Chip color="#9aa4b2">{boss.contributors} fighters</Chip>
                </div>
              </div>
              {alive && here ? (
                <button className="btn tiny primary" disabled={game.busy} onClick={() => void join()}>
                  Join here
                </button>
              ) : (
                <Chip color="#9aa4b2">{alive ? 'find a door' : 'defeated'}</Chip>
              )}
            </div>

            <div style={{ marginTop: 10 }}>
              <Bar value={boss.hp} max={boss.maxHp} color="var(--danger)" thin />
              <div className="row-between">
                <span className="fineprint mono">
                  {boss.hp.toLocaleString()} / {boss.maxHp.toLocaleString()} health
                </span>
                <span className="fineprint">
                  {boss.totalDamage.toLocaleString()} damage dealt · your part {boss.mine.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="shop-grid" style={{ marginTop: 12 }}>
              <div className="shop-entry" style={{ display: 'block' }}>
                <p className="kicker">doors in the multiverse</p>
                {boss.rendezvous.map((door) => (
                  <div key={door.locationId} className="row-between" style={{ marginTop: 6 }}>
                    <span>
                      {door.worldName} · {door.locationName}
                    </span>
                    <Chip color={door.here ? '#9fd6b4' : '#9aa4b2'}>
                      {door.here ? 'you are here' : 'another world'}
                    </Chip>
                  </div>
                ))}
              </div>
              <div className="shop-entry" style={{ display: 'block' }}>
                <p className="kicker">damage by world</p>
                {boss.worlds.length === 0 && <p className="fineprint">No world has struck this boss yet.</p>}
                {boss.worlds.map((world) => (
                  <div key={world.worldId} style={{ marginTop: 8 }}>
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

            {boss.top.length > 0 && (
              <div className="shop-entry" style={{ display: 'block', marginTop: 10 }}>
                <p className="kicker">top fighters</p>
                {boss.top.map((fighter, index) => (
                  <div key={`${fighter.name}-${index}`} className="row-between" style={{ marginTop: 4 }}>
                    <span>
                      {index + 1}. {fighter.name}
                    </span>
                    <span className="fineprint mono">
                      {fighter.damage.toLocaleString()} · {fighter.worldName}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <p className="fineprint" style={{ marginTop: 8 }}>
              {boss.callToArms}
            </p>
          </section>
        );
      })}
    </Panel>
  );
}
