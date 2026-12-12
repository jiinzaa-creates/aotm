import type { PrestigePip } from '../types.ts';
import './PrestigePips.css';

/**
 * One shared mark for a journey count. The server sends the pips and their
 * colours; this only draws them, at most five, with the exact count beside them.
 */
export function PrestigePips({ count, pips, label }: { count: number; pips?: PrestigePip[]; label?: string }) {
  if (!count || count < 1) return null;
  const text = label ?? `Journey ${count}`;
  const title = pips && pips.length > 0 ? `${text} · ${pips.map((pip) => pip.label).join(' · ')}` : text;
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
    </span>
  );
}
