/**
 * Character customization: the face, hair, ears, build and skin a player picks.
 *
 * This file is data only. Every option is a fixed id with a label, and either
 * one art file under `web/public/art/avatar/` or a tint the client applies. The
 * client sends ids, never paths; the server resolves the art here, so a player
 * cannot point a character at a file of their choosing.
 *
 * Nothing here touches a stat. A point of customization is a look, not a bonus:
 * the fields below carry no attribute, power, health or gold value, and
 * `customizationContentErrors()` fails the boot if one ever grows one.
 *
 * Missing art is allowed. A pick whose file is not drawn yet still resolves to a
 * path, and the avatar card hides a layer that fails to load, so every character
 * renders today with the sigil underneath.
 */
// Content must load without the server runtime: `http.ts` pulls in config, and
// `content/index.ts` is imported by the release script before any env is valid.
import { HttpError } from '../errors.ts';
import { SPECIES } from './species.ts';
import { ITEM_TEMPLATES } from './items.ts';
import { AVATAR_ART_PATH, AVATAR_SLUG, avatarCandidates, customCandidates } from './avatarart.ts';
import { SLOT_ANCHORS, anchorCatalog } from './bodyanchors.ts';
import { faceAnchorFor, type ResolvedFaceAnchor } from './faceanchors.ts';

/** The fixed draw order the avatar card composites in. */
export const CUSTOM_LAYERS = [
  'base',
  'skin',
  'ears',
  'eyes',
  'smile',
  'hair',
  'features',
  'equipment',
  'weapon',
  'aura',
  'frame',
] as const;

export type Presentation = 'masculine' | 'feminine' | 'androgynous';
export const PRESENTATIONS: Presentation[] = ['masculine', 'feminine', 'androgynous'];

export type AuraStyle = 'none' | 'glow' | 'flames' | 'orbit' | 'halo-ring';
export const AURA_STYLES: AuraStyle[] = ['none', 'glow', 'flames', 'orbit', 'halo-ring'];

export type CustomFieldId =
  | 'presentation'
  | 'hairStyle'
  | 'hairColor'
  | 'eyes'
  | 'smile'
  | 'ears'
  | 'bodyShape'
  | 'skinTone'
  | 'auraStyle'
  | 'auraColor';
export const CUSTOM_FIELDS: CustomFieldId[] = [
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
];

export interface CustomOptionDef {
  id: string;
  label: string;
  /** A PNG under `web/public/art/avatar/`. Absent when the pick is a tint. */
  art?: string;
  /** A `#rrggbb` colour the client applies. Absent when the pick is a file. */
  tint?: string;
  /** Skin only: how the masked skin colour meets the base. */
  blend?: 'multiply' | 'overlay';
  /** Skin only: full strength is 1; the client reads this with the blend. */
  opacity?: number;
}

export interface CustomFieldDef {
  id: CustomFieldId;
  label: string;
  /**
   * What the client does with a pick: draw a file (`art`), recolour another
   * layer (`tint`), or swap the base body (`base`, whose file depends on the
   * species as well as the build).
   */
  kind: 'art' | 'tint' | 'base' | 'aura';
  /** Where in the fixed layer order the pick belongs. */
  layer: (typeof CUSTOM_LAYERS)[number];
  /** Optional picker grouping, so ten fields stay readable. */
  group?: 'identity' | 'face' | 'body' | 'aura';
  options: CustomOptionDef[];
}

/**
 * Hair changes shape with one mask file per style; the colour is a tint the
 * client applies to that mask, so eight styles and eight colours need eight
 * files, not sixty-four.
 */
const HAIR_STYLES: CustomOptionDef[] = [
  { id: 'short', label: 'Short crop', art: 'custom/hair-short.png' },
  { id: 'long', label: 'Long', art: 'custom/hair-long.png' },
  { id: 'tied', label: 'Tied back', art: 'custom/hair-tied.png' },
  { id: 'spiked', label: 'Spiked', art: 'custom/hair-spiked.png' },
  { id: 'shaved', label: 'Shaved', art: 'custom/hair-shaved.png' },
  { id: 'braided', label: 'Braided', art: 'custom/hair-braided.png' },
  { id: 'wild', label: 'Wild', art: 'custom/hair-wild.png' },
  { id: 'topknot', label: 'Topknot', art: 'custom/hair-topknot.png' },
];

