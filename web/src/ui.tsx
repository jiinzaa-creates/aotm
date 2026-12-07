import { useEffect, type ReactNode } from 'react';
import { Glyph, RARITY_COLORS } from './glyphs.tsx';
import type { ItemView } from './types.ts';

export function Panel({
  title,
  kicker,
  actions,
  children,
  className = '',
}: {
  title?: string;
  kicker?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="panel-head">
          <div>
            {kicker && <p className="kicker">{kicker}</p>}
            {title && <h2 className="panel-title">{title}</h2>}
          </div>
          {actions && <div className="panel-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Bar({
  value,
  max,
  color = 'var(--accent)',
  label,
  right,
  thin = false,
  className = '',
}: {
  value: number;
  max: number;
  color?: string;
  label?: string;
  right?: string;
  thin?: boolean;
  className?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`bar-wrap ${thin ? 'thin' : ''} ${className}`}>
      {(label || right) && (
        <div className="bar-labels">
          <span>{label}</span>
          <span className="mono">{right ?? `${Math.round(value)} / ${Math.round(max)}`}</span>
        </div>
      )}
      <div className="bar" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemax={Math.round(max)}>
        <div className="bar-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

export function Chip({ children, color, title }: { children: ReactNode; color?: string; title?: string }) {
  return (
    <span className="chip" style={color ? { borderColor: `${color}66`, color } : undefined} title={title}>
      {children}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className={`modal ${wide ? 'wide' : ''}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <header className="modal-head">
          <h3>{title}</h3>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Sigil({
  icon,
  color = 'var(--accent)',
  size = 44,
  className = '',
}: {
  icon: string;
  color?: string;
  size?: number;
  className?: string;
}) {
  return (
    <span className={`sigil ${className}`} style={{ color, width: size, height: size }}>
      <Glyph name={icon} size={size * 0.62} />
    </span>
  );
}

export function ItemCard({
  item,
  onClick,
  compact = false,
  selected = false,
}: {
  item: ItemView;
  onClick?: () => void;
  compact?: boolean;
  selected?: boolean;
}) {
  const color = RARITY_COLORS[item.rarity] ?? '#9aa4b2';
  return (
    <button
      className={`item-card ${compact ? 'compact' : ''} ${selected ? 'selected' : ''}`}
      style={{ borderColor: `${color}55`, boxShadow: selected ? `0 0 0 1px ${color}` : undefined }}
      onClick={onClick}
      title={`${item.name} — ${item.rarity}`}
    >
      <span className="item-icon" style={{ color }}>
        <Glyph name={item.icon} size={compact ? 20 : 26} />
      </span>
      <span className="item-meta">
        <span className="item-name" style={{ color }}>
          {item.name}
          {item.upgrade > 0 ? ` +${item.upgrade}` : ''}
        </span>
        {!compact && (
          <span className="item-sub">
            {item.slotLabel}
            {item.qty > 1 ? ` · ×${item.qty}` : ''}
            {item.equipped ? ' · equipped' : ''}
          </span>
        )}
      </span>
      {item.qty > 1 && compact && <span className="item-qty">×{item.qty}</span>}
    </button>
  );
}

export function ProgressRow({
  label,
  value,
  max,
  color,
}: {
  label: string;
  value: number;
  max: number;
  color?: string;
}) {
  return (
    <div className="progress-row">
      <div className="progress-label">
        <span>{label}</span>
        <span className="mono">
          {value}/{max}
        </span>
      </div>
      <Bar value={value} max={max} color={color} thin />
    </div>
  );
}
