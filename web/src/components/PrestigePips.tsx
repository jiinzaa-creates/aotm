import type { PrestigePip } from '../types.ts';
import './PrestigePips.css';

/**
 * One shared mark for a journey count. The server sends the pips and their
 * colours; this only draws them, at most five, with the exact count beside them.
 */
export function PrestigePips({ count, pips, label }: { count: number; pips?: PrestigePip[]; label?: string }) {
  if (!count || count < 1) return null;
  const text = label ?? `Journey ${count}`;
  const journeyShown = (pips ?? []).filter((pip) => pip.kind === 'journey').length;
  const vowCount = (pips ?? []).filter((pip) => pip.kind === 'constraint').length;
  const hiddenJourneys = Math.max(0, count - journeyShown);
  const pipLabels = (pips ?? []).map((pip) => pip.label).join(' · ');
  const overflow = hiddenJourneys > 0 ? ` · +${hiddenJourneys} more` : '';
  const title = pips && pips.length > 0 ? `${text} · ${pipLabels}${overflow}` : text;
  return (
    <span className="prestige-pips" title={title} aria-label={title}>
      {count > 1 && <span className="prestige-count mono">×{count}</span>}
      {(pips ?? []).map((pip, index) => (
        <i
          key={`${pip.kind}-${index}`}
          className={`prestige-pip ${pip.kind}`}
          style={{ ['--pip' as string]: pip.color }}
          aria-hidden="true"
        />
      ))}
      {vowCount > 0 && (
        <span className="prestige-vow mono">
          {vowCount} vow{vowCount === 1 ? '' : 's'}
        </span>
      )}
    </span>
  );
}
