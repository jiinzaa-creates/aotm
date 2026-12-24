import { useMemo } from 'react';
import type { PanelProps } from '../game-types.ts';
import {
  Bar,
  Chip,
  Empty,
  FilterChips,
  Group,
  Panel,
  RARITY_ORDER,
  RarityChip,
  SearchInput,
  Segmented,
  Sigil,
  SortSelect,
  Toolbar,
  makeMatcher,
  useCollapse,
  useCounts,
  useUiPref,
} from '../ui.tsx';
import { ELEMENT_COLORS, Glyph, RARITY_COLORS, TREE_COLORS } from '../glyphs.tsx';
import './Abilities.css';
import type { AbilityView, TrainerOffer } from '../types.ts';

const TREE_LABELS: Record<string, string> = {
  martial: 'Martial Arts',
  ki: 'Ki & Chakra',
  arcane: 'Arcane Magic',
  cursed: 'Cursed & Soul',
  divine: 'Divine & Cosmic',
  tech: 'Technology',
};
const TREES = Object.keys(TREE_LABELS);

const SORTS = [
  { id: 'power', label: 'Power' },
  { id: 'mastery', label: 'Mastery' },
  { id: 'rarity', label: 'Rarity' },
  { id: 'cooldown', label: 'Cooldown' },
  { id: 'name', label: 'Name' },
] as const;
type SortId = (typeof SORTS)[number]['id'];

const GROUP_MODES = [
  { id: 'tree', label: 'By tree' },
  { id: 'flat', label: 'One list' },
] as const;
type GroupMode = (typeof GROUP_MODES)[number]['id'];

const OFFER_FILTERS = [
  { id: 'all', label: 'All offers' },
  { id: 'learnable', label: 'Learnable' },
  { id: 'locked', label: 'Locked' },
  { id: 'known', label: 'Known' },
] as const;
type OfferFilter = (typeof OFFER_FILTERS)[number]['id'];

const RARITY_RANK: Record<string, number> = Object.fromEntries(RARITY_ORDER.map((id, index) => [id, index]));

function compareBy(sort: SortId): (a: AbilityView, b: AbilityView) => number {
  if (sort === 'power') return (a, b) => b.power - a.power || a.name.localeCompare(b.name);
  if (sort === 'mastery') return (a, b) => b.mastery - a.mastery || a.name.localeCompare(b.name);
  if (sort === 'rarity')
    return (a, b) => (RARITY_RANK[b.rarity] ?? -1) - (RARITY_RANK[a.rarity] ?? -1) || a.name.localeCompare(b.name);
  if (sort === 'cooldown') return (a, b) => a.cooldown - b.cooldown || a.name.localeCompare(b.name);
  return (a, b) => a.name.localeCompare(b.name);
}

function costLine(cost: { energy?: number; stamina?: number }): string {
  const parts: string[] = [];
  if (cost.energy) parts.push(`${cost.energy} energy`);
  if (cost.stamina) parts.push(`${cost.stamina} stamina`);
  return parts.length ? parts.join(' + ') : 'no cost';
}

function AbilityCard({ ability }: { ability: AbilityView }) {
  const treeColor = TREE_COLORS[ability.tree] ?? 'var(--accent)';
  const masteryMax = Math.max(10, ability.mastery);
  return (
    <article className="ability-card" style={{ borderColor: `${treeColor}44` }}>
      <div className="ability-card-head">
        <Sigil icon={ability.icon} size={44} color={treeColor} />
        <div>
          <h3>{ability.name}</h3>
          <p className="fineprint">
            {TREE_LABELS[ability.tree] ?? ability.tree} · {ability.category}
          </p>
        </div>
        <div className="ability-tags">
          <RarityChip rarity={ability.rarity} />
          <Chip color={ELEMENT_COLORS[ability.element]}>{ability.element}</Chip>
        </div>
      </div>
      <p className="ability-desc">{ability.description}</p>
      <div className="ability-stats">
        <span>
          <strong className="mono">{ability.power > 0 ? ability.power : '—'}</strong> power
        </span>
        <span>
          <strong className="mono">{costLine(ability.cost)}</strong>
        </span>
        <span>
          <strong className="mono">{ability.cooldown || '—'}</strong> rounds cooldown
        </span>
        {ability.ready ? (
          <Chip color="var(--good)">ready</Chip>
        ) : (
          <Chip color="var(--danger)">
            cooling · {ability.cooldownLeft} {ability.cooldownLeft === 1 ? 'round' : 'rounds'} left
          </Chip>
        )}
      </div>
      <Bar
        value={ability.mastery}
        max={masteryMax}
        color={treeColor}
        label="Mastery"
        thin
        right={`${ability.mastery} / ${masteryMax}`}
      />
    </article>
  );
}

