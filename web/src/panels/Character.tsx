import { useState } from 'react';
import type { PanelProps } from '../game-types.ts';
import { ATTR_LABELS } from '../game-types.ts';
import { Bar, Chip, Empty, Panel, Sigil } from '../ui.tsx';
import { Glyph, TREE_COLORS } from '../glyphs.tsx';

/** What one point buys, read from server/game/formulas.ts and server/game/combat.ts. */
const ATTR_EFFECTS: Record<string, string> = {
  str: 'attack +1.6',
  dex: 'attack +0.6 · speed +0.4 · hit chance',
  agi: 'speed +1.2 · evasion +0.5% · escape — no cap',
  vit: 'health +12 · defence +0.9',
  int: 'spell power +1.7',
  wis: 'energy +3 · spell power +0.8',
  per: 'crit +0.6% · gathering luck — no cap',
  end: 'stamina +4',
  cha: 'merchant prices −1% · sale value +0.5% — no cap',
  wil: 'energy per round +0.2% · damage over time −1% — no cap',
};

/** The server accepts at most 10 points per request, so a larger plan is sent in pieces. */
const ALLOCATE_PER_REQUEST = 10;

export default function CharacterPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const character = state.character;
  const faction = character.faction;

  // Spending is staged first and sent on one press, so a stray click cannot cost a point.
  const [plan, setPlan] = useState<Record<string, number>>({});
  const [spending, setSpending] = useState(false);
  const points = character.attributePoints;
  const planned = Object.values(plan).reduce((sum, amount) => sum + amount, 0);
  const left = Math.max(0, points - planned);
  const locked = game.busy || spending;

  function stage(key: string, amount: number) {
    const add = Math.min(amount, left);
    if (add < 1) return;
    setPlan((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + add }));
  }

  function unstage(key: string) {
    setPlan((prev) => {
      const next = { ...prev };
      const amount = (next[key] ?? 0) - 1;
      if (amount > 0) next[key] = amount;
      else delete next[key];
      return next;
    });
  }

  async function spendPlan() {
    const entries = Object.entries(plan).filter(([, amount]) => amount > 0);
    if (entries.length === 0 || locked) return;
    setSpending(true);
    let complete = true;
    try {
      for (const [key, total] of entries) {
        for (let sent = 0; sent < total && complete; sent += ALLOCATE_PER_REQUEST) {
          const amount = Math.min(ALLOCATE_PER_REQUEST, total - sent);
          const result = await game.act('/api/character/allocate', { attr: key, amount });
          if (!result) complete = false;
        }
        if (!complete) break;
      }
    } finally {
      setSpending(false);
    }
    // Keep the plan that did not go through, so the player can see what is left to spend.
    if (complete) setPlan({});
  }

  return (
    <div className="character-panel">
      <article
        className="character-sheet"
        style={{ ['--p1' as string]: character.speciesPalette[0], ['--p2' as string]: character.speciesPalette[1] }}
      >
        <div className="sheet-portrait">
          <Sigil icon="aura" size={96} color={character.speciesPalette[0]} />
          <span className="sheet-level mono">L{character.level}</span>
        </div>
        <div className="sheet-body">
          <p className="kicker">
            {character.speciesName} · {character.backgroundName} · {character.alignment}
          </p>
          <h1 className="display">{character.name}</h1>
          {character.titles.length > 0 ? (
            <p className="titles">{character.titles.join(' · ')}</p>
          ) : (
            <p className="fineprint">No titles yet. Titles are earned, never bought.</p>
          )}
          <Bar
            value={character.xp}
            max={character.xpNeeded}
            color="var(--accent)"
            label="Experience"
            right={`${character.xp} / ${character.xpNeeded}`}
          />
          <div className="sheet-stats">
            <div>
              <span className="kicker">power rating</span>
              <strong className="mono big">{character.power}</strong>
            </div>
            <div>
              <span className="kicker">gear score</span>
              <strong className="mono big">{character.gearScore}</strong>
            </div>
            <div>
              <span className="kicker">gold</span>
              <strong className="mono big gold">{character.gold.toLocaleString()}</strong>
            </div>
            <div>
              <span className="kicker">affinity</span>
              <strong style={{ color: TREE_COLORS[character.affinity] ?? 'var(--accent)' }}>
                {character.affinity}
              </strong>
            </div>
          </div>
        </div>
      </article>

      <div className="character-grid">
        <Panel
          title="Attributes"
          kicker={`${character.attributePoints} point(s) unspent`}
          actions={<span className="fineprint">+3 per level</span>}
        >
          <div className="attr-plan">
            <span className="fineprint">
              {points === 0
                ? 'No points to spend. Earn 3 each level; every kill counts toward it.'
                : planned > 0
                  ? `${planned} of ${points} point(s) staged · ${left} left after spending`
                  : `${points} point(s) ready · 1 point = +1 in that attribute`}
            </span>
            {planned > 0 && (
              <span className="attr-plan-actions">
                <button className="btn tiny ghost" disabled={locked} onClick={() => setPlan({})}>
                  Clear
                </button>
                <button className="btn small" disabled={locked} onClick={() => void spendPlan()}>
                  Spend {planned}
                </button>
              </span>
            )}
          </div>
          <div className="attr-grid">
            {Object.entries(character.attrs).map(([key, value]) => {
              const staged = plan[key] ?? 0;
              const label = ATTR_LABELS[key] ?? key;
              return (
                <div key={key} className="attr-tile" data-staged={staged > 0 ? 'yes' : undefined}>
                  <span className="attr-abbr mono">{key.toUpperCase()}</span>
                  <strong className="mono">
                    {value}
                    {staged > 0 && <span className="attr-after"> → {value + staged}</span>}
                  </strong>
                  <span className="attr-name">
                    {label} · {ATTR_EFFECTS[key] ?? 'power +2'}
                  </span>
                  <span className="attr-actions">
                    <button
                      className="btn tiny"
                      disabled={locked || left < 1}
                      onClick={() => stage(key, 1)}
                      title={`Stage 1 ${label}`}
                      aria-label={`Stage 1 point in ${label}`}
                    >
                      +1
                    </button>
                    <button
                      className="btn tiny ghost"
                      disabled={locked || left < 1}
                      onClick={() => stage(key, 5)}
                      title={`Stage up to 5 ${label}`}
                      aria-label={`Stage 5 points in ${label}`}
                    >
                      +5
                    </button>
                    <button
                      className="btn tiny ghost"
                      disabled={locked || left < 1}
                      onClick={() => stage(key, left)}
                      title={`Stage all ${left} remaining point(s) in ${label}`}
                      aria-label={`Stage all remaining points in ${label}`}
                    >
                      all
                    </button>
                    {staged > 0 && (
                      <button
                        className="btn tiny ghost"
                        disabled={locked}
                        onClick={() => unstage(key)}
                        title={`Take back 1 ${label}`}
                        aria-label={`Take back 1 point from ${label}`}
                      >
                        −
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel title="Combat profile" kicker="derived by the server">
          <div className="stat-list">
            <div>
              <span>Health</span>
              <strong className="mono">
                {character.hp} / {character.maxHp}
              </strong>
            </div>
            <div>
              <span>Energy</span>
              <strong className="mono">
                {character.energy} / {character.maxEnergy}
              </strong>
            </div>
            <div>
              <span>Stamina</span>
              <strong className="mono">
                {character.stamina} / {character.maxStamina}
              </strong>
            </div>
            <div>
              <span>Attack</span>
              <strong className="mono">{character.attack}</strong>
            </div>
            <div>
              <span>Spell power</span>
              <strong className="mono">{character.spellPower}</strong>
            </div>
            <div>
              <span>Defence</span>
              <strong className="mono">{character.defense}</strong>
            </div>
            <div>
              <span>Critical</span>
              <strong className="mono">{Math.round(character.crit * 100)}%</strong>
            </div>
            <div>
              <span>Evasion</span>
              <strong className="mono">{Math.round(character.evasion * 100)}%</strong>
            </div>
            <div>
              <span>Speed</span>
              <strong className="mono">{character.speed}</strong>
            </div>
            <div>
              <span>Energy per round</span>
              <strong className="mono">{character.energyRegen}</strong>
            </div>
            <div>
              <span>Damage over time cut</span>
              <strong className="mono">{Math.round(character.dotResist * 100)}%</strong>
            </div>
          </div>
          <p className="fineprint">
            Three villager rules: strength is damage, vitality is survival, and perception finds the opening everyone
            else misses.
          </p>
        </Panel>

        <Panel title="Origin & fate" kicker="rolled at creation">
          <div className="fate-grid">
            <div className="fate-card">
              <span className="kicker">species trait</span>
              <strong>{character.trait.name}</strong>
              <p>{character.trait.description}</p>
            </div>
            <div className="fate-card">
              <span className="kicker">talent</span>
              <strong>{character.talent.name}</strong>
              <p>{character.talent.description}</p>
            </div>
            <div className="fate-card">
              <span className="kicker">physique</span>
              <strong>{character.physique.name}</strong>
              <p>{character.physique.description}</p>
            </div>
            <div className="fate-card">
              <span className="kicker">bloodline</span>
              <strong>{character.bloodline.name}</strong>
              <p>{character.bloodline.description}</p>
            </div>
          </div>
          <p className="fineprint mt">
            From {character.originName}. Hidden potential exists and is not shown — the Oracle in the Crossroads will
            speak of it.
          </p>
        </Panel>

        <Panel title="Professions" kicker="work outside of war">
          <div className="stat-list">
            {Object.entries(character.professions).map(([key, value]) => (
              <div key={key}>
                <span>{key}</span>
                <strong className="mono">
                  rank {Math.floor(value / 10)} · {value} points
                </strong>
              </div>
            ))}
            {Object.keys(character.professions).length === 0 && <Empty>No trade practised yet.</Empty>}
          </div>
          <div className="button-row">
            <button className="btn small" onClick={() => navigate('map')}>
              Find materials
            </button>
            <button className="btn small ghost" onClick={() => navigate('inventory')}>
              Craft & salvage
            </button>
          </div>
        </Panel>

        <Panel title="Faction" kicker={faction ? `${faction.name} · ${faction.rankName}` : 'unaffiliated'}>
          {faction ? (
            <>
              <div className="faction-line">
                <Chip color={faction.color}>{faction.alignment}</Chip>
                <span className="mono">{faction.reputation} reputation</span>
              </div>
              <p className="fineprint">{faction.description}</p>
              {faction.nextRank ? (
                <>
                  <Bar
                    value={faction.reputation}
                    max={faction.nextRank.rep}
                    color={faction.color}
                    label={`Next: ${faction.nextRank.name}`}
                  />
                  <p className="fineprint">{faction.nextRank.rep - faction.reputation} reputation to go.</p>
                </>
              ) : (
                <p className="fineprint">Highest rank achieved.</p>
              )}
            </>
          ) : (
            <>
              <p className="fineprint">
                You answer to nobody, which is convenient and lonely. Eight factions will take you at level 3.
              </p>
              <button className="btn small" onClick={() => navigate('factions')}>
                Browse factions
              </button>
            </>
          )}
        </Panel>

        <Panel title="Titles" kicker={`${character.titles.length} earned`}>
          {character.titles.length === 0 ? (
            <Empty>None yet. The multiverse is stingy with epithets until you do something.</Empty>
          ) : (
            <div className="chips">
              {character.titles.map((title) => (
                <Chip key={title} color="var(--gold)">
                  <Glyph name="light" size={12} /> {title}
                </Chip>
              ))}
            </div>
          )}
        </Panel>
        <Panel
          title="Look"
          kicker="cosmetics change nothing but the view"
          actions={
            <button className="btn tiny" onClick={() => navigate('cosmetics')}>
              Wardrobe
            </button>
          }
        >
          {state.cosmetics.equipped.length === 0 ? (
            <Empty>Nothing worn. The wardrobe sells outfits, mounts, auras and frames.</Empty>
          ) : (
            <div className="chips">
              {state.cosmetics.equipped.map((item) => (
                <Chip key={item.slot} color={item.colors[0]}>
                  {item.name}
                </Chip>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
