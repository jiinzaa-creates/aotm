import type { TabId } from '../game-types.ts';
import type { FirstStepId } from '../types.ts';
import type { GameApi } from '../useGame.ts';
import './first-steps.css';

/** Where each step happens. Navigation only; the server decides the step. */
const STEP_TABS: Record<FirstStepId, TabId> = {
  'meet-oracle': 'world',
  'first-fight': 'world',
  'first-quest': 'quests',
  'level-two': 'world',
  'first-skill': 'abilities',
  'first-equip': 'inventory',
  'second-world': 'map',
  'say-hello': 'social',
};

/**
 * The first hour, as a card on the world view. Every check mark and the one
 * highlighted step come from `state.firstSteps`; this component only prints
 * them and offers a door. Hiding it is one tap, with no question and no nag.
 */
export default function FirstStepsCard({ game, navigate }: { game: GameApi; navigate: (tab: TabId) => void }) {
  const card = game.state?.firstSteps;
  if (!card || card.dismissed) return null;
  if (card.complete) {
    return (
      <section className="first-steps complete" aria-label="First Steps complete">
        <div className="first-steps-head">
          <div>
            <p className="kicker">the first hour</p>
            <h2>First Steps complete</h2>
          </div>
          <span className="mono first-steps-count">
            {card.steps.length} / {card.steps.length}
          </span>
        </div>
        <p className="first-steps-done">
          Every step is done. Your title is <strong>{card.title}</strong> — wear it from the Character sheet.
        </p>
        <button className="btn ghost tiny first-steps-hide" onClick={() => void game.act('/api/firststeps/dismiss', {})}>
          Hide this
        </button>
      </section>
    );
  }
  const done = card.steps.filter((step) => step.done).length;
  const next = card.steps.find((step) => step.id === card.nextId) ?? null;

  return (
    <section className="first-steps" aria-label="First Steps">
      <div className="first-steps-head">
        <div>
          <p className="kicker">the first hour</p>
          <h2>First Steps</h2>
        </div>
        <span className="mono first-steps-count">
          {done} / {card.steps.length}
        </span>
      </div>
      <ol className="first-steps-list">
        {card.steps.map((step) => (
          <li key={step.id} className={step.done ? 'done' : step.id === card.nextId ? 'next' : ''}>
            <span className="first-steps-mark" aria-hidden="true">
              {step.done ? '✓' : '·'}
            </span>
            <span className="sr-only">{step.done ? 'done: ' : 'to do: '}</span>
            <span>{step.label}</span>
            {step.id === card.nextId && <small>next</small>}
          </li>
        ))}
      </ol>
      {next && (
        <div className="first-steps-next">
          <p>
            <strong>{next.label}.</strong> {next.hint}
          </p>
          <button className="btn small primary" onClick={() => navigate(STEP_TABS[next.id])}>
            Go
          </button>
        </div>
      )}
      <button className="btn ghost tiny first-steps-hide" onClick={() => void game.act('/api/firststeps/dismiss', {})}>
        Hide this
      </button>
    </section>
  );
}
