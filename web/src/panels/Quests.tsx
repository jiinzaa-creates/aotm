import type { PanelProps } from '../game-types.ts';
import { Chip, Empty, Panel, ProgressRow } from '../ui.tsx';

export default function QuestsPanel({ game }: PanelProps) {
  const state = game.state!;
  const { active, available, counts } = state.quests;

  return (
    <div className="quests-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">journal</p>
          <h1 className="display">Quests</h1>
          <p className="lede">
            {counts.active} active · {counts.complete} ready to turn in · {counts.claimed} completed. Givers are in
            towns; turn-ins can be claimed from anywhere once objectives are done.
          </p>
        </div>
      </header>

      <div className="quest-columns">
        <Panel title="Active" kicker="in progress">
          {active.length === 0 && (
            <Empty>No accepted quests. Talk to a quest giver — they are marked in the People panel.</Empty>
          )}
          <div className="quest-list">
            {active.map((quest) => (
              <article key={quest.id} className={`quest-card ${quest.status}`}>
                <header>
                  <div>
                    <h3>{quest.name}</h3>
                    <p className="fineprint">
                      {quest.giverName} · {quest.repeatable ? 'repeatable' : 'one-time'}
                    </p>
                  </div>
                  <Chip color={quest.status === 'complete' ? 'var(--good)' : 'var(--accent)'}>
                    {quest.status === 'complete' ? 'ready to claim' : 'active'}
                  </Chip>
                </header>
                <p className="quest-text">{quest.text}</p>
                <div className="objective-list">
                  {quest.objectives.map((objective) => (
                    <ProgressRow
                      key={objective.id}
                      label={objective.text}
                      value={objective.done}
                      max={objective.count}
                      color={objective.done >= objective.count ? 'var(--good)' : 'var(--accent)'}
                    />
                  ))}
                </div>
                <footer>
                  <div className="reward-chips">
                    <Chip color="var(--gold)">{quest.rewards.xp} XP</Chip>
                    <Chip color="var(--gold)">{quest.rewards.gold} gold</Chip>
                    {quest.rewards.item && <Chip color="var(--epic)">item</Chip>}
                    {quest.rewards.ability && <Chip color="var(--energy)">technique</Chip>}
                    {quest.rewards.title && <Chip color="var(--gold)">{quest.rewards.title}</Chip>}
                  </div>
                  {quest.status === 'complete' && (
                    <button
                      className="btn primary small"
                      disabled={game.busy}
                      onClick={() => game.act('/api/quests/claim', { questId: quest.id })}
                    >
                      Claim rewards
                    </button>
                  )}
                </footer>
                {quest.status === 'complete' && <p className="quest-completion">{quest.completion}</p>}
              </article>
            ))}
          </div>
        </Panel>

        <Panel title="Available here" kicker={state.location.name}>
          {available.length === 0 ? (
            <Empty>
              Nobody here has work for you right now. Travel to another town, or finish what you already carry.
            </Empty>
          ) : (
            <div className="quest-list">
              {available.map((quest) => (
                <article key={quest.id} className={`quest-card offer ${quest.locked ? 'locked' : ''}`}>
                  <header>
                    <div>
                      <h3>{quest.name}</h3>
                      <p className="fineprint">
                        {quest.giverName} · requires level {quest.minLevel} {quest.repeatable ? '· repeatable' : ''}
                      </p>
                    </div>
                    {quest.locked ? (
                      <Chip color="#6b7280">{quest.locked}</Chip>
                    ) : (
                      <Chip color="var(--good)">available</Chip>
                    )}
                  </header>
                  <p className="quest-text">{quest.text}</p>
                  <ul className="objective-preview">
                    {quest.objectives.map((objective) => (
                      <li key={objective.id}>
                        {objective.text} <span className="mono">×{objective.count}</span>
                      </li>
                    ))}
                  </ul>
                  <footer>
                    <div className="reward-chips">
                      <Chip color="var(--gold)">{quest.rewards.xp} XP</Chip>
                      <Chip color="var(--gold)">{quest.rewards.gold} gold</Chip>
                      {quest.rewards.ability && <Chip color="var(--energy)">technique</Chip>}
                      {quest.rewards.reputation ? (
                        <Chip color="var(--accent)">+{quest.rewards.reputation} reputation</Chip>
                      ) : null}
                    </div>
                    <button
                      className="btn small"
                      disabled={game.busy || Boolean(quest.locked)}
                      onClick={() => game.act('/api/quests/accept', { questId: quest.id })}
                    >
                      Accept
                    </button>
                  </footer>
                </article>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
