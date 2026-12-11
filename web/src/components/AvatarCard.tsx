import type { AvatarView, CharacterView } from '../types.ts';
import { Glyph } from '../glyphs.tsx';
import './avatar.css';

export type AvatarSize = 'sm' | 'md' | 'lg';

/**
 * One card for a character, whatever the size.
 *
 * The look comes from the server's avatar view: species palette underneath,
 * then the equipped outfit, aura and frame on top. Nothing here is owned state,
 * so the same component draws the owner's sheet and a stranger on a ladder.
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
        {aura && <span className="avatar-aura" aria-hidden="true" />}
        <Glyph name="aura" size={glyph} style={{ color: cloth }} />
      </span>
      <span className="avatar-body">
        <span className="avatar-name">
          {label}
          {avatar && <span className="avatar-level mono">L{avatar.level}</span>}
        </span>
        {titles.length > 0 && <span className="avatar-titles">{titles.slice(0, titleLimit).join(' · ')}</span>}
        {mount && size !== 'sm' && <span className="avatar-mount">Rides: {mount.name}</span>}
      </span>
    </div>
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
  };
}
