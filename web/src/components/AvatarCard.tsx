import { useEffect, useRef, useState } from 'react';
import type {
  AvatarCustomization,
  AvatarFeature,
  AvatarLayer,
  AvatarPick,
  AvatarView,
  AvatarWarp,
  CharacterView,
  FaceAnchor,
} from '../types.ts';
import { faceLayerCssFor } from '../../../shared/faceanchor.ts';
import { Glyph } from '../glyphs.tsx';
import { nextArtCandidate } from './avatarart.ts';
import { renderWarped } from './avatarwarpcanvas.ts';
import { composePaperdoll, type DollLayer, type DollLayerInput, type PaperdollLayer } from '../../../shared/paperdoll.ts';
import './avatar.css';

export type AvatarSize = 'sm' | 'md' | 'lg';

/**
 * One card for a character, whatever the size.
 *
 * The look comes from the server's avatar view: the base body, then the chosen
 * skin tone, ears, eyes, expression and hair, then the species anatomy, then the
 * worn equipment. Nothing here is owned state, so the same component draws the
 * owner's sheet and a stranger on a ladder, and a missing art file hides its own
 * layer instead of breaking the card.
 */
export function AvatarCard({
  avatar,
  size = 'sm',
  showTitles = true,
  name,
}: {
  avatar: AvatarView | null;
  size?: AvatarSize;
  showTitles?: boolean;
  /** Fallback label for a row whose avatar read found nothing. */
  name?: string;
}) {
  const label = avatar?.name ?? name ?? 'Unknown';
  const palette = avatar?.speciesPalette ?? ['#9aa4b2', '#1b2030'];
  const outfit = avatar?.equipped.find((piece) => piece.slot === 'outfit') ?? null;
  const mount = avatar?.equipped.find((piece) => piece.slot === 'mount') ?? null;
  const aura = avatar?.equipped.find((piece) => piece.slot === 'vfx') ?? null;
  const frame = avatar?.equipped.find((piece) => piece.slot === 'frame') ?? null;

  const cloth = outfit?.colors[0] ?? palette[0];
  const wash = outfit?.colors[1] ?? palette[1];
  const titles = showTitles ? (avatar?.titles ?? []) : [];
  const titleLimit = size === 'lg' ? 3 : 1;

  const portrait = size === 'sm' ? 38 : size === 'md' ? 92 : 148;
  const glyph = Math.round(portrait * 0.58);

  // Batch 27: every size draws the layered art, sm included. The 38px card crops
  // to head and shoulders in CSS, so the face reads instead of a whole body at a
  // smudge. A view without art still falls back to the sigil below.
  const customization = avatar?.customization ?? null;
  // The build, presentation and species decide the base file. The old face base
  // is only a fallback; when it loads, the eyes and expression stay hidden so a
  // drawn face cannot show under the chosen features.
  const baseArt = customization?.baseArt ?? avatar?.baseArt ?? null;
  const features = avatar?.features ?? [];
  const behind = features.filter((feature) => feature.layer === 'behind' && feature.art);
  const body = features.filter((feature) => feature.layer === 'body' && feature.art);
  const front = features.filter((feature) => feature.layer === 'front' && feature.art);
  // A configured base whose file is missing must not leave an empty tile: the
  // sigil stays underneath until the base image actually loads.
  const [baseLoaded, setBaseLoaded] = useState(false);
  const [baseComplete, setBaseComplete] = useState(false);
  useEffect(() => {
    setBaseLoaded(false);
    setBaseComplete(false);
  }, [baseArt]);
  const showFace = baseLoaded;
  // Batch 45: the body anchor table travels with the view. A card with no table
  // (an older payload, a preview without a catalog) draws the files as they are.
  const warp = avatar?.warp ?? null;
  // Batch 52: the face is placed, not warped. The server sends the measured
  // anchor for this rig; a payload without one keeps the canonical head.
  const faceAnchor: FaceAnchor = customization?.faceAnchor ?? {
    cx: 256,
    eyeY: 36,
    mouthY: 54,
    headW: 49,
    hairW: 55,
    hairY: 0,
    rigId: 'canonical',
    source: 'canonical',
  };
  const worn = avatar?.layers ?? [];
  // A chip row would crowd a 38px row, so ring, amulet and relic stay at md/lg.
  const chips = size === 'sm' ? [] : (avatar?.chips ?? []);

  // Batch 47: one stack, from the one draw order. The card names the layers it
  // has; `composePaperdoll` puts them in order and applies occlusion, so a helm
  // hides the hair and a full hood hides the face on every screen alike.
  const dollInputs: DollLayerInput[] = [];
  if (baseArt) dollInputs.push({ id: 'base', layer: 'base', kind: 'base', art: baseArt });
  if (customization?.skinMask) dollInputs.push({ id: 'skin', layer: 'skin', kind: 'skin' });
  for (const feature of behind) {
    dollInputs.push({ id: `feature-${feature.id}`, layer: 'back', kind: 'feature', art: feature.art, label: feature.label });
  }
  for (const feature of body) {
    dollInputs.push({ id: `feature-${feature.id}`, layer: 'under', kind: 'feature', art: feature.art, label: feature.label });
  }
  for (const feature of front) {
    dollInputs.push({ id: `feature-${feature.id}`, layer: 'effects', kind: 'feature', art: feature.art, label: feature.label });
  }
  if (customization) {
    dollInputs.push(
      {
        id: 'ears',
        layer: 'face',
        kind: 'ears',
        art: customization.ears.art,
        candidates: customization.ears.candidates,
        label: customization.ears.label,
      },
      {
        id: 'eyes',
        layer: 'eyes',
        kind: 'eyes',
        art: customization.eyes.art,
        candidates: customization.eyes.candidates,
        label: customization.eyes.label,
      },
      {
        id: 'smile',
        layer: 'face',
        kind: 'smile',
        art: customization.smile.art,
        candidates: customization.smile.candidates,
        label: customization.smile.label,
      },
      {
        id: 'hair',
        layer: 'front-hair',
        kind: 'hair',
        art: customization.hairStyle.art,
        candidates: customization.hairStyle.candidates,
        label: customization.hairStyle.label,
      },
    );
  }
  for (const layer of worn) {
    dollInputs.push({
      id: `slot-${layer.slot}-${layer.itemId}`,
      layer: stationForSlot(layer.slot, layer.layer),
      kind: 'equipment',
      art: layer.art,
      candidates: layer.candidates,
      label: layer.itemName,
      slot: layer.slot,
      itemId: layer.itemId,
      hidesHair: layer.hidesHair,
      hidesFace: layer.hidesFace,
    });
  }
  if (avatar?.aura && avatar.aura.source !== 'none') {
    dollInputs.push({ id: 'aura', layer: 'aura', kind: 'aura', label: avatar.aura.style });
  }
  const doll = composePaperdoll(dollInputs);
  const drawDollLayer = (layer: DollLayer) => {
    if (layer.hidden) return null;
    switch (layer.kind) {
      case 'base':
        return (
          <BaseLayer
            key={baseArt!}
            primary={baseArt!}
            onState={(loaded) => {
              setBaseLoaded(loaded);
              setBaseComplete(loaded);
            }}
          />
        );
      case 'skin':
        if (!showFace || !customization?.skinMask || !customization.skinTone.tint) return null;
        return (
          <SkinLayer
            key={customization.skinMask}
            mask={customization.skinMask}
            tint={customization.skinTone.tint}
            blend={customization.skinTone.blend ?? 'multiply'}
            opacity={customization.skinTone.opacity ?? 1}
          />
        );
      case 'feature':
        return (
          <FeatureImage
            key={layer.id}
            feature={{ id: layer.id, label: layer.label ?? '', art: layer.art ?? null, layer: 'body' }}
          />
        );
      case 'ears':
      case 'eyes':
      case 'smile':
        return (
          <PickLayer
            key={layer.id}
            pick={pickFor(layer)}
            kind={layer.kind}
            anchor={faceAnchor}
          />
        );
      case 'hair':
        return (
          <HairLayer
            key={layer.id}
            pick={pickFor(layer)}
            tint={customization?.hairColor.tint ?? null}
            anchor={faceAnchor}
          />
        );
      case 'equipment':
        return (
          <LayerImage
            key={layer.id}
            art={layer.art ?? ''}
            candidates={layer.candidates}
            kind="equipment"
            label={layer.label}
            warp={warp}
            slot={layer.slot}
            size={size}
          />
        );
      case 'aura':
        return <AuraLayer key={layer.id} avatar={avatar} fallbackVfx={aura} />;
      default:
        return null;
    }
  };

  return (
    <div
      className={`avatar-card avatar-${size}${avatar ? '' : ' empty'}`}
      style={
        {
          '--avatar-cloth': cloth,
          '--avatar-wash': wash,
          '--avatar-frame': frame?.colors[0] ?? 'var(--line, #2a2f3d)',
          '--avatar-frame-shadow': frame?.colors[1] ?? 'transparent',
          '--avatar-aura': aura?.colors[0] ?? 'transparent',
          '--avatar-aura-shadow': aura?.colors[1] ?? 'transparent',
        } as React.CSSProperties
      }
      title={avatar ? `${label} · level ${avatar.level}${outfit ? ` · ${outfit.name}` : ''}` : label}
    >
      <span className="avatar-portrait">
        {(!baseArt || !(baseLoaded || baseComplete)) && <Glyph name="aura" size={glyph} style={{ color: cloth }} />}
        {/* One ordered stack: rear art, base, skin, under, legs, chest, gloves,
            face, hair, head, weapon, effects, aura. Occlusion is already applied. */}
        {doll.map((layer) => drawDollLayer(layer))}
      </span>
      <span className="avatar-body">
        <span className="avatar-name">
          {label}
          {avatar && <span className="avatar-level mono">L{avatar.level}</span>}
        </span>
        {titles.length > 0 && <span className="avatar-titles">{titles.slice(0, titleLimit).join(' · ')}</span>}
        {mount && size !== 'sm' && <span className="avatar-mount">Rides: {mount.name}</span>}
        {/* A ring is invisible at body scale, so it is a named chip instead. */}
        {chips.length > 0 && (
          <span className="avatar-chips">
            {chips.map((chip) => (
              <span key={chip.slot} className="avatar-chip" title={`${chip.slot}: ${chip.itemName}`}>
                <ChipImage key={`${chip.slot}-${chip.itemId}`} chip={chip} />
                <span>{chip.itemName}</span>
              </span>
            ))}
          </span>
        )}
      </span>
    </div>
  );
}