const HAIR_COLORS: CustomOptionDef[] = [
  { id: 'black', label: 'Black', tint: '#14131a' },
  { id: 'brown', label: 'Brown', tint: '#5a3825' },
  { id: 'blonde', label: 'Blonde', tint: '#d9b26a' },
  { id: 'red', label: 'Red', tint: '#a83a22' },
  { id: 'white', label: 'White', tint: '#e8e6e1' },
  { id: 'blue', label: 'Blue', tint: '#3f6fb5' },
  { id: 'violet', label: 'Violet', tint: '#7a4fb3' },
  { id: 'green', label: 'Green', tint: '#3f7d4a' },
];

/**
 * Eyes carry the shape and the colour in one file: six options, six files, so
 * a glowing eye or a two-tone pair is a real drawing rather than a filter.
 */
const EYES: CustomOptionDef[] = [
  { id: 'round', label: 'Round', art: 'custom/eyes-round.png' },
  { id: 'sharp', label: 'Sharp', art: 'custom/eyes-sharp.png' },
  { id: 'narrow', label: 'Narrow', art: 'custom/eyes-narrow.png' },
  { id: 'wide', label: 'Wide', art: 'custom/eyes-wide.png' },
  { id: 'glowing', label: 'Glowing', art: 'custom/eyes-glowing.png' },
  { id: 'heterochromia', label: 'Two-tone', art: 'custom/eyes-heterochromia.png' },
];

const SMILES: CustomOptionDef[] = [
  { id: 'smile', label: 'Smile', art: 'custom/smile-smile.png' },
  { id: 'grin', label: 'Grin', art: 'custom/smile-grin.png' },
  { id: 'serious', label: 'Serious', art: 'custom/smile-serious.png' },
  { id: 'smirk', label: 'Smirk', art: 'custom/smile-smirk.png' },
  { id: 'open', label: 'Open laugh', art: 'custom/smile-open.png' },
  { id: 'neutral', label: 'Neutral', art: 'custom/smile-neutral.png' },
];

/**
 * Ears sit on the body layer. Beastkin and Moonhowl already carry ears as a
 * species feature, so their own ears win and a conflicting pick is refused.
 */
const EARS: CustomOptionDef[] = [
  { id: 'human', label: 'Human', art: 'custom/ears-human.png' },
  { id: 'pointed', label: 'Pointed', art: 'custom/ears-pointed.png' },
  { id: 'long', label: 'Long', art: 'custom/ears-long.png' },
  { id: 'small', label: 'Small and round', art: 'custom/ears-small.png' },
];

const PRESENTATION_OPTIONS: CustomOptionDef[] = [
  { id: 'masculine', label: 'Masculine' },
  { id: 'feminine', label: 'Feminine' },
  { id: 'androgynous', label: 'Androgynous' },
];

const BODY_SHAPES: CustomOptionDef[] = [
  { id: 'slim', label: 'Slim' },
  { id: 'athletic', label: 'Athletic' },
  { id: 'broad', label: 'Broad' },
  { id: 'stocky', label: 'Stocky' },
];

/** Stable build ids, in catalog order. Fitted art is named after them. */
export const BODY_SHAPE_IDS: string[] = BODY_SHAPES.map((shape) => shape.id);

/** The face picks that carry a presentation variant of their art. */
export const FITTED_PICK_FIELDS = ['hairStyle', 'eyes', 'smile'] as const;

/**
 * Six stable ids. Deep tones multiply on a light base; porcelain and fair use
 * overlay so they stay visible on a dark base. The client draws the colour at
 * full strength through the base skin mask, never over the whole silhouette.
 */
const SKIN_TONES: CustomOptionDef[] = [
  { id: 'porcelain', label: 'Porcelain', tint: '#f2d6c2', blend: 'overlay', opacity: 1 },
  { id: 'fair', label: 'Fair', tint: '#e5b79b', blend: 'overlay', opacity: 1 },
  { id: 'tan', label: 'Tan', tint: '#c98d63', blend: 'multiply', opacity: 1 },
  { id: 'bronze', label: 'Bronze', tint: '#a0663f', blend: 'multiply', opacity: 1 },
  { id: 'brown', label: 'Brown', tint: '#6e4530', blend: 'multiply', opacity: 1 },
  { id: 'deep', label: 'Deep', tint: '#4a2c1f', blend: 'multiply', opacity: 1 },
];

