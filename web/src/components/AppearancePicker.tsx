import type {
  AvatarCustomization,
  AvatarPick,
  AvatarView,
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
  for (const field of ['hairStyle', 'hairColor', 'eyes', 'smile', 'ears', 'bodyShape', 'skinTone'] as const) {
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
    tint: option?.tint ?? null,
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
  const baseArt = catalog.bases[speciesId]?.[picks.bodyShape ?? ''] ?? null;
  const customization: AvatarCustomization = {
    hairStyle: resolved.hairStyle!,
    hairColor: resolved.hairColor!,
    eyes: resolved.eyes!,
    smile: resolved.smile!,
    ears: resolved.ears!,
    bodyShape: resolved.bodyShape!,
    skinTone: resolved.skinTone!,
    baseArt: baseArt ?? '',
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
  };
}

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
  return (
    <div className="appearance-picker">
      {catalog.fields.map((field) => {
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
  );
}