function artUrl(art: string): string {
  return `/art/avatar/${art}`;
}

/** The paperdoll station for a worn slot; an older payload carries no layer. */
function stationForSlot(slot: string, layer: string | undefined): PaperdollLayer {
  if (layer) return layer as PaperdollLayer;
  if (slot === 'weapon') return 'weapon-front';
  if (slot === 'hands') return 'gloves';
  if (slot === 'feet' || slot === 'legs') return 'legs';
  if (slot === 'head') return 'head';
  return 'chest';
}

/** A composed layer as a pick: the card needs a label, art and its candidates. */
function pickFor(layer: DollLayer): AvatarPick {
  return {
    id: layer.id,
    label: layer.label ?? '',
    art: layer.art ?? null,
    candidates: layer.candidates ?? [],
    tint: null,
    blend: null,
    opacity: null,
  };
}

/** A chip icon: the same candidate walk, because a ring can fit a hand too. */
function ChipImage({ chip }: { chip: AvatarLayer }) {
  const list = chip.candidates.length > 0 ? chip.candidates : [chip.art];
  const [src, setSrc] = useState(list[0]!);
  const [gone, setGone] = useState(false);
  if (gone) return null;
  return (
    <img
      src={artUrl(src)}
      alt={chip.itemName}
      draggable={false}
      loading="lazy"
      decoding="async"
      onError={() => {
        const next = nextArtCandidate(list, src);
        if (next) setSrc(next);
        else setGone(true);
      }}
    />
  );
}

