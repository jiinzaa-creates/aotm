import { useState } from 'react';
import type { CompanionChipView } from '../types.ts';

/**
 * A companion is drawn from its own sigil unless real art exists. A missing art
 * file must never leave a broken image, so a failed load falls back to the sigil
 * and the server only ever sends a path it ships.
 */
export function CompanionSigil({
  palette,
  art,
  name,
  size = 34,
}: {
  palette: [string, string];
  art?: string | null;
  name: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  if (art && !failed) {
    return (
      <img
        className="companion-sigil companion-art"
        src={art}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      className="companion-sigil"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(135deg, ${palette[0]}, ${palette[1]})`,
        fontSize: Math.max(11, Math.round(size * 0.42)),
      }}
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

/** The small line a party or guild roster shows: name, species, bond pips. */
export function CompanionChip({ companion }: { companion: CompanionChipView | null }) {
  if (!companion) return null;
  return (
    <span className="companion-chip" title={`${companion.name} · ${companion.species} · ${companion.tierName}`}>
      <CompanionSigil palette={companion.palette} art={companion.art} name={companion.name} size={20} />
      <span className="companion-chip-name">{companion.name}</span>
      <span className="companion-pips" aria-label={`bond tier ${companion.tier}`}>
        {Array.from({ length: 5 }, (_, index) => (
          <i key={index} data-on={index < companion.tier ? 'yes' : undefined} />
        ))}
      </span>
    </span>
  );
}