const AURA_STYLE_OPTIONS: CustomOptionDef[] = [
  { id: 'none', label: 'None' },
  { id: 'glow', label: 'Glow' },
  { id: 'flames', label: 'Flames' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'halo-ring', label: 'Halo ring' },
];

const AURA_COLORS: CustomOptionDef[] = [
  { id: 'gold', label: 'Gold', tint: '#f6c453' },
  { id: 'ember', label: 'Ember', tint: '#ff7a45' },
  { id: 'frost', label: 'Frost', tint: '#8fd8ff' },
  { id: 'verdant', label: 'Verdant', tint: '#6fe3a1' },
  { id: 'violet', label: 'Violet', tint: '#b58cff' },
  { id: 'rose', label: 'Rose', tint: '#ff8fb8' },
  { id: 'void', label: 'Void', tint: '#8a7dff' },
  { id: 'white', label: 'White', tint: '#f4f0e6' },
];

export const CUSTOM_FIELD_DEFS: CustomFieldDef[] = [
  { id: 'presentation', label: 'Presentation', kind: 'base', layer: 'base', group: 'identity', options: PRESENTATION_OPTIONS },
  { id: 'hairStyle', label: 'Hair', kind: 'art', layer: 'hair', group: 'face', options: HAIR_STYLES },
  { id: 'hairColor', label: 'Hair colour', kind: 'tint', layer: 'hair', group: 'face', options: HAIR_COLORS },
  { id: 'eyes', label: 'Eyes', kind: 'art', layer: 'eyes', group: 'face', options: EYES },
  { id: 'smile', label: 'Expression', kind: 'art', layer: 'smile', group: 'face', options: SMILES },
  { id: 'ears', label: 'Ears', kind: 'art', layer: 'ears', group: 'face', options: EARS },
  { id: 'bodyShape', label: 'Build', kind: 'base', layer: 'base', group: 'body', options: BODY_SHAPES },
  { id: 'skinTone', label: 'Skin tone', kind: 'tint', layer: 'skin', group: 'body', options: SKIN_TONES },
  { id: 'auraStyle', label: 'Aura', kind: 'aura', layer: 'aura', group: 'aura', options: AURA_STYLE_OPTIONS },
  { id: 'auraColor', label: 'Aura colour', kind: 'tint', layer: 'aura', group: 'aura', options: AURA_COLORS },
];

export const CUSTOM_FIELD_BY_ID = new Map(CUSTOM_FIELD_DEFS.map((field) => [field.id, field]));

export function customOption(field: CustomFieldId, id: string): CustomOptionDef | undefined {
  return CUSTOM_FIELD_BY_ID.get(field)?.options.find((option) => option.id === id);
}

/** A full look: every field always has an id, because defaults fill the rest. */
export type Customization = Record<CustomFieldId, string>;

/**
 * Species whose anatomy already defines the ears. Their default is pointed and
 * a player pick is refused, because the art cannot grow two sets of ears.
 */
export const EARS_LOCKED_SPECIES = ['beastkin', 'moonhowl'] as const;

export function earsLocked(speciesId: string): boolean {
  return (EARS_LOCKED_SPECIES as readonly string[]).includes(speciesId);
}

/** The pre-Batch-38 fields. The new presentation and aura fields have defaults. */
type BaseLook = Omit<Customization, 'presentation' | 'auraStyle' | 'auraColor'>;