type WarpedState =
  | { state: 'loading' }
  | { state: 'warped'; url: string }
  /** `file` is the candidate that loaded and needs no warp; null means no warp. */
  | { state: 'plain'; file: string | null }
  | { state: 'none' };

/**
 * The warp for one layer, or `plain` when there is nothing to warp.
 *
 * A sm card is 38px: the CSS image costs nothing there and a canvas would not be
 * seen. md and lg wait for the mesh, because swapping unwarped art for warped
 * art a frame later reads as a twitch. The work itself is cached by file, body,
 * slot and size, so a list of rows draws each combination once.
 */
function useWarpedLayer(
  warp: AvatarWarp | null,
  slot: string,
  candidates: string[],
  size: AvatarSize,
  tint: string | null,
): WarpedState {
  const key = `${warp?.target ?? ''}|${JSON.stringify(warp?.bodies ?? {})}|${slot}|${size}|${tint ?? ''}|${candidates.join('|')}`;
  const [state, setState] = useState<WarpedState>(
    warp && size !== 'sm' ? { state: 'loading' } : { state: 'plain', file: null },
  );
  useEffect(() => {
    if (!warp || size === 'sm') {
      setState({ state: 'plain', file: null });
      return;
    }
    let alive = true;
    setState({ state: 'loading' });
    void renderWarped(candidates, warp, slot, size, tint, artUrl).then((outcome) => {
      if (!alive) return;
      if (outcome.state === 'warped') setState({ state: 'warped', url: outcome.url });
      else if (outcome.state === 'plain') setState({ state: 'plain', file: outcome.file });
      else setState({ state: 'none' });
    });
    return () => {
      alive = false;
    };
    // The key holds every input: the body, the slot, the size, the tint and the
    // exact candidate list. A new look re-runs the mesh; the cache skips the work.
  }, [key]);
  return state;
}

