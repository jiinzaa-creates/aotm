import { useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { Bar, Chip, Empty, Panel, Sigil } from '../ui.tsx';
import { Glyph } from '../glyphs.tsx';
import { ELEMENT_COLORS, RARITY_COLORS, TREE_COLORS } from '../glyphs.tsx';

const TREE_LABELS: Record<string, string> = {
  martial: 'Martial Arts',
  ki: 'Ki & Chakra',
  arcane: 'Arcane Magic',
  cursed: 'Cursed & Soul',
  divine: 'Divine & Cosmic',
  tech: 'Technology',
};

export default function AbilitiesPanel({ game }: PanelProps) {
  const state = game.state!;
  const [tree, setTree] = useState<string>('all');
  const known = state.abilities.known.filter((a) => tree === 'all' || a.tree === tree);
  const trainers = state.abilities.trainers;
  const trainersHere = [...new Set(trainers.map((t) => t.trainer))];

  return (
    <div className="abilities-panel">
      <Panel
        title="Known arts"
        kicker={`${state.abilities.known.length} techniques · mastery rises with use`}
        actions={
          <div className="segmented small">
            <button className={tree === 'all' ? 'active' : ''} onClick={() => setTree('all')}>
              All
            </button>
            {Object.keys(TREE_LABELS).map((key) => (
              <button key={key} className={tree === key ? 'active' : ''} onClick={() => setTree(key)}>
                {TREE_LABELS[key]}
              </button>
            ))}
          </div>
        }
      >
        {known.length === 0 && (
          <Empty>No techniques in this tree yet. Trainers teach; quests grant; manuals reveal.</Empty>
        )}
        <div className="ability-cards">
          {known.map((ability) => (
            <article
              key={ability.id}
              className="ability-card"
              style={{ borderColor: `${TREE_COLORS[ability.tree]}44` }}
            >
              <div className="ability-card-head">
                <Sigil icon={ability.icon} size={44} color={TREE_COLORS[ability.tree]} />
                <div>
                  <h3>{ability.name}</h3>
                  <p className="fineprint">
                    {TREE_LABELS[ability.tree] ?? ability.tree} · {ability.category} · {ability.rarity}
                  </p>
                </div>
                <Chip color={ELEMENT_COLORS[ability.element]}>{ability.element}</Chip>
              </div>
              <p className="ability-desc">{ability.description}</p>
              <div className="ability-stats">
                <span>
                  <strong className="mono">{ability.power > 0 ? ability.power : '—'}</strong> power
                </span>
                <span>
                  <strong className="mono">
                    {ability.cost.energy ? `${ability.cost.energy} energy` : `${ability.cost.stamina ?? 0} stamina`}
                  </strong>
                </span>
                <span>
                  <strong className="mono">{ability.cooldown || '—'}</strong> cooldown
                </span>
                {!ability.ready && <Chip color="var(--danger)">cooling: {ability.cooldownLeft}</Chip>}
              </div>
              <Bar
                value={ability.mastery}
                max={10}
                color={TREE_COLORS[ability.tree]}
                label="Mastery"
                thin
                right={`${ability.mastery} / 10`}
              />
            </article>
          ))}
        </div>
      </Panel>

      <Panel
        title="Trainers here"
        kicker={trainersHere.length ? trainersHere.join(' · ') : 'no instructors at this location'}
      >
        {trainers.length === 0 && (
          <Empty>
            The Hall of Instructors in the Crossroads teaches every tree. Faction trainers and hidden masters teach the
            rest.
          </Empty>
        )}
        <div className="trainer-list">
          {trainers.map((offer) => (
            <div key={offer.abilityId} className={`offer ${offer.known ? 'known' : offer.locked ? 'locked' : ''}`}>
              <div className="offer-head">
                <strong style={{ color: TREE_COLORS[offer.tree] }}>{offer.name}</strong>
                <span className="fineprint">
                  {offer.tree} · rarity {offer.rarity} · level {offer.minLevel}
                </span>
              </div>
              <p className="fineprint">{offer.description}</p>
              <div className="offer-foot">
                {offer.known ? (
                  <Chip color="#7ff5b0">known · mastery {offer.mastery}</Chip>
                ) : offer.locked ? (
                  <Chip color="#6b7280">{offer.locked}</Chip>
                ) : (
                  <button
                    className="btn small"
                    disabled={game.busy || state.character.gold < offer.cost}
                    onClick={() => game.act('/api/abilities/learn', { abilityId: offer.abilityId })}
                  >
                    Learn · {offer.cost} gold
                  </button>
                )}
                <span className="fineprint">{offer.trainer}</span>
              </div>
            </div>
          ))}
        </div>
        <p className="fineprint mt">
          Species affinity discounts training in one tree by 25%. Your affinity:{' '}
          <strong style={{ color: TREE_COLORS[state.character.affinity] }}>{state.character.affinity}</strong>.
        </p>
      </Panel>

      <Panel title="How mastery works" kicker="rules of the road" className="span-2">
        <div className="rules-grid">
          <div>
            <h4>Mastery</h4>
            <p>
              Every use counts. Mastery 10 adds 40% effectiveness to an art's damage and healing. Nothing is bought.
            </p>
          </div>
          <div>
            <h4>Costs</h4>
            <p>
              Energy regenerates in combat; stamina governs heavy, evade and flee. Managing both is most of the fight.
            </p>
          </div>
          <div>
            <h4>Combos</h4>
            <p>
              Some arts chain: <strong>Chakra Thread</strong> sets up <strong>Thousand Thread Bind</strong> for a 60%
              bonus. The follow-up must land while the setup is still fresh.
            </p>
          </div>
          <div>
            <h4>Elements</h4>
            <p>
              Weakness deals 1.5×; resistance 0.55×. Read the enemy chips, then pick the art — never spam one button.
            </p>
          </div>
        </div>
        <div className="chips mt">
          {Object.entries(TREE_COLORS).map(([key, color]) => (
            <Chip key={key} color={color}>
              <Glyph name="aura" size={12} /> {TREE_LABELS[key]}
            </Chip>
          ))}
          {Object.entries(RARITY_COLORS)
            .slice(0, 6)
            .map(([key, color]) => (
              <Chip key={key} color={color}>
                {key}
              </Chip>
            ))}
        </div>
      </Panel>
    </div>
  );
}