/** Every species gets a look of its own, so a new character is never blank. */
const SPECIES_LOOKS: Record<string, BaseLook> = {
  human: {
    hairStyle: 'short',
    hairColor: 'black',
    eyes: 'round',
    smile: 'neutral',
    ears: 'human',
    bodyShape: 'athletic',
    skinTone: 'fair',
  },
  vaelin: {
    hairStyle: 'wild',
    hairColor: 'red',
    eyes: 'sharp',
    smile: 'serious',
    ears: 'human',
    bodyShape: 'athletic',
    skinTone: 'tan',
  },
  veyra: {
    hairStyle: 'short',
    hairColor: 'white',
    eyes: 'narrow',
    smile: 'serious',
    ears: 'human',
    bodyShape: 'athletic',
    skinTone: 'fair',
  },
  demonborn: {
    hairStyle: 'wild',
    hairColor: 'black',
    eyes: 'sharp',
    smile: 'smirk',
    ears: 'pointed',
    bodyShape: 'broad',
    skinTone: 'bronze',
  },
  seraphim: {
    hairStyle: 'long',
    hairColor: 'blonde',
    eyes: 'round',
    smile: 'smile',
    ears: 'human',
    bodyShape: 'athletic',
    skinTone: 'fair',
  },
  nightblood: {
    hairStyle: 'tied',
    hairColor: 'black',
    eyes: 'sharp',
    smile: 'smirk',
    ears: 'human',
    bodyShape: 'athletic',
    skinTone: 'porcelain',
  },
  moonhowl: {
    hairStyle: 'wild',
    hairColor: 'brown',
    eyes: 'sharp',
    smile: 'grin',
    ears: 'pointed',
    bodyShape: 'broad',
    skinTone: 'tan',
  },
  sylvan: {
    hairStyle: 'long',
    hairColor: 'green',
    eyes: 'narrow',
    smile: 'neutral',
    ears: 'pointed',
    bodyShape: 'athletic',
    skinTone: 'fair',
  },
  deepstone: {
    hairStyle: 'braided',
    hairColor: 'red',
    eyes: 'round',
    smile: 'serious',
    ears: 'human',
    bodyShape: 'stocky',
    skinTone: 'tan',
  },
  beastkin: {
    hairStyle: 'wild',
    hairColor: 'brown',
    eyes: 'round',
    smile: 'grin',
    ears: 'pointed',
    bodyShape: 'athletic',
    skinTone: 'bronze',
  },
  synthetic: {
    hairStyle: 'shaved',
    hairColor: 'white',
    eyes: 'glowing',
    smile: 'neutral',
    ears: 'small',
    bodyShape: 'athletic',
    skinTone: 'porcelain',
  },
  revenant: {
    hairStyle: 'tied',
    hairColor: 'white',
    eyes: 'narrow',
    smile: 'neutral',
    ears: 'human',
    bodyShape: 'athletic',
    skinTone: 'fair',
  },
  umbral: {
    hairStyle: 'wild',
    hairColor: 'violet',
    eyes: 'glowing',
    smile: 'neutral',
    ears: 'pointed',
    bodyShape: 'athletic',
    skinTone: 'deep',
  },
  celestial: {
    hairStyle: 'long',
    hairColor: 'blonde',
    eyes: 'glowing',
    smile: 'smile',
    ears: 'human',
    bodyShape: 'athletic',
    skinTone: 'fair',
  },
};

const FALLBACK_LOOK: BaseLook = {
  hairStyle: 'short',
  hairColor: 'black',
  eyes: 'round',
  smile: 'neutral',
  ears: 'human',
  bodyShape: 'athletic',
  skinTone: 'fair',
};

export function defaultCustomization(speciesId: string): Customization {
  return {
    presentation: 'masculine',
    auraStyle: 'none',
    auraColor: 'gold',
    ...(SPECIES_LOOKS[speciesId] ?? FALLBACK_LOOK),
  };
}

/**
 * The presentation base is the new contract: a blank face, so the eyes and
 * expression layers are the only face features. The legacy base still carries a
 * face and is only a fallback when the new file has not shipped yet.
 */
export function baseArtFor(speciesId: string, bodyShape: string, presentation: Presentation = 'masculine'): string {
  return `bases/${speciesId}-${bodyShape}-${presentation}.png`;
}

/** The old file, kept as the second step of the fallback chain. */
export function legacyBaseArtFor(speciesId: string, bodyShape: string): string {
  return `bases/${speciesId}-${bodyShape}.png`;
}

/** The skin-only mask for the presentation base. No mask means no skin tint. */
export function skinMaskFor(speciesId: string, bodyShape: string, presentation: Presentation): string {
  return `bases/${speciesId}-${bodyShape}-${presentation}-skinmask.png`;
}

export interface HairAnchor {
  /** Percent of the 512 art square, so one value fits every card size. */
  dx: number;
  dy: number;
  scale: number;
}

