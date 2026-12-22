import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameApi } from '../useGame.ts';
import type { AbilityView, CombatRewards, CombatView } from '../types.ts';
import { Bar, Chip, Empty, Group, Segmented, Sigil, useBooleanPref, useCollapse, useUiPref } from '../ui.tsx';
import { Glyph, ELEMENT_COLORS, TREE_COLORS } from '../glyphs.tsx';
import { playCue } from '../sound.ts';
import { appliedDamageNumbers } from '../combat-motion.ts';
import { actionForKey, isTypingTarget, keyAllowed } from '../keys.ts';
import './gameplay.css';

const TREE_LABELS: Record<string, string> = {
  martial: 'Martial arts',
  ki: 'Ki & chakra',
  arcane: 'Arcane magic',
  cursed: 'Cursed & soul',
  divine: 'Divine & cosmic',
  tech: 'Technology',
};
const TREE_ORDER = ['martial', 'ki', 'arcane', 'cursed', 'divine', 'tech'];

/** Both resources are shown when an art charges both, never glued together. */
function costText(cost: { energy?: number; stamina?: number }): string {
  return [cost.energy ? `${cost.energy} energy` : '', cost.stamina ? `${cost.stamina} stamina` : '']
    .filter(Boolean)
    .join(' + ');
}

interface FloatFx {
  id: number;
  target: 'player' | 'enemy';
  amount: number;
  kind: string;
  offset: number;
}

let fxSeq = 1;

/** What the victory screen needs to offer the same fight again. */
export interface CombatFightInfo {
  kind: string;
  enemyId: string;
  enemyName: string;
  locationId: string;
}