function OfferRow({
  offer,
  gold,
  skillPoints,
  affinity,
  busy,
  onLearn,
}: {
  offer: TrainerOffer;
  gold: number;
  skillPoints: number;
  affinity: string;
  busy: boolean;
  onLearn: (pay: 'gold' | 'skill' | 'form') => void;
}) {
  const shortfall = Math.max(0, offer.cost - gold);
  const affordable = shortfall === 0;
  const canSpendPoint = skillPoints > 0;
  return (
    <div className={`offer ${offer.known ? 'known' : offer.locked ? 'locked' : ''}`}>
      <div className="offer-head">
        <strong style={{ color: TREE_COLORS[offer.tree] ?? 'var(--accent)' }}>{offer.name}</strong>
        <span className="offer-tags">
          <RarityChip rarity={offer.rarity} />
          <span className="fineprint">
            {TREE_LABELS[offer.tree] ?? offer.tree} · level {offer.minLevel}
          </span>
          {offer.tree === affinity && <Chip color={TREE_COLORS[offer.tree]}>your affinity</Chip>}
        </span>
      </div>
      <p className="fineprint">{offer.description}</p>
      {offer.form && !offer.known && (
        <ul className="form-requirements" aria-label="Form requirements">
          <li className={offer.form.questMet ? 'met' : 'unmet'}>
            {offer.form.questMet ? 'Met' : 'Missing'}: claim “{offer.form.questName}”
          </li>
          <li className={offer.form.bossMet ? 'met' : 'unmet'}>
            {offer.form.bossMet ? 'Met' : 'Missing'}: defeat {offer.form.bossName}
          </li>
          <li className={offer.form.itemMet ? 'met' : 'unmet'}>
            {offer.form.itemMet ? 'Met' : 'Missing'}: {offer.form.itemQty} × {offer.form.itemName} (you have{' '}
            {offer.form.itemUnkept} unmarked)
          </li>
        </ul>
      )}
      <div className="offer-foot">
        {offer.known ? (
          <Chip color="var(--good)">known · mastery {offer.mastery}</Chip>
        ) : offer.form ? (
          <>
            <button
              className="btn small"
              disabled={busy || !offer.form.ready || Boolean(offer.locked)}
              onClick={() => onLearn('form')}
            >
              {offer.form.ready && !offer.locked ? 'Unlock form' : 'Requirements not met'}
            </button>
            {offer.locked && (
              <span className="offer-lock">
                <Chip color="var(--muted)">{offer.locked}</Chip>
              </span>
            )}
          </>
        ) : offer.locked ? (
          <span className="offer-lock">
            <Chip color="var(--muted)">{offer.locked}</Chip>
          </span>
        ) : (
          <>
            <button className="btn small" disabled={busy || !affordable} onClick={() => onLearn('gold')}>
              Learn · {offer.cost} gold
            </button>
            {canSpendPoint && (
              <button
                className="btn small ghost"
                disabled={busy}
                title="Spend one skill point instead of gold"
                onClick={() => onLearn('skill')}
              >
                Learn · 1 skill point
              </button>
            )}
          </>
        )}
        {!offer.known && !offer.locked && !offer.form && !affordable && !canSpendPoint && (
          <Chip color="var(--danger)">need {shortfall.toLocaleString()} more gold</Chip>
        )}
        <span className="fineprint">{offer.trainer}</span>
      </div>
    </div>
  );
}