const PRESENTATION_HAIR_ANCHORS: Record<Presentation, HairAnchor> = {
  masculine: { dx: 0, dy: 0, scale: 1 },
  feminine: { dx: 0, dy: -1.2, scale: 1.02 },
  androgynous: { dx: 0, dy: -0.6, scale: 1.01 },
};

/** Muse tunes these against the art; a species may override any presentation. */
const SPECIES_HAIR_ANCHORS: Record<string, Partial<Record<Presentation, HairAnchor>>> = {
  demonborn: { masculine: { dx: 0.6, dy: -1.4, scale: 1.03 }, feminine: { dx: 0.6, dy: -2.4, scale: 1.05 } },
  moonhowl: { masculine: { dx: 0, dy: -2, scale: 1.04 }, feminine: { dx: 0, dy: -3, scale: 1.06 } },
  beastkin: { masculine: { dx: 0, dy: -1.8, scale: 1.03 }, feminine: { dx: 0, dy: -2.8, scale: 1.05 } },
  deepstone: { masculine: { dx: 0, dy: 0.8, scale: 1.02 }, feminine: { dx: 0, dy: -0.4, scale: 1.04 } },
};

export function hairAnchorFor(speciesId: string, presentation: Presentation): HairAnchor {
  const safe = PRESENTATIONS.includes(presentation) ? presentation : 'masculine';
  return SPECIES_HAIR_ANCHORS[speciesId]?.[safe] ?? PRESENTATION_HAIR_ANCHORS[safe];
}

/** What the client draws for one field: a resolved id, label, file and tint. */
export interface CustomPickView {
  id: string;
  label: string;
  art: string | null;
  /**
   * Ordered files for this pick, most specific first. Empty for a tint or a
   * pick with no art; the card then draws nothing for it.
   */
  candidates: string[];
  tint: string | null;
  /** Skin only, so the client does not guess a blend. */
  blend: 'multiply' | 'overlay' | null;
  opacity: number | null;
}

export interface AvatarCustomizationView {
  /**
   * Where the generic face sits on this rig's drawn head, in art pixels. The
   * client places eyes, smile, ears and hair from it with one translate and one
   * uniform scale; see `shared/faceanchor.ts`.
   */
  faceAnchor: ResolvedFaceAnchor;
  presentation: CustomPickView;
  hairStyle: CustomPickView;
  hairColor: CustomPickView;
  eyes: CustomPickView;
  smile: CustomPickView;
  ears: CustomPickView;
  bodyShape: CustomPickView;
  skinTone: CustomPickView;
  auraStyle: CustomPickView;
  auraColor: CustomPickView;
  /** The new blank-face base. Missing files fall back to `baseFallbackArt`. */
  baseArt: string;
  /** The old base, which carries a face; hide eyes and expression over it. */
  baseFallbackArt: string;
  /** Skin-only mask. Null when no mask ships, so no tint is drawn. */
  skinMask: string | null;
  /** Server-provided hair placement for this species and presentation. */
  hairAnchor: HairAnchor;
  /** True when the species fixes the ears and a pick is refused. */
  earsLocked: boolean;
}

function pickView(field: CustomFieldId, id: string): CustomPickView {
  const option = customOption(field, id) ?? CUSTOM_FIELD_BY_ID.get(field)!.options[0]!;
  return {
    id: option.id,
    label: option.label,
    art: option.art ?? null,
    candidates: [],
    tint: option.tint ?? null,
    blend: option.blend ?? null,
    opacity: option.opacity ?? null,
  };
}

/** A face pick, with the fitted file first and the plain file last. */
function fittedPick(field: (typeof FITTED_PICK_FIELDS)[number], id: string, presentation: string): CustomPickView {
  const pick = pickView(field, id);
  return { ...pick, candidates: pick.art ? customCandidates(pick.art, presentation) : [] };
}