export default function CombatStage({
  game,
  onFinished,
}: {
  game: GameApi;
  onFinished: (outcome: string, rewards: CombatRewards | null, fight: CombatFightInfo) => void;
}) {
  const state = game.state!;
  const encounter = state.encounter as CombatView;
  const [fx, setFx] = useState<FloatFx[]>([]);
  const [tab, setTab] = useUiPref<'abilities' | 'items'>('combat.tab', 'abilities');
  const [expanded, setExpanded] = useUiPref<string[]>('combat.expanded', []);
  const arts = useCollapse('combat.trees', {
    martial: true,
    ki: true,
    arcane: true,
    cursed: true,
    divine: true,
    tech: true,
  });
  const logRef = useRef<HTMLDivElement>(null);
  const lastAction = useRef<{ action: string; extra: Record<string, unknown> } | null>(null);
  // Off at the start of every fight, by design: a loop that attacks for you is
  // never in charge after the fight it was switched on for ends.
  const [auto, setAuto] = useState(false);
  const [autoBelow] = useUiPref<number>('combat.autoBelow', 30);
  // One switch silences every single-character shortcut in the game.
  const [singleKeys] = useBooleanPref('settings.singleKeys', true);

  const toggleDetail = (id: string) =>
    setExpanded((prev) => (prev.includes(id) ? prev.filter((entry) => entry !== id) : [...prev, id]));

  // Ready arts first inside every tree, so the next usable button is on top.
  const treeGroups = useMemo(() => {
    const byTree = new Map<string, AbilityView[]>();
    for (const ability of state.abilities.known) {
      const list = byTree.get(ability.tree) ?? [];
      list.push(ability);
      byTree.set(ability.tree, list);
    }
    return [...byTree.entries()]
      .sort(([a], [b]) => {
        const ai = TREE_ORDER.indexOf(a);
        const bi = TREE_ORDER.indexOf(b);
        return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
      })
      .map(([tree, abilities]) => ({
        tree,
        abilities: [...abilities].sort(
          (a, b) =>
            Number(b.ready) - Number(a.ready) || a.cooldownLeft - b.cooldownLeft || a.name.localeCompare(b.name),
        ),
      }));
  }, [state.abilities.known]);

  const fire = useCallback(
    async (action: string, extra: Record<string, unknown> = {}, remember = true) => {
      if (remember) lastAction.current = { action, extra };
      const res = await game.act('/api/combat/action', { action, ...extra });
      if (!res) return;
      const damage = appliedDamageNumbers(
        (res.damage as { target: 'player' | 'enemy'; amount: number; kind: string }[] | undefined) ?? [],
      );
      if (damage.length) {
        const next = damage.map((d) => ({ id: fxSeq++, ...d, offset: Math.round((Math.random() - 0.5) * 70) }));
        setFx((prev) => [...prev, ...next]);
        window.setTimeout(() => {
          setFx((prev) => prev.filter((item) => !next.some((n) => n.id === item.id)));
        }, 1100);
      }
      const playerHurt = damage.some((d) => d.target === 'player');
      const enemyHit = damage.some((d) => d.target === 'enemy');
      const crit = damage.some((d) => d.target === 'enemy' && String(d.kind ?? '').toLowerCase().includes('crit'));
      if (playerHurt) playCue('combat.hurt');
      if (crit) playCue('combat.crit');
      else if (enemyHit) playCue('combat.hit');
      if (res.outcome && res.outcome !== 'ongoing') {
        if (res.outcome === 'victory') playCue('combat.victory');
        if (res.outcome === 'defeat') playCue('combat.defeat');
        setAuto(false);
        onFinished(String(res.outcome), (res.rewards as CombatRewards | null) ?? null, {
          kind: encounter.kind,
          enemyId: encounter.enemy.contentId,
          enemyName: encounter.enemy.name,
          locationId: state.location.id,
        });
      }
      requestAnimationFrame(() => {
        if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
      });
    },
    [encounter.enemy.contentId, encounter.enemy.name, encounter.kind, game, onFinished, setAuto, state.location.id],
  );

  // Auto-attack is a client loop of ordinary attack actions: the server still
  // resolves every round and the enemy still answers. It stops on victory,
  // defeat, switching it off, or falling below the chosen health percentage.
  useEffect(() => {
    if (!auto) return;
    const pct = (encounter.player.hp / Math.max(1, encounter.player.maxHp)) * 100;
    if (pct < autoBelow) {
      setAuto(false);
      game.toast(`Auto-attack stopped at ${Math.round(pct)}% health.`, 'bad');
      return;
    }
    if (game.busy) return;
    const timer = window.setTimeout(() => void fire('attack', {}, false), 700);
    return () => window.clearTimeout(timer);
  }, [auto, autoBelow, encounter.player.hp, encounter.player.maxHp, encounter.round, game, fire, setAuto]);

  // The keys come from the shared registry, so the help overlay and Settings list
  // exactly what fires here. Holding a key down repeats the event, and the busy
  // guard plus the repeat check mean a held key never outruns a click.
  useEffect(() => {
    if (!singleKeys) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || !keyAllowed(event.key, singleKeys)) return;
      const action = actionForKey('combat', event.key);
      if (!action) return;
      if (action === 'repeat') {
        if (!lastAction.current || game.busy) return;
        event.preventDefault();
        void fire(lastAction.current.action, lastAction.current.extra);
        return;
      }
      if (game.busy) return;
      event.preventDefault();
      void fire(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fire, game.busy, singleKeys]);

  const enemy = encounter.enemy;
  const player = encounter.player;
  const activeForm = state.character.activeForm;
  const telegraph = enemy.telegraph;

  return (
    <div className={`combat ${enemy.isBoss ? 'boss-fight' : ''}`}>
      <div className="combat-arena">
        <div className="combat-enemy">
          <div className="enemy-sigil-wrap">
            <span className="orbit-ring one" />
            <span className="orbit-ring two" />
            <Sigil
              icon={enemy.icon}
              size={104}
              color={enemy.isBoss ? 'var(--danger)' : 'var(--accent)'}
              className="pulse"
            />
            {fx
              .filter((f) => f.target === 'enemy')
              .map((f) => (
                <span key={f.id} className={`float-num ${f.kind}`} style={{ left: `calc(50% + ${f.offset}px)` }}>
                  {f.kind === 'heal' ? '+' : ''}
                  {f.amount.toLocaleString()}
                </span>
              ))}
          </div>
          <div className="enemy-title">
            <p className="kicker">
              {enemy.isBoss ? 'boss' : enemy.archetype} · level {enemy.level}{' '}
              {enemy.phaseName ? `· ${enemy.phaseName}` : ''}
            </p>
            <h2>{enemy.name}</h2>
            {encounter.raid && (
              <div className="chips">
                <Chip color="var(--gold)">{encounter.raid.name}</Chip>
                <Chip color="#ff9ec4">{encounter.raid.partySize}-player raid</Chip>
                <Chip color="var(--ink-3)">{encounter.raid.mechanics.length} scripted mechanics</Chip>
              </div>
            )}
            <Bar value={enemy.hp} max={enemy.maxHp} color="var(--danger)" label="Enemy health" />
            <div className="chips">
              {enemy.weak.map((element) => (
                <Chip key={`w-${element}`} color={ELEMENT_COLORS[element]}>
                  weak: {element}
                </Chip>
              ))}
              {enemy.resist.map((element) => (
                <Chip key={`r-${element}`} color="var(--muted)">
                  resists: {element}
                </Chip>
              ))}
              {enemy.statuses.map((status) => (
                <Chip key={status.id} color="#ff9ec4" title={status.description}>
                  {status.name} ×{status.stacks}
                </Chip>
              ))}
            </div>
          </div>
        </div>

        {telegraph && (
          <div className="telegraph">
            <Glyph name="eye" size={18} />
            <span>
              <strong>Incoming:</strong> {telegraph} — guard or evade this round.
            </span>
          </div>
        )}

        {encounter.worldBoss && (
          <div className="wb-mini">
            <span className="kicker">world boss health (shared)</span>
            <Bar value={encounter.worldBoss.hp} max={encounter.worldBoss.maxHp} color="var(--danger)" thin />
          </div>
        )}

        {encounter.shared && encounter.shared.length > 0 && (
          <div className="wb-mini">
            <div className="row-between">
              <span className="kicker">fighting with your party</span>
              {/* Leaving is a party action, and the rest of the rail is sealed
                  during a fight, so the way out has to live in the fight. */}
              <button
                className="btn tiny ghost"
                disabled={game.busy}
                title="As leader, leaving disbands the party."
                onClick={async () => {
                  if (
                    !window.confirm(
                      'Leave the party now? You step out of the shared fight and lose your place in any loot vote already open. If you lead the party, it disbands for every member.',
                    )
                  )
                    return;
                  const res = await game.act('/api/party/leave', {});
                  if (res) await game.refresh();
                }}
              >
                Leave party
              </button>
            </div>
            <div className="chips">
              {encounter.shared.map((fighter) => (
                <Chip key={fighter.name} color="var(--accent)">
                  {fighter.name} · {fighter.damage.toLocaleString()} dmg
                </Chip>
              ))}
            </div>
          </div>
        )}

        <div className="combat-player">
          <span className="kicker">you · round {encounter.round}</span>
          {activeForm && (
            <p className="form-active-banner" role="status">
              <Glyph name={activeForm.icon} size={20} />
              <span>
                <strong>{activeForm.name} form</strong> · {activeForm.effect} · {activeForm.remaining} round
                {activeForm.remaining === 1 ? '' : 's'} left
              </span>
            </p>
          )}
          <div className="player-bars">
            <div className="bar-with-fx">
              <Bar value={player.hp} max={player.maxHp} color="var(--hp)" label="Health" />
              {fx
                .filter((f) => f.target === 'player')
                .map((f) => (
                  <span
                    key={f.id}
                    className={`float-num ${f.kind} player`}
                    style={{ left: `calc(50% + ${f.offset}px)` }}
                  >
                    {f.kind === 'heal' ? '+' : '−'}
                    {f.amount.toLocaleString()}
                  </span>
                ))}
            </div>
            <Bar value={player.energy} max={player.maxEnergy} color="var(--energy)" label="Energy" />
            <Bar value={player.stamina} max={player.maxStamina} color="var(--stamina)" label="Stamina" />
          </div>
          <div className="chips">
            {player.guarding && <Chip color="var(--good)">guarding</Chip>}
            {player.evading && <Chip color="#6ee7ff">evading</Chip>}
            {player.statuses.map((status) => (
              <Chip key={status.id} color="#ff9ec4" title={status.description}>
                {status.name} ×{status.stacks}
              </Chip>
            ))}
          </div>
        </div>
      </div>

      <div className="combat-controls">
        <div className="combat-basic">
          <button className="btn primary" disabled={game.busy} onClick={() => fire('attack')}>
            Attack
            <small>free · reliable</small>
          </button>
          <button className="btn" disabled={game.busy || player.stamina < 12} onClick={() => fire('heavy')}>
            Heavy
            <small>12 stamina · 1.55× · less accurate</small>
          </button>
          <button className="btn" disabled={game.busy} onClick={() => fire('guard')}>
            Guard
            <small>−55% damage taken · +energy</small>
          </button>
          <button className="btn" disabled={game.busy || player.stamina < 6} onClick={() => fire('evade')}>
            Evade
            <small>6 stamina · +50% evasion</small>
          </button>
          {encounter.kind === 'wild' && (
            <button className="btn ghost" disabled={game.busy || player.stamina < 12} onClick={() => fire('flee')}>
              Flee
              <small>12 stamina · may fail</small>
            </button>
          )}
          <button
            className="btn ghost"
            disabled={game.busy || !lastAction.current}
            onClick={() => lastAction.current && fire(lastAction.current.action, lastAction.current.extra)}
            title="Repeat the last action (R)"
          >
            Repeat
            <small>R · last action</small>
          </button>
          <button
            className={`btn ${auto ? 'primary' : 'ghost'}`}
            aria-pressed={auto}
            onClick={() => setAuto(!auto)}
            title={`Basic attack every round until off, victory, defeat or below ${autoBelow}% health`}
          >
            {auto ? 'Auto on' : 'Auto'}
            <small>stop below {autoBelow}% · basic attack</small>
          </button>
        </div>

        <div className="combat-switch">
          <Segmented
            label="Combat actions"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'abilities', label: 'Arts', count: state.abilities.known.length },
              { id: 'items', label: 'Draughts', count: state.consumables.length },
            ]}
          />
          {tab === 'abilities' && <span className="fineprint">Ready arts come first. Press i for the full text.</span>}
        </div>

        {tab === 'abilities' ? (
          <div className="combat-arts">
            {state.abilities.known.length === 0 && <Empty>You know no arts. Train at the Hall of Instructors.</Empty>}
            {treeGroups.map((group) => (
              <Group
                key={group.tree}
                label={TREE_LABELS[group.tree] ?? group.tree}
                count={group.abilities.length}
                open={arts.isOpen(group.tree)}
                onToggle={() => arts.toggle(group.tree)}
              >
                <div className="ability-grid">
                  {group.abilities.map((ability) => {
                    const open = expanded.includes(ability.id);
                    const cost = costText(ability.cost);
                    return (
                      <div key={ability.id} className="ability-cell">
                        <button
                          className={`ability-btn ${ability.ready ? '' : 'cooling'}`}
                          style={{ borderColor: `${TREE_COLORS[ability.tree] ?? '#8fb4ff'}55` }}
                          disabled={game.busy || !ability.ready}
                          onClick={() => fire('ability', { abilityId: ability.id })}
                          title={cost ? `${ability.name} · ${cost}` : ability.name}
                        >
                          <span className="ability-icon" style={{ color: TREE_COLORS[ability.tree] ?? '#8fb4ff' }}>
                            <Glyph name={ability.icon} size={20} />
                          </span>
                          <span className="ability-meta">
                            <strong>{ability.name}</strong>
                            <small>
                              {cost}
                              {ability.cooldown ? ` · cd ${ability.cooldown}` : ''}
                              {ability.mastery ? ` · mastery ${ability.mastery}` : ''}
                            </small>
                          </span>
                          {!ability.ready && <span className="cooldown-badge">{ability.cooldownLeft}</span>}
                        </button>
                        <button
                          type="button"
                          className="ability-info"
                          aria-expanded={open}
                          aria-label={`Details for ${ability.name}`}
                          onClick={() => toggleDetail(ability.id)}
                        >
                          {open ? '–' : 'i'}
                        </button>
                        {open && (
                          <div className="ability-detail">
                            <p>{ability.description}</p>
                            <p className="fineprint">
                              {cost || 'no resource cost'}
                              {ability.cooldown ? ` · cooldown ${ability.cooldown}` : ''} · mastery {ability.mastery}/10
                              · {ability.element}
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Group>
            ))}
          </div>
        ) : (
          <div className="ability-grid">
            {state.consumables.length === 0 && <Empty>No draughts left. You will have to be good at this.</Empty>}
            {state.consumables.map((item) => {
              const effect = item.effect ?? {};
              const canHeal = Boolean(effect.heal) && player.hp < player.maxHp;
              const canEnergy = Boolean(effect.energy) && player.energy < player.maxEnergy;
              const canStamina = Boolean(effect.stamina) && player.stamina < player.maxStamina;
              const canCure = Boolean(effect.cure) && player.statuses.some((status) => status.kind !== 'buff');
              const usable = canHeal || canEnergy || canStamina || canCure || Boolean(effect.xp);
              const notes: string[] = [];
              if (effect.heal) {
                notes.push(
                  canHeal
                    ? `heals ${effect.heal} · ${Math.ceil((player.maxHp - player.hp) / effect.heal)} to full`
                    : 'at full health',
                );
              }
              if (effect.energy) {
                notes.push(
                  canEnergy
                    ? `+${effect.energy} energy · ${Math.ceil((player.maxEnergy - player.energy) / effect.energy)} to full`
                    : 'energy is full',
                );
              }
              if (effect.stamina) {
                notes.push(
                  canStamina
                    ? `+${effect.stamina} stamina · ${Math.ceil((player.maxStamina - player.stamina) / effect.stamina)} to full`
                    : 'stamina is full',
                );
              }
              if (effect.cure) notes.push(canCure ? 'clears every affliction' : 'nothing to clear');
              if (effect.xp) notes.push(`+${effect.xp} XP`);
              return (
                <button
                  key={item.id}
                  className="ability-btn"
                  disabled={game.busy || !usable}
                  title={usable ? item.name : `Cannot use: ${notes.join(' · ')}`}
                  onClick={() => fire('item', { itemId: item.id })}
                >
                  <span className="ability-icon">
                    <Glyph name="potion" size={20} />
                  </span>
                  <span className="ability-meta">
                    <strong>
                      {item.name} ×{item.qty}
                    </strong>
                    <small>{notes.join(' · ') || 'no effect'}</small>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="combat-log" ref={logRef} aria-live="polite" aria-label="Combat log">
        <div className="combat-log-head">
          <p className="kicker">
            {encounter.logTotal && encounter.logTotal > encounter.log.length
              ? `combat log · showing the last ${encounter.log.length} of ${encounter.logTotal} lines`
              : `combat log · ${encounter.log.length} lines`}
          </p>
          <button
            className="btn tiny ghost"
            onClick={() => logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' })}
          >
            Newest
          </button>
        </div>
        {encounter.log.map((line, index) => (
          <p
            key={`${index}-${line.slice(0, 12)}`}
            className={`log-line ${
              /\[PHASE|\[ENRAGE|\[TELEGRAPH|\[WARNING|\[RAID/.test(line)
                ? 'phase'
                : /damage|strikes|lands|blow|suffers/i.test(line)
                  ? 'damage'
                  : /Loot|Victory|experience|Level/i.test(line)
                    ? 'loot'
                    : /gains|afflicts|shakes off|resists|weak/i.test(line)
                      ? 'status'
                      : 'action'
            }`}
          >
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