export default function AbilitiesPanel({ game, navigate }: PanelProps) {
  const state = game.state!;
  const [search, setSearch] = useUiPref('abilities.search', '');
  const [tree, setTree] = useUiPref<string>('abilities.tree', 'all');
  const [sort, setSort] = useUiPref<SortId>('abilities.sort', 'power');
  const [groupMode, setGroupMode] = useUiPref<GroupMode>('abilities.group', 'tree');
  const [offerFilter, setOfferFilter] = useUiPref<OfferFilter>('abilities.offers', 'all');
  const groups = useCollapse('abilities.known', {});

  const known = state.abilities.known;
  const trainers = state.abilities.trainers;
  const affinity = state.character.affinity;
  const gold = state.character.gold;
  const skillPoints = state.character.skillPoints;
  const treeCounts = useCounts(known, (ability) => [ability.tree]);

  const filtered = useMemo(() => {
    const match = makeMatcher(search);
    return [...known]
      .filter(
        (ability) =>
          (tree === 'all' || ability.tree === tree) &&
          match(ability.name, ability.category, ability.rarity, ability.element, ability.description),
      )
      .sort(compareBy(sort));
  }, [known, search, tree, sort]);

  const treeOptions = [
    { id: 'all', label: 'All trees', count: known.length },
    ...TREES.map((key) => ({ id: key, label: TREE_LABELS[key], count: treeCounts[key] ?? 0 })),
  ];

  const sections =
    groupMode === 'flat'
      ? [{ id: 'flat', label: 'All arts', rows: filtered }]
      : TREES.map((key) => ({ id: key, label: TREE_LABELS[key], rows: filtered.filter((a) => a.tree === key) })).filter(
          (section) => section.rows.length > 0,
        );

  const knownAll = trainers.length > 0 && trainers.every((offer) => offer.known);
  // Offers start folded once nothing is left to learn here.
  const offerGroups = useCollapse('abilities.offers', { offers: !knownAll });
  const offerCounts = {
    all: trainers.length,
    learnable: trainers.filter((o) => !o.known && !o.locked).length,
    locked: trainers.filter((o) => !o.known && Boolean(o.locked)).length,
    known: trainers.filter((o) => o.known).length,
  };
  const offers = useMemo(() => {
    const match = makeMatcher(search);
    return [...trainers]
      .filter((offer) => {
        if (offerFilter === 'learnable' && (offer.known || offer.locked)) return false;
        if (offerFilter === 'locked' && (offer.known || !offer.locked)) return false;
        if (offerFilter === 'known' && !offer.known) return false;
        return match(offer.name, offer.trainer, offer.tree, offer.description, offer.rarity);
      })
      .sort((a, b) => a.minLevel - b.minLevel || a.cost - b.cost || a.name.localeCompare(b.name));
  }, [trainers, offerFilter, search]);

  const trainersHere = [...new Set(trainers.map((offer) => offer.trainer))];
  const offersOpen = offerGroups.isOpen('offers');

  return (
    <div className="abilities-panel">
      <header className="panel-headline">
        <div>
          <p className="kicker">the arts you carry</p>
          <h1 className="display">Abilities</h1>
          <p className="lede">
            {known.length} techniques known · mastery rises with use. Species affinity discounts training in one tree by
            25%; your affinity is <strong style={{ color: TREE_COLORS[affinity] }}>{affinity}</strong>.
          </p>
        </div>
      </header>

      <Panel title="Known arts" kicker={`${filtered.length} of ${known.length} shown`}>
        <Toolbar right={<SortSelect value={sort} onChange={setSort} options={SORTS} label="Sort" />}>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="search arts, elements, categories"
            label="Search arts and trainers"
          />
          <Segmented value={groupMode} onChange={setGroupMode} options={GROUP_MODES} label="Grouping" />
        </Toolbar>

        <div className="ui-toolbar">
          <FilterChips value={tree} onChange={setTree} options={treeOptions} label="Filter by tree" />
        </div>

        {filtered.length === 0 ? (
          <Empty
            action={
              <button
                className="btn small ghost"
                onClick={() => {
                  setSearch('');
                  setTree('all');
                }}
              >
                Clear filters
              </button>
            }
          >
            {known.length === 0
              ? 'No techniques yet. Trainers teach, quests grant, and manuals reveal.'
              : 'No art matches this search and tree. Clear the filters to see every art you carry.'}
          </Empty>
        ) : (
          sections.map((section) => (
            <Group
              key={section.id}
              label={section.label}
              count={section.rows.length}
              open={groupMode === 'flat' ? true : groups.isOpen(section.id)}
              onToggle={() => groups.toggle(section.id)}
            >
              <div className="ability-cards">
                {section.rows.map((ability) => (
                  <AbilityCard key={ability.id} ability={ability} />
                ))}
              </div>
            </Group>
          ))
        )}
      </Panel>

      <Panel
        title="Trainers here"
        kicker={trainersHere.length ? trainersHere.join(' · ') : 'no instructors at this location'}
      >
        {trainers.length === 0 ? (
          <Empty
            action={
              <button className="btn small" onClick={() => navigate('map')}>
                Open World Map
              </button>
            }
          >
            The Hall of Instructors in the Crossroads teaches every tree. Take the Return Door to the Crossroads and
            walk there from Nexus Plaza. Faction trainers and hidden masters teach the rest.
          </Empty>
        ) : (
          <>
            <Toolbar
              right={
                <button
                  className="btn small ghost"
                  onClick={() => offerGroups.toggle('offers')}
                  aria-expanded={offersOpen}
                >
                  {offersOpen ? 'Collapse offers' : `Show ${offers.length} offer(s)`}
                </button>
              }
            >
              <FilterChips
                value={offerFilter}
                onChange={setOfferFilter}
                options={OFFER_FILTERS.map((option) => ({
                  ...option,
                  count: offerCounts[option.id],
                }))}
                label="Filter trainer offers"
              />
            </Toolbar>

            {offers.length === 0 ? (
              <Empty
                action={
                  <button
                    className="btn small ghost"
                    onClick={() => {
                      setOfferFilter('all');
                      setSearch('');
                    }}
                  >
                    Clear filters
                  </button>
                }
              >
                No offer matches this filter. Choose All offers to see everything these trainers teach.
              </Empty>
            ) : offersOpen ? (
              <div className="trainer-list">
                {offers.map((offer) => (
                  <OfferRow
                    key={offer.abilityId}
                    offer={offer}
                    gold={gold}
                    skillPoints={skillPoints}
                    affinity={affinity}
                    busy={game.busy}
                    onLearn={(pay) => game.act('/api/abilities/learn', { abilityId: offer.abilityId, pay })}
                  />
                ))}
              </div>
            ) : (
              <Empty>Offers are folded. Show offers to compare prices and levels.</Empty>
            )}
            <p className="fineprint mt">
              Learn prices come from the server. Your affinity tree costs 25% less where the trainer applies the
              discount. A skill point learns an art for no gold, and an unspent free learn from the Seasoned achievement
              is used first because it cannot be saved.
            </p>
            <p className="fineprint">
              Transformation forms are earned, never bought with gold or skill points. Meet the listed quest, boss and
              resource requirements; the unmarked resource is consumed once on unlock. An active form lasts its stated
              rounds, drains no health or energy per round, and only one form can be active at a time.
            </p>
          </>
        )}
      </Panel>

      <Panel title="How mastery works" kicker="rules of the road" className="span-2">
        <div className="rules-grid">
          <div>
            <h4>Mastery</h4>
            <p>
              Every use in combat counts. Mastery 10 adds 40% effectiveness to an art's damage and healing there.
              Nothing is bought.
            </p>
          </div>
          <div>
            <h4>Costs</h4>
            <p>
              Energy regenerates in combat; stamina governs heavy, evade and flee. An art can cost both, and the card
              shows the full price.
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
              <Glyph name="aura" size={12} /> {TREE_LABELS[key] ?? key}
            </Chip>
          ))}
          {RARITY_ORDER.map((key) => (
            <RarityChip key={key} rarity={key} />
          ))}
        </div>
        <p className="fineprint mt">
          Element colours: {Object.keys(ELEMENT_COLORS).length} elements, each with its own chip. Rarity colours:{' '}
          {Object.keys(RARITY_COLORS).length} rarities, each named as well as coloured.
        </p>
      </Panel>
    </div>
  );
}