/** Resolves a stored or partial look into the complete view the card draws. */
export function customizationView(speciesId: string, look: Partial<Customization>): AvatarCustomizationView {
  const full = { ...defaultCustomization(speciesId) };
  for (const field of CUSTOM_FIELDS) {
    const value = look[field];
    if (typeof value === 'string' && customOption(field, value)) full[field] = value;
  }
  const presentationPick = pickView('presentation', full.presentation);
  const presentation = presentationPick.id as Presentation;
  return {
    presentation: presentationPick,
    hairStyle: fittedPick('hairStyle', full.hairStyle, presentation),
    hairColor: pickView('hairColor', full.hairColor),
    eyes: fittedPick('eyes', full.eyes, presentation),
    smile: fittedPick('smile', full.smile, presentation),
    ears: pickView('ears', full.ears),
    bodyShape: pickView('bodyShape', full.bodyShape),
    skinTone: pickView('skinTone', full.skinTone),
    auraStyle: pickView('auraStyle', full.auraStyle),
    auraColor: pickView('auraColor', full.auraColor),
    baseArt: baseArtFor(speciesId, full.bodyShape, presentation),
    baseFallbackArt: legacyBaseArtFor(speciesId, full.bodyShape),
    skinMask: skinMaskFor(speciesId, full.bodyShape, presentation),
    hairAnchor: hairAnchorFor(speciesId, presentation),
    faceAnchor: faceAnchorFor(speciesId, full.bodyShape, presentation),
    earsLocked: earsLocked(speciesId),
  };
}

/**
 * Merges a player's pick over what is stored and over the species defaults.
 *
 * Everything is checked here: an unknown field name, an unknown option id, a
 * value that is not a string, or ears the species already owns all raise a 400
 * with a code the client can act on. A missing field keeps what was there.
 */
export function normalizeCustomization(
  speciesId: string,
  current: Partial<Customization>,
  patch: unknown,
): Customization {
  const look: Customization = { ...defaultCustomization(speciesId), ...current };
  if (patch === undefined || patch === null) return look;
  if (typeof patch !== 'object' || Array.isArray(patch)) {
    throw new HttpError(400, 'Appearance must be an object of option ids.', 'bad_customization');
  }
  const entries = Object.entries(patch as Record<string, unknown>);
  if (entries.length === 0) return look;

  for (const [field, value] of entries) {
    if (!CUSTOM_FIELDS.includes(field as CustomFieldId)) {
      throw new HttpError(400, `Unknown appearance field: ${field}.`, 'bad_customization');
    }
    if (typeof value !== 'string') {
      throw new HttpError(400, `Appearance field ${field} must be an option id.`, 'bad_customization');
    }
    if (!customOption(field as CustomFieldId, value)) {
      throw new HttpError(400, `Unknown ${field} option: ${value}.`, 'bad_customization');
    }
    if (field === 'ears' && earsLocked(speciesId) && value !== defaultCustomization(speciesId).ears) {
      throw new HttpError(
        400,
        'That species already has its own ears, so the ear shape cannot be changed.',
        'species_ears',
      );
    }
    look[field as CustomFieldId] = value;
  }
  return look;
}

/** The stored pick of a character with a row, or nothing when it has none. */
export function storedCustomization(raw: string | null): Partial<Customization> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Partial<Customization> = {};
    for (const field of CUSTOM_FIELDS) {
      const value = (parsed as Record<string, unknown>)[field];
      if (typeof value === 'string') out[field] = value;
    }
    return out;
  } catch {
    return {};
  }
}

const ART_PATH = /^[a-z0-9-]+\/[a-z0-9-]+\.png$/;
const HEX = /^#[0-9a-f]{6}$/i;
const OPTION_ID = /^[a-z][a-z0-9-]*$/;

/** Counts the batch promises. A missing option is a boot failure. */
const EXPECTED_COUNTS: Partial<Record<CustomFieldId, number>> = {
  presentation: 3,
  hairStyle: 8,
  hairColor: 8,
  eyes: 6,
  smile: 6,
  ears: 4,
  bodyShape: 4,
  skinTone: 6,
  auraStyle: 5,
  auraColor: 8,
};

/**
 * Boot checks for the customization catalog: one unique id per option, art that
 * stays inside the avatar tree, a layer from the fixed order, and a default for
 * every species that uses a real option.
 */
