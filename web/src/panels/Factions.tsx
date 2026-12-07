import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, Panel } from '../ui.tsx';

export default function FactionsPanel({ game }: PanelProps) {
  const state = game.state!;
  const sworn = state.character.faction;

  return (
    <div className="factions-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">organisations with opinions</p>
          <h1 className="display">Factions</h1>
          <p className="lede">
            Reputation is earned through their quests and their enemies. Rank unlocks vendors, trainers and doors that
            do not open for strangers. Switching later costs what switching always costs.
          </p>
        </div>
        {sworn && (
          <div className="map-power">
            <span className="kicker">sworn to</span>
            <strong style={{ color: sworn.color }}>{sworn.name}</strong>
            <span className="fineprint">
              {sworn.rankName} · {sworn.reputation} rep
            </span>
          </div>
        )}
      </header>

      {state.factions.length === 0 && <Empty>No factions are charted yet.</Empty>}

      <div className="faction-grid">
        {state.factions.map((faction) => (
          <article
            key={faction.id}
            className={`faction-card ${faction.joined ? 'joined' : ''}`}
            style={{ borderColor: `${faction.color}55` }}
          >
            <header>
              <div>
                <p className="kicker">{faction.alignment}</p>
                <h3 style={{ color: faction.color }}>{faction.name}</h3>
              </div>
              {faction.joined ? (
                <Chip color={faction.color}>{faction.rankName}</Chip>
              ) : (
                <button
                  className="btn small"
                  disabled={game.busy || Boolean(sworn) || state.character.level < 3}
                  onClick={() => game.act('/api/faction/join', { factionId: faction.id })}
                  title={
                    sworn
                      ? 'You are already sworn'
                      : state.character.level < 3
                        ? 'Requires level 3'
                        : 'Swear to this faction'
                  }
                >
                  {sworn ? 'Unavailable' : state.character.level < 3 ? 'Level 3' : 'Swear oath'}
                </button>
              )}
            </header>
            <p className="faction-desc">{faction.description}</p>

            {faction.joined && (
              <>
                <Bar
                  value={faction.reputation}
                  max={faction.nextRank?.rep ?? Math.max(1, faction.reputation)}
                  color={faction.color}
                  label={faction.nextRank ? `Next rank: ${faction.nextRank.name}` : 'Highest rank reached'}
                  right={`${faction.reputation} rep`}
                />
                {faction.nextRank && (
                  <p className="fineprint">
                    {faction.nextRank.rep - faction.reputation} more reputation to reach {faction.nextRank.name}.
                  </p>
                )}
              </>
            )}

            <ol className="rank-list">
              {faction.ranks.map((rank, index) => {
                const active = faction.joined && index === faction.rank;
                const unlocked = faction.joined && index <= faction.rank;
                return (
                  <li key={rank.name} className={`${active ? 'active' : ''} ${unlocked ? 'unlocked' : ''}`}>
                    <span className="rank-name">{rank.name}</span>
                    <span className="rank-rep mono">{rank.rep}</span>
                    <span className="rank-perk">{rank.perk}</span>
                  </li>
                );
              })}
            </ol>

            {faction.rivals.length > 0 && (
              <p className="fineprint">
                Rivals: {faction.rivals.map((id) => state.factions.find((f) => f.id === id)?.name ?? id).join(', ')}
              </p>
            )}
          </article>
        ))}
      </div>

      <Panel title="Faction rules" kicker="why this matters" className="span-2">
        <div className="rules-grid">
          <div>
            <h4>One oath</h4>
            <p>
              A character belongs to one faction. The choice is not cosmetic: rank gates trainers, vendors and portal
              keys.
            </p>
          </div>
          <div>
            <h4>Reputation</h4>
            <p>
              Quests give full reputation to members of the relevant faction and 40% to everyone else. Rival reputations
              move the other way.
            </p>
          </div>
          <div>
            <h4>Ranks</h4>
            <p>
              Each faction has five ranks with their own perks. Rank is recalculated on the server from stored
              reputation.
            </p>
          </div>
          <div>
            <h4>Faction wars</h4>
            <p>
              Territory and war windows are scheduled for the beta milestone; the reputation ledger they will read is
              already live.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