/**
 * One art layer, walked through its candidates. The server names the files most
 * specific first — fitted for this build and presentation, then one of them,
 * then the generic file every card already drew. The first that loads is drawn;
 * when every one fails the layer is removed, so no card shows a broken image and
 * none invents a placeholder the art never had.
 */
function LayerImage({
  art,
  candidates,
  kind,
  label,
  onLoad,
  warp,
  slot,
  size,
  inner = false,
}: {
  art: string;
  /** Ordered files; omitted or empty means the single `art` file. */
  candidates?: string[];
  kind: 'base' | 'equipment' | 'feature' | 'ears' | 'eyes' | 'smile';
  label?: string;
  onLoad?: () => void;
  /** Body anchors; absent or a sm card draws the file untouched. */
  warp?: AvatarWarp | null;
  slot?: string;
  size?: AvatarSize;
  /** A face layer inside its placement wrapper, so the crop applies once. */
  inner?: boolean;
}) {
  const faceClass = inner ? 'avatar-face-art' : 'avatar-layer';
  const list = candidates && candidates.length > 0 ? candidates : [art];
  const [src, setSrc] = useState(list[0]!);
  const [gone, setGone] = useState(false);
  const warped = useWarpedLayer(warp ?? null, kind === 'equipment' ? (slot ?? 'chest') : 'head', list, size ?? 'md', null);
  if (gone) return null;
  // A card that has a warp waits for the mesh instead of flashing unwarped art,
  // then draws either the warped PNG or the plain file it was drawn from.
  if (warped.state === 'loading') return null;
  // A failed warp never makes the layer vanish: fall back to the plain file.
  if (warped.state === 'none') {
    // fall through to the plain file below
  }
  if (warped.state === 'warped') {
    return (
      <img
        className={`${faceClass} avatar-${kind}`}
        src={warped.url}
        alt=""
        aria-hidden="true"
        draggable={false}
        title={label}
        decoding="async"
        width={512}
        height={512}
      />
    );
  }
  // A file drawn for this very body: the warp is the identity, so no canvas runs.
  if (warped.state === 'plain' && warped.file) {
    return (
      <img
        className={`${faceClass} avatar-${kind}`}
        src={artUrl(warped.file)}
        alt=""
        aria-hidden="true"
        draggable={false}
        title={label}
        decoding="async"
        width={512}
        height={512}
      />
    );
  }
  return (
    <img
      className={`${faceClass} avatar-${kind}`}
      src={artUrl(src)}
      alt=""
      aria-hidden="true"
      draggable={false}
      title={label}
      /* A list can hold hundreds of rows: a layer below the fold waits, and the
         square box it fills is set by CSS, so nothing shifts when it arrives. */
      loading="lazy"
      decoding="async"
      width={512}
      height={512}
      onLoad={onLoad}
      onError={() => {
        const next = nextArtCandidate(list, src);
        if (next) setSrc(next);
        else setGone(true);
      }}
    />
  );
}

