import { useEffect, useMemo, useState } from 'react';
import { http } from '../api.ts';
import { actionErrorCopy } from '../errors.ts';
import {
  clearCreationDraft,
  readCreationDraft,
  writeCreationDraft,
  type CreationDraft,
} from '../drafts.ts';
import type { AttrKey, Bootstrap, CustomizationCatalog, MeResponse } from '../types.ts';
import { AvatarCard } from '../components/AvatarCard.tsx';
import {
  AppearancePicker,
  defaultPicks,
  previewAvatar,
  type AppearancePicks,
} from '../components/AppearancePicker.tsx';

const ATTR_LABELS: Record<AttrKey, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  agi: 'Agility',
  vit: 'Vitality',
  int: 'Intelligence',
  wis: 'Wisdom',
  per: 'Perception',
  cha: 'Charisma',
  wil: 'Willpower',
  end: 'Endurance',
};

const ATTR_BLURB: Record<AttrKey, string> = {
  str: 'Physical damage and carrying force',
  dex: 'Precision, weapon execution',
  agi: 'Evasion and turn tempo',
  vit: 'Health and survivability',
  int: 'Arcane and technical power',
  wis: 'Energy pool and control',
  per: 'Detection and crit openings',
  cha: 'Social leverage and recruitment',
  wil: 'Mental resistance and technique scale',
  end: 'Stamina and long fights',
};

const ZERO = { str: 0, dex: 0, agi: 0, vit: 0, int: 0, wis: 0, per: 0, cha: 0, wil: 0, end: 0 } as Record<
  AttrKey,
  number
>;

