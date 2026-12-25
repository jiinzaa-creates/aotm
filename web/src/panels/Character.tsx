import { useEffect, useState } from 'react';
import type {
  AvatarView,
  CompanionRosterView,
  CustomizationCatalog,
  ExpeditionView,
  MentorshipView,
  PrestigePreview,
  RenameView,
} from '../types.ts';
import { PrestigePips } from '../components/PrestigePips.tsx';
import { http } from '../api.ts';
import { actionErrorCopy, readErrorCopy } from '../errors.ts';
import type { PanelProps } from '../game-types.ts';
import { ATTR_LABELS } from '../game-types.ts';
import {
  Bar,
  Chip,
  ConfirmDialog,
  Empty,
  Group,
  Modal,
  Panel,
  ProgressRow,
  RarityChip,
  formatCount,
  rarityColor,
  useCollapse,
  useUiPref,
  useUnsavedWarning,
  UI_PREF_PREFIX,
} from '../ui.tsx';
import { AvatarCard, selfAvatar } from '../components/AvatarCard.tsx';
import { CompanionSigil } from '../components/CompanionChip.tsx';
import {
  AppearancePicker,
  defaultPicks,
  picksFromView,
  previewAvatar,
  type AppearancePicks,
} from '../components/AppearancePicker.tsx';
import './Character.css';
import { Glyph, TREE_COLORS } from '../glyphs.tsx';

/** What one point buys, read from server/game/formulas.ts and server/game/combat.ts. */
const ATTR_EFFECTS: Record<string, string> = {
  str: 'attack +1.6',
  dex: 'attack +0.6 · speed +0.4 · hit chance',
  agi: 'speed +1.2 · evasion +0.5% · escape',
  vit: 'health +12 · defence +0.9',
  int: 'spell power +1.7',
  wis: 'energy +3 · spell power +0.8',
  per: 'crit +0.6% · gathering luck',
  end: 'stamina +4',
  cha: 'merchant prices −1% · sale value +0.5%',
  wil: 'energy per round +0.2% · damage over time −1%',
};

/** The server accepts at most 10 points per request, so a larger plan is sent in pieces. */
const ALLOCATE_PER_REQUEST = 10;

/** Same order the server uses for equipment slots. */
const SLOT_ORDER = ['weapon', 'head', 'chest', 'legs', 'hands', 'feet', 'ring', 'amulet', 'relic'];

function samePicks(a: AppearancePicks, b: AppearancePicks): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if ((a[key] ?? '') !== (b[key] ?? '')) return false;
  }
  return true;
}