export function customizationContentErrors(): string[] {
  const errors: string[] = [];
  for (const field of CUSTOM_FIELD_DEFS) {
    const count = EXPECTED_COUNTS[field.id];
    if (count !== undefined && field.options.length !== count) {
      errors.push(`Customization ${field.id} needs ${count} options, not ${field.options.length}`);
    }
    const seen = new Set<string>();
    for (const option of field.options) {
      if (seen.has(option.id)) errors.push(`Customization ${field.id} lists ${option.id} twice`);
      seen.add(option.id);
      if (!OPTION_ID.test(option.id)) errors.push(`Customization ${field.id} has an invalid id ${option.id}`);
      if (option.label.trim().length === 0 || option.label.length > 32) {
        errors.push(`Customization ${field.id}/${option.id} needs a label of 1 to 32 characters`);
      }
      if (option.art && !ART_PATH.test(option.art)) {
        errors.push(`Customization ${field.id}/${option.id} has art outside the avatar tree: ${option.art}`);
      }
      if (option.tint && !HEX.test(option.tint)) {
        errors.push(`Customization ${field.id}/${option.id} has a non-hex tint ${option.tint}`);
      }
      if (field.kind === 'art' && !option.art) {
        errors.push(`Customization ${field.id}/${option.id} is an art pick with no file`);
      }
      if (field.kind === 'tint' && !option.tint) {
        errors.push(`Customization ${field.id}/${option.id} is a tint pick with no colour`);
      }
      const keys = Object.keys(option).sort().join(',');
      // A build has no file of its own: the species, build and presentation name
      // the base. Skin carries its blend and opacity so the client never guesses.
      if (
        field.kind !== 'base' &&
        field.kind !== 'aura' &&
        !['art,id,label', 'id,label,tint', 'blend,id,label,opacity,tint'].includes(keys)
      ) {
        errors.push(`Customization ${field.id}/${option.id} carries a field that is not a look: ${keys}`);
      }
      if (field.id === 'skinTone') {
        if (option.blend !== 'multiply' && option.blend !== 'overlay') {
          errors.push(`Customization skinTone/${option.id} needs a multiply or overlay blend`);
        }
        if (option.opacity !== 1) {
          errors.push(`Customization skinTone/${option.id} must be drawn at full strength`);
        }
      }
    }
    if (!CUSTOM_LAYERS.includes(field.layer)) {
      errors.push(`Customization ${field.id} draws on unknown layer ${String(field.layer)}`);
    }
  }
  const fieldIds = new Set(CUSTOM_FIELD_BY_ID.keys());
  for (const field of CUSTOM_FIELDS) {
    if (!fieldIds.has(field)) errors.push(`Customization field ${field} has no definition`);
  }
  for (const species of SPECIES) {
    if (!SPECIES_LOOKS[species.id]) {
      errors.push(`Species ${species.id} has no default appearance`);
      continue;
    }
    const look = defaultCustomization(species.id);
    for (const field of CUSTOM_FIELDS) {
      if (!customOption(field, look[field])) {
        errors.push(`Species ${species.id} default ${field}=${look[field]} is not an option`);
      }
    }
    if (look.presentation !== 'masculine') {
      errors.push(`Species ${species.id} default presentation must be masculine`);
    }
    if (earsLocked(species.id) && look.ears !== 'pointed') {
      errors.push(`Species ${species.id} fixes its ears, so its default must be pointed`);
    }
  }
  return errors;
}

