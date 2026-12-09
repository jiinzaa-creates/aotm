import type { PanelProps } from '../game-types.ts';
import type { RaidView } from '../types.ts';
import { Chip, Empty, Panel, Sigil } from '../ui.tsx';

function resetLabel(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function RaidCard({
  raid,
  game,
  navigate,
}: {
  raid: RaidView;
  game: PanelProps['game'];
  navigate: PanelProps['navigate'];
}) {
  const locked = raid.locked;
  return (
    <article className={`ability-card raid-card ${locked ? 'locked' : ''}`}>
      <div className="ability-card-head">
        <Sigil icon="ward" size={28} color={locked ? '#8b93a7' : 'var(--gold)'} />
        <div>
          <h3>{raid.name}</h3>
          <small>
            {raid.worldName} · {raid.locationName}
          </small>
        </div>
        <Chip color={locked ? '#8b93a7' : 'var(--good)'}>{locked ? 'locked' : 'open'}</Chip>
      </div>
      <p className="ability-desc">{raid.description}</p>
      <div className="chips">
        <Chip color="var(--danger)">boss lv {raid.boss.level}</Chip>
        <Chip color="var(--accent)">{raid.partySize} players</Chip>
        <Chip color="var(--ink-3)">min lv {raid.minLevel}</Chip>
        <Chip color="var(--ink-3)">power {raid.minPower}</Chip>
      </div>
      <div className="raid-boss-line">
        <span className="kicker">boss</span>
        <strong>{raid.boss.name}</strong>
        <span className="fineprint mono">{raid.boss.hp.toLocaleString()} hp</span>
      </div>
      <div className="raid-mechanics">
        <p className="kicker">scripted mechanics</p>
        {raid.mechanics.map((mechanic) => (
          <div key={mechanic.id} className="raid-mechanic">
            <span className="mono">{Math.round(mechanic.atHp * 100)}%</span>
            <div>
              <strong>{mechanic.name}</strong>
              <small>{mechanic.description}</small>
            </div>
          </div>
        ))}
      </div>
      <p className="fineprint">
        {locked
          ? `Cleared ${raid.clearedAt ? new Date(raid.clearedAt).toLocaleString() : ''} · unlocks ${resetLabel(raid.resetAt)}`
          : `Weekly lockout · resets ${resetLabel(raid.resetAt)}`}
      </p>
      {!locked && raid.issue && <p className="fineprint raid-issue">{raid.issue}</p>}
      <div className="button-row">
        <button
          className="btn primary"
          disabled={game.busy || !raid.canEnter}
          onClick={() => void game.act('/api/raids/enter', { raidId: raid.id })}
          title={raid.issue ?? 'Open the raid with your party'}
        >
          Enter raid
        </button>
        <button className="btn ghost" onClick={() => navigate('party')}>
          Party
        </button>
      </div>
    </article>
  );
}

export default function RaidsPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  return (
    <div className="party-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">the endgame doors</p>
          <h1 className="display">Raids</h1>
          <p className="lede">
            Four players, one shared health pool, and mechanics that fire on the boss&apos;s terms. A clear locks every
            participant until the next Monday reset.
          </p>
        </div>
        <div className="map-power">
          <span className="kicker">weekly reset</span>
          <strong>{state.raids[0] ? resetLabel(state.raids[0].resetAt) : '—'}</strong>
          <span className="fineprint">{state.raids.filter((raid) => raid.locked).length} cleared this week</span>
        </div>
      </header>

      <Panel title="Raid board" kicker={`${state.raids.length} four-player encounters`}>
        {state.raids.length === 0 && <Empty>No raids are configured.</Empty>}
        <div className="ability-cards raid-cards">
          {state.raids.map((raid) => (
            <RaidCard key={raid.id} raid={raid} game={game} navigate={navigate} />
          ))}
        </div>
      </Panel>

      <Panel title="Before you enter" kicker="server-checked requirements">
        <div className="rules-grid">
          <div>
            <h4>Exactly four</h4>
            <p className="fineprint">
              The party must have four characters at the raid entrance. A partial group cannot open the door.
            </p>
          </div>
          <div>
            <h4>Everyone ready</h4>
            <p className="fineprint">Every member marks ready. The leader opens the raid for the whole group.</p>
          </div>
          <div>
            <h4>One clear a week</h4>
            <p className="fineprint">
              Each participant receives a weekly lockout on the kill, whether or not they land the final blow.
            </p>
          </div>
          <div>
            <h4>Mechanics are real</h4>
            <p className="fineprint">
              Threshold mechanics damage every raider or harden the boss. They are resolved on the server and logged.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