export default function CharacterPanel({ game, boot, navigate }: PanelProps) {
  const state = game.state!;
  const character = state.character;
  const faction = character.faction;

  // Spending is staged first and sent on one press, so a stray click cannot cost a point.
  const [plan, setPlan] = useState<Record<string, number>>({});
  const [spending, setSpending] = useState(false);
  const [respecOpen, setRespecOpen] = useState(false);
  const view = character.prestigeView;
  const [journeyOpen, setJourneyOpen] = useState(false);
  const [journeyPreview, setJourneyPreview] = useState<PrestigePreview | null>(null);
  const [journeyError, setJourneyError] = useState('');
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [journeyConfirm, setJourneyConfirm] = useState(false);
  const [abandonOpen, setAbandonOpen] = useState(false);
  const [keepsake, setKeepsake] = useState('skill');
  const [keepsakeDetail, setKeepsakeDetail] = useState('');
  const [vow, setVow] = useState('');
  const points = character.attributePoints;
  const planned = Object.values(plan).reduce((sum, amount) => sum + amount, 0);
  const left = Math.max(0, points - planned);
  const locked = game.busy || spending;

  // The sheet shows the same layered avatar a stranger sees, so what is worn and
  // what the wardrobe overrides come from the server view rather than a guess.
  // It is re-read when the equipment changes, so a swap shows without a reload.
  const equippedKey = SLOT_ORDER.map((slot) => state.inventory.equipped[slot]?.inventoryId ?? '').join(',');
  const [avatar, setAvatar] = useState<AvatarView | null>(null);
  // Bumped after a Mirror save, so the sheet redraws without a reload.
  const [avatarKey, setAvatarKey] = useState(0);
  useEffect(() => {
    let live = true;
    http<{ avatar: AvatarView }>(`/api/profile/${encodeURIComponent(character.name)}`)
      .then((data) => {
        if (live) setAvatar(data.avatar);
      })
      .catch(() => {
        if (live) setAvatar(null);
      });
    return () => {
      live = false;
    };
  }, [character.name, equippedKey, avatarKey]);

  // The guild's weekly job, one quiet line. A settlement is announced once: the
  // week that was paid is remembered here, so the line leaves on its own.
  const [expedition, setExpedition] = useState<ExpeditionView | null>(null);
  const [seenSettlement, setSeenSettlement] = useUiPref<string>('guild.expedition.seen', '');
  useEffect(() => {
    let live = true;
    http<{ expedition: ExpeditionView | null }>('/api/guild/expedition')
      .then((data) => {
        if (live) setExpedition(data.expedition);
      })
      .catch(() => {
        // No guild, or nothing read yet: the sheet simply says nothing.
        if (live) setExpedition(null);
      });
    return () => {
      live = false;
    };
  }, [character.name]);
  // A cue about a settled week is news once; a cue about a live stage stays.
  const settledKey =
    expedition && expedition.stage === 0 && expedition.history[0] ? String(expedition.history[0].periodStart) : null;
  const showExpeditionCue = Boolean(expedition?.cue) && (settledKey === null || settledKey !== seenSettlement);
  // A settlement line is news once. The week is written straight to the store
  // when it is shown, because clicking through unmounts this sheet before the
  // usual preference save can run.
  useEffect(() => {
    if (!settledKey) return;
    try {
      window.localStorage.setItem(`${UI_PREF_PREFIX}guild.expedition.seen`, JSON.stringify(settledKey));
    } catch {
      /* private mode: the line simply shows again next time */
    }
  }, [settledKey]);

  // The Mirror: the same option catalog the creation step uses. A cached
  // bootstrap from an older deploy may not carry it, so the button hides.
  const catalog = (boot.customization as CustomizationCatalog | undefined) ?? null;
  const [mirrorOpen, setMirrorOpen] = useState(false);
  const [mirrorPicks, setMirrorPicks] = useState<AppearancePicks>({});
  const [mirrorStart, setMirrorStart] = useState<AppearancePicks>({});
  const [mirrorError, setMirrorError] = useState('');
  const [mirrorBusy, setMirrorBusy] = useState(false);
  const [discardMirror, setDiscardMirror] = useState(false);

  // A new name, same legend. The availability comes from the server; the panel
  // only renders the date it was given and never runs its own clock.
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameView, setRenameView] = useState<RenameView | null>(null);
  const [newName, setNewName] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [discardRename, setDiscardRename] = useState(false);

  const renameDirty = renameOpen && newName.trim().length > 0;
  const mirrorDirty = mirrorOpen && !samePicks(mirrorPicks, mirrorStart);
  const characterUnsavedMessage = renameDirty
    ? 'Your typed new character name will be lost.'
    : mirrorDirty
      ? 'Your unsaved appearance changes will be lost.'
      : '';
  useUnsavedWarning(Boolean(characterUnsavedMessage), characterUnsavedMessage);

  function closeMirror() {
    setMirrorOpen(false);
    setMirrorStart({});
    setDiscardMirror(false);
  }

  function requestCloseMirror() {
    if (mirrorBusy) return;
    if (mirrorDirty) setDiscardMirror(true);
    else closeMirror();
  }

  function closeRename() {
    setRenameOpen(false);
    setDiscardRename(false);
  }

  function requestCloseRename() {
    if (renameBusy) return;
    if (renameDirty) setDiscardRename(true);
    else closeRename();
  }

  function openMirror() {
    if (!catalog) return;
    const current = picksFromView(avatar?.customization);
    const next = Object.keys(current).length > 0 ? current : defaultPicks(catalog, character.species);
    setMirrorPicks(next);
    setMirrorStart(next);
    setMirrorError('');
    setDiscardMirror(false);
    setMirrorOpen(true);
  }

  async function openRename() {
    setRenameError('');
    setNewName('');
    setDiscardRename(false);
    setRenameView(null);
    setRenameOpen(true);
    try {
      const data = await http<{ rename: RenameView }>('/api/character/rename');
      setRenameView(data.rename);
    } catch (err) {
      setRenameError(readErrorCopy(err, 'The registrar could not read your name.'));
    }
  }

  async function saveRename() {
    if (renameBusy) return;
    setRenameBusy(true);
    setRenameError('');
    try {
      await http('/api/character/rename', { name: newName.trim() });
      await game.refresh();
      setAvatarKey((key) => key + 1);
      closeRename();
    } catch (err) {
      setRenameError(actionErrorCopy(err, 'The registrar refused the name.'));
      try {
        const data = await http<{ rename: RenameView }>('/api/character/rename');
        setRenameView(data.rename);
      } catch {
        /* the message above is enough */
      }
    } finally {
      setRenameBusy(false);
    }
  }

  async function setFormerName(show: boolean) {
    setRenameError('');
    try {
      const data = await http<{ rename: RenameView }>('/api/character/formerly', { show });
      setRenameView(data.rename);
    } catch (err) {
      setRenameError(actionErrorCopy(err, 'The switch did not move.'));
    }
  }

  async function saveMirror() {
    if (mirrorBusy) return;
    setMirrorBusy(true);
    setMirrorError('');
    try {
      await http('/api/appearance', { appearance: mirrorPicks });
      await game.refresh();
      setAvatarKey((key) => key + 1);
      closeMirror();
    } catch (err) {
      setMirrorError(actionErrorCopy(err, 'The mirror refused the change.'));
    } finally {
      setMirrorBusy(false);
    }
  }

  const sections = useCollapse('character', {
    vitals: true,
    offence: true,
    defence: true,
    utility: true,
    professions: true,
    titles: true,
  });
  const [titlesOpen, setTitlesOpen] = useUiPref('character.titlesAll', false);

  // Companions: the roster is the server's view. A locked card prints its
  // condition; a claimed card shows bond, meals left and the feed list.
  const [roster, setRoster] = useState<CompanionRosterView | null>(null);
  const [companionBusy, setCompanionBusy] = useState('');
  const [travelBusy, setTravelBusy] = useState('');
  const [renaming, setRenaming] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [feedChoice, setFeedChoice] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    http<CompanionRosterView>('/api/companions')
      .then((data) => {
        if (live) setRoster(data);
      })
      .catch(() => {
        if (live) setRoster(null);
      });
    return () => {
      live = false;
    };
  }, [character.name]);
  const activeCompanion = roster?.companions.find((entry) => entry.active) ?? null;
  const topBond = roster?.caps.bondTiers[roster.caps.bondTiers.length - 1] ?? 1200;

  // The sheet shows one mentorship line: role and name only. The full checklist
  // lives in People, so the sheet stays a sheet.
  const [mentorship, setMentorship] = useState<MentorshipView | null>(null);
  useEffect(() => {
    let live = true;
    http<MentorshipView>('/api/mentorship')
      .then((data) => {
        if (live) setMentorship(data);
      })
      .catch(() => {
        if (live) setMentorship(null);
      });
    return () => {
      live = false;
    };
  }, [character.name]);
  const mentorshipPair = mentorship?.pairs[0] ?? null;

  async function companionAct(path: string, body: Record<string, unknown> = {}) {
    if (companionBusy) return;
    setCompanionBusy(path);
    try {
      const result = await game.act(path, body);
      const next = result?.roster as CompanionRosterView | undefined;
      if (next) setRoster(next);
    } finally {
      setCompanionBusy('');
    }
  }

  async function travelAct(path: string) {
    if (travelBusy || game.busy) return;
    setTravelBusy(path);
    try {
      await game.act(path, {});
    } finally {
      setTravelBusy('');
    }
  }

  // The API can repeat a title; the sheet shows each one once.
  const titles = [...new Set(character.titles)];
  const titleLimit = 6;
  const visibleTitles = titlesOpen ? titles : titles.slice(0, titleLimit);
  const [titlePick, setTitlePick] = useState<string[]>(character.chosenTitles ?? []);
  useEffect(() => {
    setTitlePick(character.chosenTitles ?? []);
  }, [character.chosenTitles]);
  function toggleTitlePick(title: string) {
    setTitlePick((prev) => {
      if (prev.includes(title)) return prev.filter((entry) => entry !== title);
      if (prev.length >= 3) return prev;
      return [...prev, title];
    });
  }

  const cha = character.attrs.cha ?? 0;
  const wil = character.attrs.wil ?? 0;
  const energyShare = Math.round((0.03 + Math.max(0, wil) * 0.002) * 100);

  /** The bag reads this id from the hash and selects that item on arrival. */
  function openItem(itemId: string) {
    window.history.replaceState(null, '', `#inventory?item=${encodeURIComponent(itemId)}`);
    navigate('inventory');
  }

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

  // The preview is the server's own sheet. Every picker change asks again, so the
  // numbers on the confirm screen are never guessed by the client.
  useEffect(() => {
    if (!journeyOpen) return;
    let live = true;
    setJourneyLoading(true);
    const params = new URLSearchParams({ keepsake });
    if (keepsakeDetail) params.set('detail', keepsakeDetail);
    if (vow) params.set('constraint', vow);
    http<{ preview: PrestigePreview }>(`/api/prestige/preview?${params.toString()}`)
      .then((data) => {
        if (!live) return;
        setJourneyPreview(data.preview);
        setJourneyError('');
      })
      .catch((err) => {
        if (live) setJourneyError(err instanceof Error ? err.message : 'Could not read the preview.');
      })
      .finally(() => {
        if (live) setJourneyLoading(false);
      });
    return () => {
      live = false;
    };
  }, [journeyOpen, keepsake, keepsakeDetail, vow, character.level, character.prestige]);

  async function beginJourney() {
    if (!journeyPreview) return;
    setJourneyConfirm(false);
    const result = await game.act('/api/prestige', {
      expectedPrestige: journeyPreview.prestige,
      keepsake,
      detail: keepsakeDetail || null,
      constraint: vow || null,
    });
    if (result) {
      setJourneyOpen(false);
      setJourneyPreview(null);
      setKeepsakeDetail('');
      setVow('');
    }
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
          <AvatarCard avatar={avatar ?? selfAvatar(character, state.cosmetics.equipped)} size="lg" />
        </div>
        <div className="sheet-body">
          <p className="kicker">
            {character.speciesName} · {character.backgroundName} · {character.alignment}
          </p>
          <h1 className="display">{character.name}</h1>
          {character.prestige > 0 && (
            <p className="prestige-line">
              <PrestigePips count={character.prestige} pips={view.pips} />
              <span>
                Journey {character.prestige}
                {view.constraint ? ` · vow: ${view.constraint.name}` : ''}
              </span>
            </p>
          )}
          <p className="titles">{(character.displayedTitles && character.displayedTitles.length ? character.displayedTitles : titles.slice(0, 3)).join(' · ') || 'No titles yet'}</p>
          {activeCompanion && (
            <p className="companion-active-chip">
              <CompanionSigil
                palette={activeCompanion.palette}
                art={activeCompanion.art}
                name={activeCompanion.name}
                size={22}
              />
              <span>
                {activeCompanion.name} · {activeCompanion.species} · {activeCompanion.tierName} · +
                {activeCompanion.bonus.currentPct}% {activeCompanion.bonus.label.toLowerCase()}
              </span>
            </p>
          )}
          {activeCompanion && (
            <p className="fineprint">
              Companion bonus: {activeCompanion.name} adds +{activeCompanion.bonus.currentPct}%{' '}
              {activeCompanion.bonus.label.toLowerCase()} at tier {activeCompanion.tier}.
              {activeCompanion.bonus.nextTier
                ? ` Next: +${activeCompanion.bonus.nextPct}% at tier ${activeCompanion.bonus.nextTier}.`
                : ' This is the cap.'}
            </p>
          )}
          {character.activeTravelCompanion && (
            <p className="companion-active-chip travel-companion-chip">
              <Glyph name="step" size={20} />
              <span>
                <strong>Travel companion</strong> · {character.activeTravelCompanion.name} ·{' '}
                {character.activeTravelCompanion.staminaDiscountPct}% less travel stamina after Wayfarer
              </span>
            </p>
          )}
          {character.founderBadge && (
            <Chip color="var(--gold)" title="Owns the one-time Founder of the Multiverse pack">
              Founder
            </Chip>
          )}
          {character.activeForm && (
            <p className="companion-active-chip form-active-chip">
              <Glyph name={character.activeForm.icon} size={20} />
              <span>
                <strong>{character.activeForm.name} form</strong> · {character.activeForm.effect} ·{' '}
                {character.activeForm.remaining} round{character.activeForm.remaining === 1 ? '' : 's'} left
              </span>
            </p>
          )}
          {mentorshipPair && (
            <p className="companion-active-chip mentorship-chip">
              <span>
                {mentorshipPair.role === 'mentor' ? 'Mentor to' : 'Mentee of'} {mentorshipPair.otherName}
              </span>
            </p>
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
              <span className="kicker" title="Power counts your level, attributes, gear and mastery. World gates compare it to their number.">power rating</span>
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
          <p className="fineprint">
            Power counts your level, attributes, gear and mastery. World gates compare their number to this one. Gear
            score is the share that comes from what you wear.
          </p>
        </div>
      </article>

      {state.daily.canClaim && (
        <div className="daily-ready">
          <div>
            <strong>Daily reward ready</strong>
            <small>
              Day {Math.min(state.daily.streak + 1, 7)} · +{state.daily.gold} gold, +{state.daily.xp} XP
              {state.daily.cosmetic ? ', plus a cosmetic' : ''}
            </small>
          </div>
          <button className="btn tiny primary" onClick={() => navigate('daily')}>
            Open Daily
          </button>
        </div>
      )}

      {state.goalCue && (
        <div className="goal-cue">
          <div>
            <strong>Next ambition</strong>
            <small>{state.goalCue}</small>
          </div>
          <button className="btn tiny" onClick={() => navigate('goals')}>
            Open board
          </button>
        </div>
      )}

      {showExpeditionCue && expedition && (
        <div className="goal-cue">
          <div>
            <strong>Guild expedition</strong>
            <small>{expedition.cue}</small>
          </div>
          <button
            className="btn tiny"
            onClick={() => {
              if (settledKey) setSeenSettlement(settledKey);
              navigate('guild');
            }}
          >
            Open
          </button>
        </div>
      )}

      <Panel
        title="Equipment"
        kicker={`${SLOT_ORDER.filter((slot) => state.inventory.equipped[slot]).length} of ${SLOT_ORDER.length} slots filled`}
        actions={
          <button className="btn tiny" onClick={() => navigate('inventory')}>
            Open bag
          </button>
        }
        className="equipment-strip"
      >
        <div className="equip-grid">
          {SLOT_ORDER.map((slot) => {
            const item = state.inventory.equipped[slot];
            return (
              <div key={slot} className={`equip-slot ${item ? 'filled' : ''}`}>
                <span className="kicker">{slot}</span>
                {item ? (
                  <>
                    <button
                      className="equip-item"
                      style={{ color: rarityColor(item.rarity) }}
                      onClick={() => openItem(item.inventoryId)}
                      title={`${item.name} — ${item.slotLabel} · open in bag`}
                    >
                      <Glyph name={item.icon} size={20} />
                      <span>
                        {item.name}
                        {item.upgrade > 0 ? ` +${item.upgrade}` : ''}
                      </span>
                      <RarityChip rarity={item.rarity} />
                    </button>
                    <button
                      className="btn tiny ghost equip-unequip"
                      disabled={game.busy}
                      title={`Unequip ${item.name}`}
                      onClick={() => game.act('/api/inventory/unequip', { itemId: item.inventoryId })}
                    >
                      Unequip
                    </button>
                  </>
                ) : (
                  <span className="equip-empty">empty</span>
                )}
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel
        title="Companions"
        kicker={
          roster
            ? `${roster.companions.filter((entry) => entry.claimed).length} of ${roster.companions.length} walk with you`
            : 'someone walks with you'
        }
        actions={
          <button className="btn tiny ghost" onClick={() => navigate('codex')}>
            Codex
          </button>
        }
      >
        <p className="fineprint">
          Each companion adds one small specialty bonus: +0% at tier 0, then +1% per bond tier, capped at +5% at tier 5.
          Only the active companion applies. Claim one by meeting its printed condition, then name it, feed it and let
          the bond grow. At the top tier the bonus stays at +5% and meals or kills add nothing more. Switching is free
          and instant, so the old bonus leaves with the old companion.
        </p>
        {!roster ? (
          <Empty>Reading the roster…</Empty>
        ) : (
          <div className="companion-grid">
            {roster.companions.map((entry) => (
              <article
                key={entry.id}
                className={`companion-card ${entry.active ? 'active' : ''} ${entry.unlocked ? '' : 'locked'}`}
              >
                <div className="companion-head">
                  <CompanionSigil palette={entry.palette} art={entry.art} name={entry.name} size={38} />
                  <div>
                    <strong>{entry.name}</strong>
                    <small>
                      {entry.species} · {entry.worldName}
                    </small>
                  </div>
                  {entry.active && <Chip color="var(--good)">active</Chip>}
                </div>
                <p className="fineprint companion-bonus-line">
                  Specialty: {entry.bonus.label} · now +{entry.bonus.currentPct}% ·{' '}
                  {entry.bonus.nextTier
                    ? `next +${entry.bonus.nextPct}% at tier ${entry.bonus.nextTier}`
                    : `cap +${entry.bonus.nextPct}%`}
                  {entry.active ? ' · applying now' : ' · only while active'}
                </p>

                {!entry.claimed ? (
                  <>
                    <p className="fineprint">{entry.condition}</p>
                    {entry.levelNote && <p className="fineprint">{entry.levelNote}</p>}
                    <button
                      className="btn small"
                      disabled={!entry.unlocked || Boolean(companionBusy)}
                      onClick={() => void companionAct(`/api/companions/${entry.id}/claim`)}
                    >
                      {entry.unlocked ? 'Claim' : 'Locked'}
                    </button>
                  </>
                ) : (
                  <>
                    <Bar
                      value={entry.bondPoints}
                      max={entry.nextThreshold ?? topBond}
                      color="var(--accent)"
                      label={`${entry.tierName} · bond ${entry.bondPoints}`}
                      right={entry.nextThreshold === null ? 'top tier' : `${entry.nextThreshold} next`}
                    />
                    <div className="companion-pips" aria-label={`bond tier ${entry.tier}`}>
                      {entry.pips.map((pip) => (
                        <i key={pip.tier} data-on={pip.reached ? 'yes' : undefined} />
                      ))}
                    </div>
                    <p className="fineprint">
                      {entry.titles.find((title) => title.earned)?.title ?? 'No bond title yet'} ·{' '}
                      {entry.pose.unlocked ? `pose: ${entry.pose.label}` : 'pose at tier 3'}
                      {entry.nextThreshold === null
                        ? ' · top bond tier'
                        : ` · ${entry.feedsLeft} meal(s) left today (UTC) · kills ${entry.killsToday}/${entry.killCap} today (UTC)`}
                    </p>
                    {entry.nextThreshold !== null && entry.overflowPoints > 0 && (
                      <p className="fineprint">{entry.overflowPoints} point(s) over the daily kill cap, not counted.</p>
                    )}
                    <div className="button-row">
                      {!entry.active && (
                        <button
                          className="btn tiny"
                          disabled={Boolean(companionBusy)}
                          onClick={() => void companionAct(`/api/companions/${entry.id}/activate`)}
                        >
                          Walk with me
                        </button>
                      )}
                      <button
                        className="btn tiny ghost"
                        disabled={Boolean(companionBusy)}
                        onClick={() => {
                          setRenaming(renaming === entry.id ? '' : entry.id);
                          setRenameValue(entry.name);
                        }}
                      >
                        Rename
                      </button>
                    </div>
                    {renaming === entry.id && (
                      <div className="companion-rename">
                        <input
                          value={renameValue}
                          maxLength={24}
                          onChange={(event) => setRenameValue(event.target.value)}
                          aria-label={`Name for ${entry.name}`}
                        />
                        <button
                          className="btn tiny primary"
                          disabled={Boolean(companionBusy)}
                          onClick={() => {
                            void companionAct(`/api/companions/${entry.id}/rename`, { name: renameValue }).then(() =>
                              setRenaming(''),
                            );
                          }}
                        >
                          Save
                        </button>
                        <button className="btn tiny ghost" onClick={() => setRenaming('')}>
                          Cancel
                        </button>
                      </div>
                    )}
                    {entry.nextThreshold === null ? (
                      <p className="fineprint">Top bond tier reached. Meals and kills add no more bond.</p>
                    ) : entry.feedables.length > 0 ? (
                      <div className="companion-feed">
                        <select
                          value={feedChoice[entry.id] ?? entry.feedables[0]!.inventoryId}
                          onChange={(event) => setFeedChoice((prev) => ({ ...prev, [entry.id]: event.target.value }))}
                          aria-label={`Food for ${entry.name}`}
                        >
                          {entry.feedables.map((food) => (
                            <option key={food.inventoryId} value={food.inventoryId}>
                              {food.name} ×{food.qty} · +{food.value}
                              {food.favourite ? ' favourite' : ''}
                            </option>
                          ))}
                        </select>
                        <button
                          className="btn tiny"
                          disabled={Boolean(companionBusy) || entry.feedsLeft === 0}
                          onClick={() =>
                            void companionAct(`/api/companions/${entry.id}/feed`, {
                              inventoryId: feedChoice[entry.id] ?? entry.feedables[0]!.inventoryId,
                            })
                          }
                        >
                          Feed
                        </button>
                      </div>
                    ) : (
                      <p className="fineprint">
                        No food in the bag. Favourites: {entry.favouriteFoods.map((food) => food.name).join(', ')}.
                      </p>
                    )}
                  </>
                )}
              </article>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title="Travel companions"
        kicker={`${state.travelCompanions.roster.filter((entry) => entry.owned).length} of ${state.travelCompanions.roster.length} earned${
          state.travelCompanions.active ? ` · ${state.travelCompanions.active.name} active` : ''
        }`}
      >
        <p className="fineprint">
          Travel companions are earned mounts that ease travel only. {state.travelCompanions.rule} They never change
          combat, experience, gold, loot or encounters, and they never use the wardrobe's cosmetic mount slot.
          Switching is free and instant while travel is allowed. Appearance choices never unlock one or change its
          discount.
        </p>
        <div className="companion-grid">
          {state.travelCompanions.roster.map((entry) => (
            <article
              key={entry.id}
              className={`companion-card travel-companion-card ${entry.active ? 'active' : ''} ${entry.owned ? '' : 'locked'}`}
            >
              <div className="companion-head">
                <Glyph name={entry.glyph} size={34} />
                <div>
                  <strong>{entry.name}</strong>
                  <small>
                    {entry.species} · {entry.worldName}
                  </small>
                </div>
                {entry.active && <Chip color="var(--good)">active</Chip>}
              </div>
              <p className="fineprint">{entry.description}</p>
              <p className="fineprint travel-companion-effect">
                <strong>{entry.staminaDiscountPct}% less travel stamina</strong> after Wayfarer, rounded down, minimum 1.
              </p>
              {!entry.owned ? (
                <>
                  <p className="fineprint">{entry.condition}</p>
                  <button
                    className="btn small"
                    disabled={!entry.conditionMet || Boolean(travelBusy) || game.busy}
                    onClick={() => void travelAct(`/api/travel-companions/${entry.id}/unlock`)}
                  >
                    {entry.conditionMet ? 'Unlock' : 'Locked'}
                  </button>
                </>
              ) : entry.active ? (
                <p className="fineprint">Active travel companion. Free to switch.</p>
              ) : (
                <button
                  className="btn small"
                  disabled={Boolean(travelBusy) || game.busy}
                  onClick={() => void travelAct(`/api/travel-companions/${entry.id}/activate`)}
                >
                  Travel with me
                </button>
              )}
            </article>
          ))}
        </div>
      </Panel>

      {(character.level >= view.sectionLevel || character.prestige > 0) && (
        <Panel
          title="The Second Journey"
          kicker={
            character.prestige > 0
              ? `journey ${character.prestige}`
              : view.eligible
                ? 'ready when you are'
                : `opens at level ${view.gateLevel}`
          }
          actions={<PrestigePips count={character.prestige} pips={view.pips} />}
        >
          {view.constraint ? (
            <div className="journey-vow">
              <div>
                <Chip color={view.constraint.color}>{view.constraint.name}</Chip>
                <p>{view.constraint.rule}</p>
                <small className="fineprint">{view.constraint.effect}</small>
              </div>
              <button className="btn tiny ghost" disabled={game.busy} onClick={() => setAbandonOpen(true)}>
                Set the vow aside
              </button>
            </div>
          ) : null}
          <p className="fineprint">
            A new journey is voluntary and repeatable. It costs nothing, and it takes nothing social or cosmetic. You
            choose one permanent keepsake each time; a vow is optional and pays a title if you keep it to level{' '}
            {view.gateLevel}. Your keepsakes are yours for the life of this character.
          </p>
          {view.keepsakes.length > 0 && (
            <div className="chips">
              {view.keepsakes.map((entry) => (
                <Chip key={`${entry.id}-${entry.journey}`} color="var(--accent)">
                  {entry.name}
                  {entry.detail ? ` · ${entry.detail}` : ''} · journey {entry.journey}
                </Chip>
              ))}
              {view.xpBonus > 0 && <Chip color="#5fb3ff">+{Math.round(view.xpBonus * 100)}% experience</Chip>}
            </div>
          )}
          {!view.eligible ? (
            <p className="fineprint">
              Locked. Reach level {view.gateLevel} to preview the exact sheet. You are level {character.level}.
            </p>
          ) : view.blocked ? (
            <p className="fineprint">The preview is locked until this is settled: {view.blocked}</p>
          ) : (
            <button className="btn primary" onClick={() => setJourneyOpen(true)}>
              Preview the Second Journey
            </button>
          )}
        </Panel>
      )}

      {/* Two real columns: the short panels share the page with the long ones,
          so no cell is stretched into a tall empty box. */}
      <div className="character-grid">
        <div className="character-col">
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
            <p className="fineprint mt">
              Attributes have no point cap. Their effects stop at these limits: critical chance, gathering luck,
              evasion and damage-over-time cut stop at 100% (a roll at 100% always succeeds), escape at 100% always
              gets away, merchant prices stop at 1 gold, and a sale never pays more than the merchant asks. Energy per
              round keeps rising with willpower.
            </p>
            <div className="attr-plan">
              <span className="fineprint">
                {character.respec.refund === 0
                  ? 'No allocated points to refund yet.'
                  : `${character.respec.refund} point(s) can be refunded. ` +
                    (character.respec.free
                      ? 'The first respec is free.'
                      : `This one costs ${character.respec.cost} gold.`)}
              </span>
              <span className="attr-plan-actions">
                <button
                  className="btn small ghost"
                  disabled={
                    locked ||
                    character.respec.refund === 0 ||
                    (!character.respec.free && character.gold < character.respec.cost)
                  }
                  title={character.respec.free ? 'Free, once per character' : `Costs ${character.respec.cost} gold`}
                  onClick={() => setRespecOpen(true)}
                >
                  Respec attributes
                </button>
              </span>
            </div>
            <ConfirmDialog
              open={respecOpen}
              title="Refund every attribute point?"
              confirmLabel={character.respec.free ? 'Respec free' : `Pay ${character.respec.cost} gold`}
              busy={game.busy}
              danger={!character.respec.free}
              onClose={() => setRespecOpen(false)}
              onConfirm={() => {
                setRespecOpen(false);
                const expectedCost = character.respec.free ? 0 : character.respec.cost;
                void game.act('/api/character/respec', { expectedCost });
              }}
            >
              All {character.respec.refund} allocated point(s) return to the pool. Your level, experience and equipment
              stay exactly as they are.{' '}
              {character.respec.free
                ? 'This first respec is free.'
                : `This respec costs ${formatCount(character.respec.cost)} gold. You have ${formatCount(
                    character.gold,
                  )} gold; ${formatCount(Math.max(0, character.gold - character.respec.cost))} remain after.`}
            </ConfirmDialog>
          </Panel>

          <Panel title="Origin & fate" kicker="rolled at creation">
            <div className="fate-grid">
              <div className="fate-card">
                <span className="kicker">species trait</span>
                <strong>{character.trait.name}</strong>
                <p>{character.trait.description}</p>
                <p className="fineprint">{character.speciesPercentText}</p>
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
                  <p className="fineprint">
                    Highest rank achieved. Further reputation adds nothing.
                  </p>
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
        </div>

        <div className="character-col">
          <div className="character-groups">
            <Group label="Vitals" open={sections.isOpen('vitals')} onToggle={() => sections.toggle('vitals')}>
              <Bar
                value={character.hp}
                max={character.maxHp}
                color="var(--hp)"
                label="Health"
                right={`${character.hp} / ${character.maxHp}`}
              />
              <Bar
                value={character.energy}
                max={character.maxEnergy}
                color="var(--energy)"
                label="Energy"
                right={`${character.energy} / ${character.maxEnergy}`}
              />
              <Bar
                value={character.stamina}
                max={character.maxStamina}
                color="var(--stamina)"
                label="Stamina"
                right={`${character.stamina} / ${character.maxStamina}`}
              />
              <p className="fineprint">
                Stamina returns 1 point every {Math.max(1, Math.round(character.staminaRegenMs / 60_000))} min while you
                are not in a fight. Travel costs 4 stamina plus the destination's danger.
              </p>
            </Group>

            <Group label="Offence" open={sections.isOpen('offence')} onToggle={() => sections.toggle('offence')}>
              <div className="stat-list compact">
                <div>
                  <span>Attack</span>
                  <strong className="mono">{character.attack}</strong>
                </div>
                <div>
                  <span>Spell power</span>
                  <strong className="mono">{character.spellPower}</strong>
                </div>
                <div>
                  <span>Critical</span>
                  <strong className="mono">{Math.round(character.crit * 100)}%</strong>
                </div>
                <div>
                  <span>Speed</span>
                  <strong className="mono">{character.speed}</strong>
                </div>
              </div>
              <p className="fineprint">Strength is damage, perception finds the opening.</p>
            </Group>

            <Group label="Defence" open={sections.isOpen('defence')} onToggle={() => sections.toggle('defence')}>
              <div className="stat-list compact">
                <div>
                  <span>Defence</span>
                  <strong className="mono">{character.defense}</strong>
                </div>
                <div>
                  <span>Evasion</span>
                  <strong className="mono">{Math.round(character.evasion * 100)}%</strong>
                </div>
                <div>
                  <span>Damage over time cut</span>
                  <strong className="mono">{Math.round(character.dotResist * 100)}%</strong>
                </div>
              </div>
              <p className="fineprint">Vitality is survival; the rest is arithmetic.</p>
            </Group>

            <Group label="Utility" open={sections.isOpen('utility')} onToggle={() => sections.toggle('utility')}>
              <div className="stat-list compact">
                <div>
                  <span>Energy per round</span>
                  <strong className="mono">{character.energyRegen}</strong>
                </div>
                <div>
                  <span>Willpower</span>
                  <strong className="mono">{wil}</strong>
                </div>
                <div>
                  <span>Charisma</span>
                  <strong className="mono">{cha}</strong>
                </div>
                <div>
                  <span>Gear score</span>
                  <strong className="mono">{character.gearScore}</strong>
                </div>
              </div>
              <ul className="stat-notes">
                <li>
                  Willpower {wil}: refills {energyShare}% of your energy each round and cuts damage over time by{' '}
                  {Math.round(character.dotResist * 100)}%.
                </li>
                <li>
                  Charisma {cha}: merchant prices are {Math.min(100, cha)}% lower, never below 1 gold, and sale value
                  is {(cha * 0.5).toFixed(1)}% higher, never above the merchant’s asking price.
                </li>
              </ul>
            </Group>

            <Group
              label="Professions"
              open={sections.isOpen('professions')}
              onToggle={() => sections.toggle('professions')}
              count={character.professionDetail?.length ?? 0}
            >
              {!character.professionDetail?.length ? (
                <Empty
                  action={
                    <button className="btn tiny" onClick={() => navigate('map')}>
                      Find materials
                    </button>
                  }
                >
                  No trade practised yet. Gather, fish, craft or salvage to start one.
                </Empty>
              ) : (
                <div className="profession-list">
                  {character.professionDetail.map((trade) => (
                    <div key={trade.id} className="profession-entry">
                      <ProgressRow
                        label={`${trade.label} · ${trade.tierName} · ${trade.points} points`}
                        value={Math.round(trade.progress * 100)}
                        max={100}
                        color="var(--good)"
                      />
                      <p className="fineprint">
                        {trade.nextTierAt === null
                          ? `Top tier. ${trade.title} earned. Further points add nothing.`
                          : `${trade.nextTierAt - trade.points} points to ${trade.nextTierName}.`}
                      </p>
                      <p className="fineprint">Unlocks: {trade.unlocks.join(' ')}</p>
                    </div>
                  ))}
                </div>
              )}
              <div className="button-row">
                <button className="btn small" onClick={() => navigate('map')}>
                  Find materials
                </button>
                <button className="btn small ghost" onClick={() => navigate('inventory')}>
                  Craft & salvage
                </button>
              </div>
            </Group>
          </div>

          <Group
            label="Titles"
            count={titles.length}
            open={sections.isOpen('titles')}
            onToggle={() => sections.toggle('titles')}
          >
            {titles.length === 0 ? (
              <Empty>None yet. The multiverse is stingy with epithets until you do something.</Empty>
            ) : (
              <>
                <div className="chips">
                  {visibleTitles.map((title) => {
                    const chosen = titlePick.includes(title);
                    return (
                      <button
                        key={title}
                        type="button"
                        className={`btn tiny ${chosen ? 'primary' : 'ghost'}`}
                        onClick={() => toggleTitlePick(title)}
                        title={chosen ? 'Worn' : 'Wear this title'}
                      >
                        <Glyph name="light" size={12} /> {title}
                      </button>
                    );
                  })}
                </div>
                <div className="button-row mt">
                  <button
                    className="btn small"
                    disabled={titlePick.length === (character.chosenTitles?.length ?? 0) && titlePick.every((t) => (character.chosenTitles ?? []).includes(t))}
                    onClick={() => void game.act('/api/titles/display', { titles: titlePick })}
                  >
                    Wear chosen ({titlePick.length}/3)
                  </button>
                  {titles.length > titleLimit && (
                    <button className="btn tiny ghost" onClick={() => setTitlesOpen(!titlesOpen)}>
                      {titlesOpen ? 'Show first 6' : `Show all ${titles.length}`}
                    </button>
                  )}
                </div>
              </>
            )}
          </Group>

          <Panel
            title="Look"
            kicker="cosmetics change nothing but the view"
            actions={
              <>
                {catalog && (
                  <button
                    className="btn tiny primary"
                    onClick={openMirror}
                    title="Change your face, hair, ears and build"
                  >
                    Mirror
                  </button>
                )}
                <button className="btn tiny" onClick={() => navigate('cosmetics')}>
                  Wardrobe
                </button>
                <button className="btn tiny" onClick={() => void openRename()} title="Choose a new name">
                  Rename
                </button>
              </>
            }
          >
            {catalog && (
              <p className="fineprint">
                The Mirror is free and unlimited: change your look as often as you like. It never costs gold and never
                changes a stat.
              </p>
            )}
            {state.cosmetics.equipped.length === 0 ? (
              <Empty
                action={
                  <button className="btn tiny" onClick={() => navigate('cosmetics')}>
                    Open the wardrobe
                  </button>
                }
              >
                Nothing worn. The wardrobe has outfits, mounts, auras and frames; buy them with gold, earn them free from the season pass, or buy premium looks with Aether Shards in the Premium Store.
              </Empty>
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

      <Modal
        open={journeyOpen}
        onClose={() => setJourneyOpen(false)}
        title={`The Second Journey — journey ${view.nextJourney}`}
        wide
      >
        {journeyError && <p className="error-banner">{journeyError}</p>}
        {journeyLoading && !journeyPreview && <p className="fineprint">Reading the exact sheet…</p>}
        {journeyPreview && (
          <>
            <div className="journey-picks">
              <div>
                <span className="kicker">choose one keepsake</span>
                {journeyPreview.keepsakes.map((entry) => (
                  <label key={entry.id} className={`journey-choice ${keepsake === entry.id ? 'active' : ''}`}>
                    <input
                      type="radio"
                      name="keepsake"
                      checked={keepsake === entry.id}
                      onChange={() => {
                        setKeepsake(entry.id);
                        setKeepsakeDetail('');
                      }}
                    />
                    <span>
                      <strong>{entry.name}</strong>
                      <small>{entry.effect}</small>
                      {entry.cap && <small className="fineprint">Cap: {entry.cap}.</small>}
                    </span>
                  </label>
                ))}
              </div>
              {journeyPreview.choice.detailOptions && (
                <label className="journey-detail">
                  <span className="kicker">
                    {journeyPreview.choice.keepsake === 'attribute' ? 'attribute' : 'trade'}
                  </span>
                  <select
                    value={keepsakeDetail || journeyPreview.choice.detail || ''}
                    onChange={(event) => setKeepsakeDetail(event.target.value)}
                  >
                    {journeyPreview.choice.detailOptions.map((option) => (
                      <option
                        key={option.id}
                        value={option.id}
                        disabled={option.max !== null && option.used >= option.max}
                      >
                        {option.label}
                        {option.used > 0 ? ` (${option.used}${option.max !== null ? `/${option.max}` : ''})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="journey-detail">
                <span className="kicker">vow (optional, honour only)</span>
                <select value={vow} onChange={(event) => setVow(event.target.value)}>
                  <option value="">No vow</option>
                  {journeyPreview.constraints.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name} — {entry.rule}
                    </option>
                  ))}
                </select>
              </label>
              {journeyPreview.choice.constraint && (
                <p className="fineprint">
                  {journeyPreview.constraints.find((entry) => entry.id === journeyPreview.choice.constraint)?.effect}
                </p>
              )}
            </div>
            <p className="journey-applied">{journeyPreview.choice.applied}</p>
            <div className="journey-columns">
              <div>
                <h4>Reset</h4>
                {journeyPreview.reset.map((row) => (
                  <p key={row.label}>
                    <span>{row.label}</span>
                    <b className="mono">
                      {row.from} → {row.to}
                    </b>
                  </p>
                ))}
                {journeyPreview.attrs.map((row) => (
                  <p key={row.key}>
                    <span>{row.label}</span>
                    <b className="mono">
                      {row.from} → {row.to}
                    </b>
                  </p>
                ))}
              </div>
              <div>
                <h4>Kept</h4>
                {journeyPreview.kept.map((row) => (
                  <p key={row.label}>
                    <span>{row.label}</span>
                    <small>{row.detail}</small>
                  </p>
                ))}
              </div>
            </div>
            <div className="journey-sheet mono">
              <span>level {journeyPreview.sheet.level}</span>
              <span>0 / {journeyPreview.sheet.xpNeeded} xp</span>
              <span>{journeyPreview.sheet.skillPoints} skill point(s)</span>
              <span>power {journeyPreview.sheet.power}</span>
              <span>hp {journeyPreview.sheet.maxHp}</span>
              <span>attack {journeyPreview.sheet.attack}</span>
            </div>
            {journeyPreview.unequipped.length > 0 && (
              <p className="fineprint">
                Moved to your bag, never deleted: {journeyPreview.unequipped.map((item) => item.name).join(', ')}.
              </p>
            )}
            <p className="fineprint">
              {journeyPreview.questsAgain} quest{journeyPreview.questsAgain === 1 ? '' : 's'} may be taken again on this
              journey. Rewards pay full experience, half gold and no item. Prerequisites from earlier journeys still
              count.
            </p>
            {journeyPreview.blocked && <p className="error-banner">{journeyPreview.blocked}</p>}
            <div className="modal-actions">
              <button
                className="btn primary"
                disabled={game.busy || Boolean(journeyPreview.blocked) || !journeyPreview.eligible}
                onClick={() => setJourneyConfirm(true)}
              >
                Begin journey {journeyPreview.nextPrestige}
              </button>
              <button className="btn ghost" onClick={() => setJourneyOpen(false)}>
                Not yet
              </button>
            </div>
          </>
        )}
      </Modal>

      <ConfirmDialog
        open={journeyConfirm}
        title={`Begin journey ${view.nextJourney}?`}
        confirmLabel="Begin the journey"
        danger
        busy={game.busy}
        onClose={() => setJourneyConfirm(false)}
        onConfirm={() => void beginJourney()}
      >
        {journeyPreview && (
          <div className="journey-columns">
            <div>
              <h4>Reset</h4>
              {journeyPreview.reset.map((row) => (
                <p key={row.label}>
                  <span>{row.label}</span>
                  <b className="mono">{row.to}</b>
                </p>
              ))}
            </div>
            <div>
              <h4>Kept</h4>
              {journeyPreview.kept.map((row) => (
                <p key={row.label}>
                  <span>{row.label}</span>
                  <small>{row.detail}</small>
                </p>
              ))}
            </div>
          </div>
        )}
        {journeyPreview && journeyPreview.unequipped.length > 0 && (
          <p className="fineprint">
            Moved to your bag, never deleted: {journeyPreview.unequipped.map((item) => item.name).join(', ')}.
          </p>
        )}
        This is the only step that cannot be undone. The rest of your bag, arts, trades, titles, guild and home stay
        yours.
      </ConfirmDialog>

      <ConfirmDialog
        open={abandonOpen}
        title={`Set aside ${view.constraint?.name ?? 'the vow'}?`}
        confirmLabel="Set the vow aside"
        danger
        busy={game.busy}
        onClose={() => setAbandonOpen(false)}
        onConfirm={() => {
          setAbandonOpen(false);
          void game.act('/api/prestige/abandon', {});
        }}
      >
        The journey continues, and nothing else is lost. This vow will not pay its title.
      </ConfirmDialog>

      <Modal open={renameOpen} onClose={requestCloseRename} title="A new name, same legend">
        <p className="fineprint">
          A name is free: there is no fee, no item and no token, now or later. The Mirror costs nothing, so a rename
          does too.
        </p>
        <ul className="fineprint">
          <li>Your name is {character.name}. You can change it once every {renameView?.cooldownDays ?? 30} days.</li>
          <li>Your first change is immediate.</li>
          <li>The name you leave stays reserved to you. Nobody else can take it.</li>
          <li>Friends, your guild, your mail and your blocks follow you. Old letters keep the name they were sent to.</li>
          <li>A change of letters only (Ash to ash) does not use the 30-day wait.</li>
        </ul>
        {renameView && !renameView.canRename && renameView.nextRenameAt && (
          <p className="fineprint">
            Your next change is on {new Date(renameView.nextRenameAt).toISOString().slice(0, 10)}.
          </p>
        )}
        <label className="fineprint" style={{ display: 'block', marginTop: 8 }}>
          New name
          <input
            value={newName}
            maxLength={16}
            placeholder={character.name}
            disabled={renameBusy || (renameView ? !renameView.canRename : false)}
            onChange={(event) => setNewName(event.target.value)}
            style={{ display: 'block', width: '100%', marginTop: 4 }}
          />
        </label>
        {(renameView?.formerNames?.length ?? 0) > 0 && (
          <div className="fineprint" style={{ marginTop: 8 }}>
            <p style={{ margin: 0 }}>Names you have carried:</p>
            <ul style={{ margin: '4px 0 0 18px' }}>
              {renameView!.formerNames.map((entry, index) => (
                <li key={`${entry.nameLower}-${index}`}>
                  {entry.name} — left on {new Date(entry.renamedAt).toISOString().slice(0, 10)} ({entry.source === 'player' ? 'your rename' : 'an operator\u2019s rename'})
                </li>
              ))}
            </ul>
          </div>
        )}
        {renameView?.formerName && (
          <label className="fineprint" style={{ display: 'block', marginTop: 8 }}>
            <input
              type="checkbox"
              checked={renameView.showFormerName}
              disabled={renameBusy}
              onChange={(event) => void setFormerName(event.target.checked)}
            />{' '}
            Show “formerly {renameView.formerName}” on my public profile. Off by default.
          </label>
        )}
        {renameError && <p className="appearance-mirror-error">{renameError}</p>}
        <div className="modal-actions">
          <button
            className="btn primary"
            disabled={
              renameBusy || !newName.trim() || (renameView ? !renameView.canRename : false)
            }
            onClick={() => void saveRename()}
          >
            {renameBusy ? 'Naming…' : 'Take the name'}
          </button>
          <button className="btn ghost" disabled={renameBusy} onClick={requestCloseRename}>
            Keep {character.name}
          </button>
        </div>
      </Modal>

      {catalog && (
        <Modal open={mirrorOpen} onClose={requestCloseMirror} title="Mirror" wide>
          <p className="fineprint">
            Free and unlimited. Pick a presentation, face, skin and base aura; the server checks every choice. An
            equipped aura effect replaces the base aura until you take it off. Nothing here changes power, gold or
            experience.
          </p>
          <div className="appearance-mirror">
            <AppearancePicker
              catalog={catalog}
              species={character.species}
              picks={mirrorPicks}
              onChange={setMirrorPicks}
              disabled={mirrorBusy}
            />
            <div className="appearance-mirror-preview">
              <AvatarCard
                avatar={previewAvatar({
                  catalog,
                  speciesId: character.species,
                  speciesName: character.speciesName,
                  speciesPalette: character.speciesPalette,
                  name: character.name,
                  picks: mirrorPicks,
                })}
                size="md"
                showTitles={false}
              />
              <small className="fineprint">Live preview</small>
            </div>
          </div>
          {mirrorError && <p className="appearance-mirror-error">{mirrorError}</p>}
          <div className="modal-actions">
            <button className="btn primary" disabled={mirrorBusy} onClick={() => void saveMirror()}>
              {mirrorBusy ? 'Setting the look…' : 'Save look'}
            </button>
            <button className="btn ghost" disabled={mirrorBusy} onClick={requestCloseMirror}>
              Cancel
            </button>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        open={discardRename}
        title="Discard this new name?"
        confirmLabel="Discard name"
        busy={renameBusy}
        onClose={() => setDiscardRename(false)}
        onConfirm={closeRename}
      >
        The name “{newName.trim()}” has not been saved. {character.name} stays your name.
      </ConfirmDialog>

      <ConfirmDialog
        open={discardMirror}
        title="Discard these appearance changes?"
        confirmLabel="Discard changes"
        busy={mirrorBusy}
        onClose={() => setDiscardMirror(false)}
        onConfirm={closeMirror}
      >
        The look you picked in the Mirror has not been saved. {character.name} keeps the current look.
      </ConfirmDialog>
    </div>
  );
}