function FeatureImage({ feature }: { feature: AvatarFeature }) {
  if (!feature.art) return null;
  return <LayerImage art={feature.art} kind="feature" label={feature.label} />;
}

/**
 * An ears, eyes or smile pick. Eyes and expression can carry a fitted file for
 * the presentation; ears are one face shape for everybody. Each pick is placed
 * on the measured head by one translate and one uniform scale, on an inner
 * element, so the small card's crop still applies to the whole portrait.
 */
function PickLayer({
  pick,
  kind,
  anchor,
}: {
  pick: AvatarPick | undefined;
  kind: 'ears' | 'eyes' | 'smile';
  anchor: FaceAnchor | null;
}) {
  if (!pick?.art) return null;
  const css = anchor ? faceLayerCssFor(anchor, kind) : null;
  return (
    <span
      className="avatar-layer avatar-face"
      style={
        css
          ? ({ '--face-transform': css.transform, '--face-origin': css.transformOrigin } as React.CSSProperties)
          : undefined
      }
    >
      <LayerImage
        key={`${pick.id}-${pick.candidates.join('|')}`}
        art={pick.art}
        candidates={pick.candidates}
        kind={kind}
        label={pick.label}
        inner
      />
    </span>
  );
}

/**
 * Hair is one mask file per style, coloured by the chosen tone. The mask keeps
 * the drawn silhouette; the colour comes from the option list, never from the
 * player, and a missing mask leaves the face clear. The mask is a CSS variable
 * so it always reaches the element: a dropped inline mask would fill the whole
 * portrait with the hair colour.
 *
 * Batch 52 places the mask on the measured head, the same way the eyes are
 * placed. It is not warped: a face follows a head, it is never stretched.
 */
function HairLayer({
  pick,
  tint,
  anchor,
}: {
  pick: AvatarPick | undefined;
  tint: string | null;
  anchor: FaceAnchor | null;
}) {
  // Hair is a CSS mask, so the file is chosen by preloading the candidates in
  // order: a fitted style for this presentation wins, the plain style is the
  // fallback, and no file means no hair rather than a coloured rectangle.
  const candidates = pick?.candidates?.length ? pick.candidates : pick?.art ? [pick.art] : [];
  const art = useFirstLoadedArt(candidates);
  if (!pick?.art) return null;
  if (!art) return null;
  const css = anchor ? faceLayerCssFor(anchor, 'hair') : null;
  return (
    <span
      className="avatar-layer avatar-face"
      style={
        css
          ? ({ '--face-transform': css.transform, '--face-origin': css.transformOrigin } as React.CSSProperties)
          : undefined
      }
    >
      <span
        className="avatar-face-art avatar-hair"
        aria-hidden="true"
        title={tint ? `${pick.label} hair` : pick.label}
        style={
          {
            '--avatar-art': `url(${artUrl(art)})`,
            background: tint ?? 'currentColor',
          } as React.CSSProperties
        }
      />
    </span>
  );
}

