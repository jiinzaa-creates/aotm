/**
 * The paperdoll order: one list, one compositor.
 *
 * Batch 47 removed the ad-hoc stack the avatar card used to build by hand. Every
 * surface — creation, the Mirror, a profile, the equipment sheet, the wardrobe,
 * an inspection card and a guild row — now draws the same ordered list from this
 * file, so a layer can never sit differently on two screens.
 *
 * The order is bottom first: a rear accessory is behind the back, the body art
 * covers the rear hair, a helm hides the front hair, and the aura is the last
 * thing drawn. Occlusion is data, never a special case in a component: a helm
 * says `hidesHair`, a full hood says `hidesFace`, and the compositor reports
 * what it hid and why.
 *
 * This module is deliberately pure: the server and the client both import it,
 * and it imports nothing, so it can never close an import cycle.
 */

/** The fixed order. Bottom layer first, top layer last. */
export const PAPERDOLL_LAYERS = [
  'rear-accessory',
  'back',
  'rear-hair',
  'base',
  'skin',
  'under',
  'legs',
  'chest',
  'waist',
  'shoulders',
  'arms',
  'gloves',
  'neck',
  'face',
  'eyes',
  'brows',
  'front-hair',
  'head',
  'facial-accessory',
  'weapon-front',
  'effects',
  'aura',
] as const;

export type PaperdollLayer = (typeof PAPERDOLL_LAYERS)[number];

/** Position from the bottom, so a sort never depends on array order. */
export const PAPERDOLL_RANK: Record<PaperdollLayer, number> = Object.fromEntries(
  PAPERDOLL_LAYERS.map((layer, index) => [layer, index]),
) as Record<PaperdollLayer, number>;

/** What draws a layer. The client switches on this, never on the layer name. */
export type DollKind =
  | 'base'
  | 'skin'
  | 'feature'
  | 'ears'
  | 'eyes'
  | 'smile'
  | 'hair'
  | 'equipment'
  | 'aura';

export interface DollLayerInput {
  /** Stable within one doll, so a diff or a hide list can name it. */
  id: string;
  layer: PaperdollLayer;
  kind: DollKind;
  /** The generic file; absent for a tint or an aura with no drawn art. */
  art?: string | null;
  /** Ordered files, most specific first. */
  candidates?: string[];
  label?: string;
  slot?: string;
  itemId?: string;
  /** A head or hood layer can hide the hair under it. */
  hidesHair?: boolean;
  /** A full helm can hide the face, the eyes and the brows. */
  hidesFace?: boolean;
}

export interface DollLayer extends DollLayerInput {
  /** True when another layer covers this one. A hidden layer draws nothing. */
  hidden: boolean;
  /** The id of the layer that hid it, or null when it is visible. */
  hiddenBy: string | null;
}

/** True when `value` is one of the twenty-two draw layers. */
export function isPaperdollLayer(value: string): value is PaperdollLayer {
  return (PAPERDOLL_LAYERS as readonly string[]).includes(value);
}

/**
 * Orders the layers and applies occlusion.
 *
 * The sort is stable: two layers on the same station keep the order they were
 * given, so a chest piece and its mantle never swap between two renders. An
 * occlusion pass then hides the rear hair and the front hair under a head layer
 * that says `hidesHair`, and the face, eyes and brows under one that says
 * `hidesFace`. A layer is never removed: it reports `hidden` and `hiddenBy`, so
 * the preview can list what the helmet covered.
 */
export function composePaperdoll(layers: readonly DollLayerInput[]): DollLayer[] {
  const ordered = layers
    .map((layer, index) => ({ layer, index }))
    .sort((a, b) => {
      const rank = PAPERDOLL_RANK[a.layer.layer] - PAPERDOLL_RANK[b.layer.layer];
      return rank === 0 ? a.index - b.index : rank;
    })
    .map((entry) => entry.layer);

  const out: DollLayer[] = ordered.map((layer) => ({ ...layer, hidden: false, hiddenBy: null }));

  /**
   * Hides every visible `target` under the first visible layer that matches
   * `covers`. The cover is found first, so a hidden helm cannot hide anything:
   * occlusion follows what actually draws, not what is merely in the list.
   */
  const hideUnder = (target: PaperdollLayer, covers: (candidate: DollLayer) => boolean): void => {
    const cover = out.find((candidate) => !candidate.hidden && covers(candidate));
    if (!cover) return;
    for (const candidate of out) {
      if (candidate.layer !== target || candidate.hidden) continue;
      candidate.hidden = true;
      candidate.hiddenBy = cover.id;
    }
  };

  // A head layer hides what grows under it. Rear hair sits below the body, so a
  // helm still hides it: the art is behind the head, not behind the helm.
  const coversHair = (candidate: DollLayer): boolean => candidate.layer === 'head' && candidate.hidesHair === true;
  hideUnder('rear-hair', coversHair);
  hideUnder('front-hair', coversHair);

  const coversFace = (candidate: DollLayer): boolean => candidate.layer === 'head' && candidate.hidesFace === true;
  hideUnder('face', coversFace);
  hideUnder('eyes', coversFace);
  hideUnder('brows', coversFace);

  return out;
}

/** Only the layers that draw, in order. */
export function visiblePaperdoll(layers: readonly DollLayer[]): DollLayer[] {
  return layers.filter((layer) => !layer.hidden);
}

/**
 * Which draw stations a set of equipment leaves empty.
 *
 * The audit found that a full suit promised coverage it did not draw. This
 * helper lets the preview and the preflight report the gap instead of a card
 * quietly showing bare skin under a plate. Pass the stations a look must fill
 * and the ones the worn pieces do occupy.
 */
export function coverageGaps(required: readonly PaperdollLayer[], covered: readonly PaperdollLayer[]): PaperdollLayer[] {
  return required.filter((layer) => !covered.includes(layer));
}