export default function CreationScreen({
  boot,
  userId,
  onCreated,
  onCancel,
}: {
  boot: Bootstrap;
  userId: string;
  onCreated: (me: MeResponse) => void;
  onCancel?: () => void;
}) {
  const [restoredDraft] = useState<CreationDraft | null>(() => {
    try {
      return readCreationDraft(window.localStorage, userId);
    } catch {
      return null;
    }
  });
  const [name, setName] = useState(restoredDraft?.name ?? '');
  const [species, setSpecies] = useState(() => {
    const saved = restoredDraft?.species;
    return saved && boot.species.some((option) => option.id === saved) ? saved : boot.species[0]?.id ?? 'human';
  });
  // Start on an origin that can actually be entered today. A cached bootstrap
  // from an older deploy carries no open flag, and then the old default stands.
  const [origin, setOrigin] = useState(() => {
    const saved = restoredDraft?.origin;
    if (saved && boot.origins.some((option) => option.id === saved && option.open !== false)) return saved;
    const preferred = boot.origins.find((option) => option.id === 'verdant-frontier' && option.open !== false);
    return preferred?.id ?? boot.origins.find((option) => option.open !== false)?.id ?? 'verdant-frontier';
  });
  const [background, setBackground] = useState(() => {
    const saved = restoredDraft?.background;
    return saved && boot.backgrounds.some((option) => option.id === saved) ? saved : boot.backgrounds[0]?.id ?? 'street-orphan';
  });
  const [alignment, setAlignment] = useState<'order' | 'balance' | 'chaos'>(restoredDraft?.alignment ?? 'balance');
  const [alloc, setAlloc] = useState<Record<AttrKey, number>>(() => {
    const out = { ...ZERO };
    const saved = restoredDraft?.alloc;
    if (saved) {
      for (const key of boot.attributeKeys) {
        const value = saved[key];
        if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10) out[key] = value;
      }
    }
    const total = Object.values(out).reduce((sum, value) => sum + value, 0);
    return total <= 10 ? out : { ...ZERO };
  });
  // The appearance catalog ships with the bootstrap. A cached bootstrap from an
  // older deploy may not carry it, so the step hides rather than crashes and the
  // character is created with its species default look.
  const catalog = (boot.customization as CustomizationCatalog | undefined) ?? null;
  const [picks, setPicks] = useState<AppearancePicks>(() => {
    if (!catalog) return {};
    const base = defaultPicks(catalog, species);
    const saved = restoredDraft?.picks;
    if (!saved) return base;
    const out = { ...base };
    for (const field of catalog.fields) {
      const value = saved[field.id];
      if (typeof value === 'string' && field.options.some((option) => option.id === value)) out[field.id] = value;
    }
    return out;
  });
  const [draftSaved, setDraftSaved] = useState(() => {
    try {
      return Boolean(window.localStorage);
    } catch {
      return false;
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let saved = false;
    try {
      saved = writeCreationDraft(window.localStorage, userId, {
        name,
        species,
        origin,
        background,
        alignment,
        alloc,
        picks,
      });
    } catch {
      saved = false;
    }
    setDraftSaved(saved);
  }, [userId, name, species, origin, background, alignment, alloc, picks]);

  const selectedSpecies = boot.species.find((s) => s.id === species)!;
  const selectedBackground = boot.backgrounds.find((b) => b.id === background)!;
  const selectedOrigin = boot.origins.find((o) => o.id === origin)!;
  const spent = Object.values(alloc).reduce((sum, v) => sum + v, 0);
  const remaining = 10 - spent;

  const preview = useMemo(() => {
    const out = {} as Record<AttrKey, number>;
    for (const key of boot.attributeKeys) {
      out[key] =
        5 +
        alloc[key] +
        (selectedSpecies.modifiers[key] ?? 0) +
        (selectedSpecies.trait.effect[key] ?? 0) +
        (selectedBackground.modifiers[key] ?? 0) +
        (selectedOrigin.perk === '+1 to all attributes' ? 1 : 0) +
        (selectedOrigin.perk.toLowerCase() === `+1 ${ATTR_LABELS[key].toLowerCase()}` ? 1 : 0);
    }
    return out;
  }, [alloc, boot.attributeKeys, selectedBackground, selectedOrigin, selectedSpecies]);

  function adjust(key: AttrKey, delta: number) {
    const next = alloc[key] + delta;
    if (next < 0 || next > 10) return;
    if (delta > 0 && remaining <= 0) return;
    setAlloc((prev) => ({ ...prev, [key]: next }));
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await http('/api/characters', {
        name,
        species,
        origin,
        background,
        alignment,
        attributes: alloc,
        appearance: catalog ? picks : undefined,
      });
      try {
        clearCreationDraft(window.localStorage);
      } catch {
        /* the draft is a courtesy; the character already exists */
      }
      const me = await http<MeResponse>('/api/me');
      onCreated(me);
    } catch (err) {
      setError(actionErrorCopy(err, 'The multiverse refused the paperwork.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="creation">
      <header className="creation-head">
        <div>
          <p className="kicker">step into the collapse</p>
          <h1 className="display">Forge a legend</h1>
          <p className="lede">
            Your origin decides where you wake up and adds gold. Your species and background decide what you carry.
            Every new legend also starts with 3 Minor Healing Draughts. Everything after that is earned — the server
            rolls your rare potential, not you.
          </p>
          <p className="fineprint" role="status">
            {draftSaved
              ? 'Your choices are kept in this browser for 24 hours, tied to this account. A refresh or a taken name keeps them.'
              : 'This browser will not keep a draft. A refresh or leaving this screen will lose your choices.'}
          </p>
        </div>
        {onCancel && (
          <button className="btn ghost" onClick={onCancel} title="Your draft stays in this browser for 24 hours.">
            Back to characters
          </button>
        )}
      </header>

      <div className="creation-grid">
        <section className="panel">
          <h2 className="panel-title">Identity</h2>
          <label className="field">
            <span>Character name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={16}
              placeholder="e.g. Vael Ashward"
            />
            <small>3–16 letters; may include spaces, hyphens or apostrophes.</small>
          </label>

          <p className="kicker mt">Alignment</p>
          <div className="segmented">
            {(['order', 'balance', 'chaos'] as const).map((value) => (
              <button
                key={value}
                className={alignment === value ? 'active' : ''}
                aria-pressed={alignment === value}
                onClick={() => setAlignment(value)}
              >
                {value}
              </button>
            ))}
          </div>
          <p className="fineprint">
            {alignment === 'order'
              ? 'Order gains reputation faster with institutions and pays more at their vendors.'
              : alignment === 'chaos'
                ? 'Chaos earns trust among outlaws and heretics, and suspicion everywhere else.'
                : 'Balance shifts reputation more slowly but is never turned away at the door.'}
          </p>
        </section>

        <section className="panel">
          <h2 className="panel-title">Origin world</h2>
          <p className="fineprint">Where the collapse deposits you. It sets your starting city and a small perk.</p>
          <div className="choice-list scroll">
            {boot.origins.map((option) => {
              const closed = option.open === false;
              return (
                <button
                  key={option.id}
                  className={`choice ${origin === option.id ? 'active' : ''} ${closed ? 'closed' : ''}`}
                  aria-pressed={origin === option.id}
                  disabled={closed}
                  title={closed ? `${option.name} is closed until ${option.opensOn}.` : undefined}
                  onClick={() => setOrigin(option.id)}
                >
                  <span className="choice-title">{option.name}</span>
                  <span className="choice-body">{option.description}</span>
                  <span className="choice-perk">
                    {option.perk} · {option.gold} gold
                  </span>
                  {closed && <span className="choice-perk">Closed until {option.opensOn}</span>}
                </button>
              );
            })}
          </div>
        </section>

        <section className="panel wide">
          <h2 className="panel-title">Species</h2>
          <p className="fineprint">
            Every species carries an innate trait and an affinity: arts of that tree cost 25% less to train. It also
            carries a born strength, a percentage of the attributes you finish with.
          </p>
          <div className="species-grid">
            {boot.species.map((option) => (
              <button
                key={option.id}
                className={`species-card ${species === option.id ? 'active' : ''}`}
                aria-pressed={species === option.id}
                style={{ borderColor: species === option.id ? option.palette[0] : undefined }}
                onClick={() => {
                  setSpecies(option.id);
                  // A new species starts from its own look, not the last one's.
                  if (catalog) setPicks(defaultPicks(catalog, option.id));
                }}
              >
                <span
                  className="species-swatch"
                  style={{ background: `linear-gradient(135deg, ${option.palette[0]}, ${option.palette[1]})` }}
                />
                <span className="species-name">{option.name}</span>
                <span className="species-desc">{option.description}</span>
                <span className="species-trait">
                  <strong>{option.trait.name}</strong> · affinity {option.affinity}
                </span>
                <span className="species-percent">{option.percentText}</span>
              </button>
            ))}
          </div>
        </section>

        {catalog && (
          <section className="panel wide appearance-step">
            <h2 className="panel-title">
              Appearance <span className="fineprint">optional</span>
            </h2>
            <p className="fineprint">
              Presentation, hair, eyes, expression, ears, build, skin and a free base aura. Change nothing and your
              species look is used. Every option is free and can be changed later at the Mirror on your character sheet.
            </p>
            <div className="appearance-mirror">
              <AppearancePicker catalog={catalog} species={species} picks={picks} onChange={setPicks} disabled={busy} />
              <div className="appearance-mirror-preview">
                <AvatarCard
                  avatar={previewAvatar({
                    catalog,
                    speciesId: selectedSpecies.id,
                    speciesName: selectedSpecies.name,
                    speciesPalette: selectedSpecies.palette,
                    name,
                    picks,
                  })}
                  size="md"
                  showTitles={false}
                />
                <small className="fineprint">
                  Live preview · the same layered card the game draws. Art that is not drawn yet falls back to the
                  sigil.
                </small>
              </div>
            </div>
          </section>
        )}

        <section className="panel">
          <h2 className="panel-title">Background</h2>
          <div className="choice-list">
            {boot.backgrounds.map((option) => (
              <button
                key={option.id}
                className={`choice ${background === option.id ? 'active' : ''}`}
                aria-pressed={background === option.id}
                onClick={() => setBackground(option.id)}
              >
                <span className="choice-title">{option.name}</span>
                <span className="choice-body">{option.description}</span>
                <span className="choice-perk">
                  {Object.entries(option.modifiers)
                    .map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${ATTR_LABELS[k as AttrKey]}`)
                    .join(' · ')}{' '}
                  · {option.gold} gold
                </span>
                <span className="choice-perk">
                  Starts with {option.abilityName ?? option.ability} and an uncommon{' '}
                  {option.itemName ?? option.itemTemplate}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="panel">
          <h2 className="panel-title">
            Attributes <span className="accent mono">{remaining} points left</span>
          </h2>
          <div className="attr-alloc">
            {boot.attributeKeys.map((key) => (
              <div key={key} className="attr-row" title={ATTR_BLURB[key]}>
                <div className="attr-label">
                  <strong>{ATTR_LABELS[key]}</strong>
                  <small>{ATTR_BLURB[key]}</small>
                </div>
                <div className="attr-controls">
                  <button className="btn tiny ghost" onClick={() => adjust(key, -1)} disabled={alloc[key] <= 0}>
                    −
                  </button>
                  <span className="attr-value mono">{preview[key]}</span>
                  <button className="btn tiny ghost" onClick={() => adjust(key, 1)} disabled={remaining <= 0}>
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
          <p className="fineprint">
            Base 5 in each attribute, plus species, trait and background modifiers. Ten free points to place; fate adds
            its own roll when you arrive.
          </p>
        </section>
      </div>

      <footer className="creation-footer">
        <div className="creation-summary">
          <span className="mono">{name.trim() || 'Unnamed'}</span>
          <span className="dot">·</span>
          <span>{selectedSpecies.name}</span>
          <span className="dot">·</span>
          <span>{selectedBackground.name}</span>
          <span className="dot">·</span>
          <span>{selectedOrigin.name}</span>
          <span className={`chip ${remaining === 0 ? 'ok' : ''}`}>
            {remaining === 0 ? 'build complete' : `${remaining} unspent`}
          </span>
        </div>
        {error && <p className="form-error">{error}</p>}
        <button className="btn primary" disabled={busy || remaining !== 0 || name.trim().length < 3} onClick={submit}>
          {busy ? 'Writing you into the ledger…' : 'Enter the multiverse'}
        </button>
      </footer>
    </div>
  );
}