/** The first candidate that loads, or null while none has. */
function useFirstLoadedArt(candidates: string[]): string | null {
  const key = candidates.join('|');
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    setFound(null);
    if (candidates.length === 0) return;
    let alive = true;
    let index = 0;
    const attempt = (): void => {
      const next = candidates[index];
      if (!alive || !next) return;
      const image = new Image();
      image.onload = () => {
        if (alive) setFound(next);
      };
      image.onerror = () => {
        index += 1;
        attempt();
      };
      image.src = artUrl(next);
    };
    attempt();
    return () => {
      alive = false;
    };
    // The candidate list is compared by value: a new look re-runs the preload.
  }, [key]);
  return found;
}

/**
 * The presentation base, with the old face base as step two. If the new file
 * has not shipped, the old one loads and the card hides the eyes and expression
 * so the drawn face never stacks with the chosen features.
 */
function BaseLayer({
  primary,
  onState,
}: {
  primary: string;
  onState: (loaded: boolean) => void;
}) {
  const [src, setSrc] = useState(primary);
  const [missing, setMissing] = useState(false);
  const [retries, setRetries] = useState(0);
  const imgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      onState(true);
    }
  }, [src, onState]);
  if (missing) return null;
  return (
    <img
      ref={imgRef}
      key={retries}
      className="avatar-layer avatar-base"
      src={artUrl(src)}
      alt=""
      aria-hidden="true"
      draggable={false}
      width={512}
      height={512}
      onLoad={() => onState(true)}
      onError={() => {
        if (retries < 3) {
          // Retry the same blank base on a transient error instead of falling back.
          setRetries((value) => value + 1);
          onState(false);
        } else {
          setMissing(true);
          onState(false);
        }
      }}
    />
  );
}

/**
 * Skin reaches only the base skin mask. The mask is preloaded first, so a mask
 * that has not shipped draws nothing instead of painting a rectangle over the
 * portrait. No mask means the old, honest no-tint fallback.
 */
function SkinLayer({
  mask,
  tint,
  blend,
  opacity,
}: {
  mask: string;
  tint: string;
  blend: 'multiply' | 'overlay';
  opacity: number;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    const image = new Image();
    image.onload = () => {
      if (alive) setReady(true);
    };
    image.src = artUrl(mask);
    return () => {
      alive = false;
      image.onload = null;
    };
  }, [mask]);
  if (!ready) return null;
  return (
    <span
      className="avatar-layer avatar-skin"
      aria-hidden="true"
      style={
        {
          '--avatar-art': `url(${artUrl(mask)})`,
          background: tint,
          mixBlendMode: blend,
          opacity,
        } as React.CSSProperties
      }
    />
  );
}

/** One aura, never two: equipped vfx wins; with none the free base aura shows. */
function AuraLayer({
  avatar,
  fallbackVfx,
}: {
  avatar: AvatarView | null;
  fallbackVfx: { colors: [string, string] } | null;
}) {
  const aura = avatar?.aura ??
    (fallbackVfx
      ? { source: 'equipped' as const, style: 'equipped' as const, color: fallbackVfx.colors[0], colors: fallbackVfx.colors }
      : { source: 'none' as const, style: 'none' as const, color: null, colors: null });
  if (aura.source === 'equipped') return <span className="avatar-aura" aria-hidden="true" />;
  if (aura.source !== 'base' || aura.style === 'none') return null;
  return (
    <span
      className={`avatar-base-aura avatar-base-aura-${aura.style}`}
      aria-hidden="true"
      style={{ '--avatar-base-aura': aura.color ?? 'transparent' } as React.CSSProperties}
    />
  );
}

/** The owner's own card, built from the sheet and the cosmetics they wear. */
export function selfAvatar(
  character: CharacterView,
  equipped: { slot: string; id: string; name: string; colors: [string, string] }[],
): AvatarView {
  return {
    characterId: character.id,
    name: character.name,
    level: character.level,
    speciesId: character.species,
    speciesName: character.speciesName,
    speciesPalette: character.speciesPalette,
    titles: character.titles,
    equipped,
    baseArt: null,
    customization: undefined as AvatarCustomization | undefined,
    chips: [],
    aura: { source: 'none', style: 'none', color: null, colors: null },
  };
}