/** The bootstrap payload the creation screen and the mirror read. */
export function customizationCatalog(): {
  fields: CustomFieldDef[];
  defaults: Record<string, Customization>;
  bases: Record<string, Record<string, string>>;
  baseVariants: Record<string, Record<string, Record<string, { art: string; fallback: string; skinMask: string }>>>;
  hairAnchors: Record<string, Record<string, HairAnchor>>;
  faceAnchors: Record<string, Record<string, ResolvedFaceAnchor>>;
  earsLocked: string[];
  bodyAnchors: { slots: Record<string, string[]>; bodies: ReturnType<typeof anchorCatalog> };
} {
  const defaults: Record<string, Customization> = {};
  const bases: Record<string, Record<string, string>> = {};
  const baseVariants: Record<string, Record<string, Record<string, { art: string; fallback: string; skinMask: string }>>> = {};
  const hairAnchors: Record<string, Record<string, HairAnchor>> = {};
  const faceAnchors: Record<string, Record<string, ResolvedFaceAnchor>> = {};
  for (const species of SPECIES) {
    defaults[species.id] = defaultCustomization(species.id);
    bases[species.id] = {};
    baseVariants[species.id] = {};
    hairAnchors[species.id] = {};
    faceAnchors[species.id] = {};
    for (const shape of BODY_SHAPES) {
      // `bases` stays the old path so a cached client keeps a working base. New
      // clients read `baseVariants` and fall back from the presentation file.
      bases[species.id]![shape.id] = legacyBaseArtFor(species.id, shape.id);
      baseVariants[species.id]![shape.id] = {};
      for (const presentation of PRESENTATIONS) {
        baseVariants[species.id]![shape.id]![presentation] = {
          art: baseArtFor(species.id, shape.id, presentation),
          fallback: legacyBaseArtFor(species.id, shape.id),
          skinMask: skinMaskFor(species.id, shape.id, presentation),
        };
      }
    }
    for (const presentation of PRESENTATIONS) {
      hairAnchors[species.id]![presentation] = hairAnchorFor(species.id, presentation);
    }
    // Batch 52: the face anchor is keyed by build as well, because a head's
    // place depends on the body it was drawn on. The Mirror reads this table.
    for (const shape of BODY_SHAPES) {
      for (const presentation of PRESENTATIONS) {
        faceAnchors[species.id]![`${shape.id}-${presentation}`] = faceAnchorFor(species.id, shape.id, presentation);
      }
    }
  }
  return {
    fields: CUSTOM_FIELD_DEFS,
    defaults,
    bases,
    baseVariants,
    hairAnchors,
    faceAnchors,
    earsLocked: [...EARS_LOCKED_SPECIES],
    // Batch 45: one anchor table for every body, so the card can warp a file
    // drawn on one body onto another. The Mirror preview reads the same table.
    bodyAnchors: { slots: SLOT_ANCHORS, bodies: anchorCatalog() },
  };
}

/**
 * Boot checks for fitted art naming. Every variant path is derived from the
 * generic one, so each piece of it must be a legal file name: a slug build, a
 * slug presentation, and the result inside the avatar tree.
 *
 * A variant file that does not exist is deliberately NOT an error. The card
 * tries the fitted file first and falls back to the generic one, so content is
 * valid before Muse ships any fitted art and stays valid after.
 */
export function avatarCandidateErrors(): string[] {
  const errors: string[] = [];
  for (const build of BODY_SHAPE_IDS) {
    if (!AVATAR_SLUG.test(build)) errors.push(`Build ${build} cannot be used in a file name.`);
  }
  for (const presentation of PRESENTATIONS) {
    if (!AVATAR_SLUG.test(presentation)) errors.push(`Presentation ${presentation} cannot be used in a file name.`);
  }

  for (const item of ITEM_TEMPLATES) {
    const art = item.appearance?.art;
    // A missing path is `itemAppearanceErrors()`'s report, not this one's.
    if (!art) continue;
    for (const build of BODY_SHAPE_IDS) {
      for (const presentation of PRESENTATIONS) {
        const list = avatarCandidates(art, build, presentation);
        if (list.length !== 4) {
          errors.push(`Item ${item.id} has ${list.length} art candidates for ${build} ${presentation}, not four.`);
          continue;
        }
        if (list[list.length - 1] !== art) {
          errors.push(`Item ${item.id} candidate list must end with its generic file: ${art}`);
        }
        if (new Set(list).size !== list.length) {
          errors.push(`Item ${item.id} repeats a candidate for ${build} ${presentation}.`);
        }
        for (const candidate of list) {
          if (!AVATAR_ART_PATH.test(candidate)) {
            errors.push(`Item ${item.id} candidate is outside the avatar tree: ${candidate}`);
          }
        }
      }
    }
  }

  for (const field of FITTED_PICK_FIELDS) {
    for (const option of CUSTOM_FIELD_BY_ID.get(field)!.options) {
      if (!option.art) continue;
      for (const presentation of PRESENTATIONS) {
        const list = customCandidates(option.art, presentation);
        if (list.length !== 2 || list[1] !== option.art) {
          errors.push(`Pick ${field}/${option.id} must end its candidates with ${option.art}.`);
        }
        for (const candidate of list) {
          if (!AVATAR_ART_PATH.test(candidate)) {
            errors.push(`Pick ${field}/${option.id} candidate is outside the avatar tree: ${candidate}`);
          }
        }
      }
    }
  }
  return errors;
}
