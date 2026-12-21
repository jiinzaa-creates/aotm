import type {
  AuraStyle,
  AvatarCustomization,
  AvatarPick,
  AvatarView,
  AvatarWarp,
  CustomizationCatalog,
  CustomizationField,
} from '../types.ts';
import './appearance.css';

/**
 * The appearance controls, shared by character creation and the Mirror.
 *
 * The picker only ever produces option ids. It never builds an art path: the
 * server owns the catalog, so the same markup works on the creation screen
 * (where the species default seeds it) and on the sheet (where the stored look
 * does), and a player cannot point a character at a file of their choosing.
 */
export type AppearancePicks = Record<string, string>;

/** The look a species starts with, straight from the bootstrap catalog. */
export function defaultPicks(catalog: CustomizationCatalog, species: string): AppearancePicks {
  return { ...(catalog.defaults[species] ?? {}) };
}

/** Turns a resolved server view back into ids, so the Mirror opens on the truth. */
export function picksFromView(view: AvatarCustomization | null | undefined): AppearancePicks {
  if (!view) return {};
  const out: AppearancePicks = {};
  for (const field of [
    'presentation',
    'hairStyle',
    'hairColor',
    'eyes',
    'smile',
    'ears',
    'bodyShape',
    'skinTone',
    'auraStyle',
    'auraColor',
  ] as const) {
    const pick = view[field];
    if (pick?.id) out[field] = pick.id;
  }
  return out;
}

function resolvePick(field: CustomizationField, id: string | undefined): AvatarPick {
  const option = field.options.find((entry) => entry.id === id) ?? field.options[0];
  return {
    id: option?.id ?? '',
    label: option?.label ?? '',
    art: option?.art ?? null,
    // The catalog carries one file per option; the server's avatar payload is
    // the only place a fitted variant list comes from.
    candidates: [],
    tint: option?.tint ?? null,
    blend: option?.blend ?? null,
    opacity: option?.opacity ?? null,
  };
}

/**
 * A complete avatar view for a live preview. It has no equipment, no titles and
 * no species feature art, so it shows exactly the face being chosen — the same
 * thing the server would send for a character wearing nothing.
 */
export function previewAvatar({
  catalog,
  speciesId,
  speciesName,
  speciesPalette,
  name,
  picks,
}: {
  catalog: CustomizationCatalog;
  speciesId: string;
  speciesName: string;
  speciesPalette: [string, string];
  name: string;
  picks: AppearancePicks;
}): AvatarView {
  const resolved: Record<string, AvatarPick> = {};
  for (const field of catalog.fields) resolved[field.id] = resolvePick(field, picks[field.id]);
  const defaults = catalog.defaults[speciesId] ?? {};
  const bodyShape = picks.bodyShape ?? defaults.bodyShape ?? resolved.bodyShape?.id ?? 'athletic';
  const presentation = picks.presentation ?? defaults.presentation ?? resolved.presentation?.id ?? 'masculine';
  const variant = catalog.baseVariants?.[speciesId]?.[bodyShape]?.[presentation] ?? null;
  const baseArt = variant?.art ?? null;
  const auraStyle = resolved.auraStyle?.id ?? 'none';
  const auraColor = resolved.auraColor?.tint ?? null;
  // The catalog carries the whole body table, so the Mirror preview warps a
  // drawn hair file onto the build being chosen, exactly as the sheet will.
  const warp: AvatarWarp | undefined = catalog.bodyAnchors
    ? {
        target: `${bodyShape}-${presentation}`,
        slots: catalog.bodyAnchors.slots,
        bodies: catalog.bodyAnchors.bodies,
      }
    : undefined;
  const customization: AvatarCustomization = {
    presentation: resolved.presentation!,
    hairStyle: resolved.hairStyle!,
    hairColor: resolved.hairColor!,
    eyes: resolved.eyes!,
    smile: resolved.smile!,
    ears: resolved.ears!,
    bodyShape: resolved.bodyShape!,
    skinTone: resolved.skinTone!,
    auraStyle: resolved.auraStyle!,
    auraColor: resolved.auraColor!,
    baseArt: baseArt ?? '',
    skinMask: variant?.skinMask ?? null,
    hairAnchor: catalog.hairAnchors?.[speciesId]?.[presentation] ?? { dx: 0, dy: 0, scale: 1 },
    faceAnchor:
      catalog.faceAnchors?.[speciesId]?.[`${bodyShape}-${presentation}`] ?? {
        cx: 256,
        eyeY: 36,
        mouthY: 54,
        headW: 49,
        hairW: 55,
        hairY: 0,
        rigId: `${speciesId}-${bodyShape}-${presentation}`,
        source: 'canonical',
      },
    earsLocked: catalog.earsLocked.includes(speciesId),
  };
  return {
    characterId: 'preview',
    name: name.trim() || 'New legend',
    level: 1,
    speciesId,
    speciesName,
    speciesPalette,
    titles: [],
    equipped: [],
    baseArt,
    customization,
    features: [],
    layers: [],
    chips: [],
    wardrobe: [],
    aura:
      auraStyle === 'none' || !auraColor
        ? { source: 'none', style: 'none', color: null, colors: null }
        : { source: 'base', style: auraStyle as AuraStyle, color: auraColor, colors: null },
    warp,
  };
}

const PICKER_GROUPS: { id: 'identity' | 'face' | 'body' | 'aura'; label: string }[] = [
  { id: 'identity', label: 'Presentation' },
  { id: 'face', label: 'Face and hair' },
  { id: 'body', label: 'Build and skin' },
  { id: 'aura', label: 'Base aura' },
];

export function AppearancePicker({
  catalog,
  species,
  picks,
  onChange,
  disabled = false,
}: {
  catalog: CustomizationCatalog;
  species: string;
  picks: AppearancePicks;
  onChange: (next: AppearancePicks) => void;
  disabled?: boolean;
}) {
  const locked = catalog.earsLocked.includes(species);
  const hasMarks = catalog.fields.some((field) => field.options.some((option) => option.art || option.tint));
  return (
    <div className="appearance-picker">
      {PICKER_GROUPS.map((group) => {
        const fields = catalog.fields.filter((field) => (field.group ?? 'face') === group.id);
        if (fields.length === 0) return null;
        return (
          <section className="appearance-group" key={group.id}>
            <h4 className="appearance-group-title">{group.label}</h4>
            <div className="appearance-group-fields">
              {fields.map((field) => {
                const active = picks[field.id] ?? catalog.defaults[species]?.[field.id];
                const fieldLocked = field.id === 'ears' && locked;
                return (
                  <div className="appearance-field" key={field.id}>
                    <span className="kicker">{field.label}</span>
                    <div className="appearance-options" role="group" aria-label={field.label}>
                      {field.options.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          className={`appearance-option ${active === option.id ? 'active' : ''}`}
                          disabled={disabled || fieldLocked}
                          aria-pressed={active === option.id}
                          onClick={() => onChange({ ...picks, [field.id]: option.id })}
                        >
                          {option.tint && <span className="appearance-swatch" style={{ background: option.tint }} />}
                          {option.art && <span className="appearance-art-dot" aria-hidden="true" />}
                          <span>{option.label}</span>
                        </button>
                      ))}
                    </div>
                    {fieldLocked && (
                      <small className="fineprint">This species grows its own ears, so the shape stays fixed.</small>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      {hasMarks && (
        <p className="fineprint appearance-key">
          A circle marks a colour choice and a diamond marks a drawn art choice. Any other choice has no mark.
        </p>
      )}
    </div>
  );
}
