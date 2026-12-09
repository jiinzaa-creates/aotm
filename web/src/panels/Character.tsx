import type { PanelProps } from '../game-types.ts';
import { ATTR_LABELS } from '../game-types.ts';
import { Bar, Chip, Empty, Panel, Sigil } from '../ui.tsx';
import { Glyph, TREE_COLORS } from '../glyphs.tsx';

export default function CharacterPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const character = state.character;
  const faction = character.faction;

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
          <div className="attr-grid">
            {Object.entries(character.attrs).map(([key, value]) => (
              <div key={key} className="attr-tile">
                <span className="attr-abbr mono">{key.toUpperCase()}</span>
                <strong className="mono">{value}</strong>
                <span className="attr-name">{ATTR_LABELS[key] ?? key}</span>
                <button
                  className="btn tiny"
                  disabled={game.busy || character.attributePoints < 1}
                  onClick={() => game.act('/api/character/allocate', { attr: key, amount: 1 })}
                  title={character.attributePoints > 0 ? `Add 1 ${ATTR_LABELS[key]}` : 'No points available'}
                >
                  +
                </button>
              </div>
            ))}
          </div>
          {character.attributePoints === 0 && (
            <p className="fineprint">Earn more by levelling; every kill counts toward it.</p>
          )}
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
