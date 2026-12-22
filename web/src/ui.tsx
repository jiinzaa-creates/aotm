import { useEffect, useId, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { Glyph, RARITY_COLORS } from './glyphs.tsx';
import type { ItemView } from './types.ts';
import { normalizeBooleanPreference, UI_PREF_PREFIX } from './preferences.ts';
import { clockNow } from './time.ts';
import { registerUnsaved, unregisterUnsaved, type UnsavedScope } from './unsaved.ts';
import './ui.css';

/* --------------------------------------------------------------- palette -- */

/** Rarity order, lowest first. One list for sorting and labels. */
export const RARITY_ORDER = [
  'common',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'mythical',
  'divine',
  'transcendent',
  'unique',
] as const;

export function rarityColor(rarity: string): string {
  return RARITY_COLORS[rarity] ?? '#9aa4b2';
}

export function rarityLabel(rarity: string): string {
  if (!rarity) return 'unknown';
  return rarity.charAt(0).toUpperCase() + rarity.slice(1);
}

/** 0 = common … 8 = unique. Unknown rarities sort below common. */
export function rarityRank(rarity: string): number {
  const index = RARITY_ORDER.indexOf(rarity as (typeof RARITY_ORDER)[number]);
  return index < 0 ? -1 : index;
}

/** A soft border that works for hex colours and CSS tokens alike. */
function toneBorder(color: string): string {
  return `color-mix(in srgb, ${color} 40%, transparent)`;
}

/** A rarity shown by colour and by name, so colour is never the only cue. */
export function RarityChip({
  rarity,
  prefix,
  suffix,
}: {
  rarity: string;
  prefix?: string;
  suffix?: string;
}) {
  const color = rarityColor(rarity);
  const label = `${prefix ? `${prefix} ` : ''}${rarityLabel(rarity)}${suffix ? ` ${suffix}` : ''}`;
  return (
    <span className="chip ui-rarity" style={{ borderColor: toneBorder(color), color }} title={label}>
      <i className="ui-rarity-dot" style={{ background: color }} aria-hidden="true" />
      {label}
    </span>
  );
}

/* ------------------------------------------------------------------ small -- */

export function timeAgo(at: number, now = clockNow()): string {
  if (!at) return 'unknown';
  const delta = Math.max(0, now - at);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) return 'just now';
  if (delta < hour) return `${Math.floor(delta / minute)}m ago`;
  if (delta < day) return `${Math.floor(delta / hour)}h ago`;
  return `${Math.floor(delta / day)}d ago`;
}

export function formatCount(value: number): string {
  return Math.round(value).toLocaleString();
}

/** A slot name fit for a label: the server sends "none" for carried goods. */
export function slotName(id: string | null | undefined): string {
  if (!id || id === 'none' || id === 'misc' || id === '—') return 'No slot';
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/* -------------------------------------------------------------- prefs ----- */

export { UI_PREF_PREFIX };

/**
 * A view preference kept across reloads. Only presentation state goes here:
 * filters, sorts, open tabs and collapsed groups. Nothing the server owns.
 * An optional sanitizer repairs old or malformed stored values before they are
 * used or written back.
 */
export function useUiPref<T>(
  key: string,
  initial: T,
  sanitize?: (value: unknown, fallback: T) => T,
): [T, Dispatch<SetStateAction<T>>] {
  const storageKey = `${UI_PREF_PREFIX}${key}`;
  const sanitizeRef = useRef(sanitize);
  sanitizeRef.current = sanitize;
  const initialRef = useRef(initial);
  initialRef.current = initial;
  const clean = (raw: unknown): T => {
    const fn = sanitizeRef.current;
    return fn ? fn(raw, initialRef.current) : (raw as T);
  };
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === null) return initial;
      return clean(JSON.parse(raw));
    } catch {
      return initial;
    }
  });
  const first = useRef(true);
  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      /* private mode or a full store: the panel still works for this session */
    }
    // The same key can be read by two places at once (the quest pin is written
    // in Quests and read by the shell's tracker), so a change is announced to
    // every hook on this page. The first render is not an announcement.
    if (first.current) {
      first.current = false;
      return;
    }
    window.dispatchEvent(new CustomEvent('aotm:ui-pref', { detail: { key, value } }));
  }, [key, storageKey, value]);
  useEffect(() => {
    const onPref = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; value: unknown }>).detail;
      if (!detail || detail.key !== key) return;
      setValue(clean(detail.value));
    };
    window.addEventListener('aotm:ui-pref', onPref);
    return () => window.removeEventListener('aotm:ui-pref', onPref);
  }, [key]);
  return [value, setValue];
}

/** A boolean view/comfort preference with a safe value for old or bad storage. */
export function useBooleanPref(key: string, initial: boolean): [boolean, Dispatch<SetStateAction<boolean>>] {
  return useUiPref<boolean>(key, initial, normalizeBooleanPreference);
}

/**
 * Tell the shell (and the browser) that unsaved input is on screen. The message
 * names what is at stake and appears in the leave confirmation. A full page
 * unload gets the browser's own prompt while this is active.
 */
export function useUnsavedWarning(dirty: boolean, message: string, scope: UnsavedScope = 'main'): void {
  useEffect(() => {
    if (!dirty) return;
    const id = Symbol('unsaved');
    registerUnsaved(scope, id, message);
    return () => unregisterUnsaved(scope, id);
  }, [dirty, message, scope]);
  useEffect(() => {
    if (!dirty || typeof window === 'undefined') return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Some browsers still require returnValue to be set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
}

/** Collapsible group state, also remembered across reloads. `true` means open. */
export function useCollapse(key: string, defaults: Record<string, boolean> = {}) {
  const [open, setOpen] = useUiPref<Record<string, boolean>>(`groups.${key}`, defaults);
  const isOpen = (id: string) => open[id] ?? defaults[id] ?? true;
  const toggle = (id: string) => setOpen((prev) => ({ ...prev, [id]: !(prev[id] ?? defaults[id] ?? true) }));
  return { isOpen, toggle };
}

/* --------------------------------------------------------------- layout --- */

export function Panel({
  title,
  kicker,
  actions,
  children,
  className = '',
  id,
}: {
  title?: string;
  kicker?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`panel ${className}`}>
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

export function Toolbar({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="ui-toolbar">
      <div className="ui-toolbar-main">{children}</div>
      {right && <div className="ui-toolbar-right">{right}</div>}
    </div>
  );
}

/** Text search with a clear button and Escape to clear. */
export function SearchInput({
  value,
  onChange,
  placeholder = 'search',
  label = 'Search',
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  label?: string;
}) {
  return (
    <span className="ui-search">
      <Glyph name="rune" size={13} className="ui-search-icon" />
      <input
        type="search"
        autoComplete="off"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onChange('');
          }
        }}
      />
      {value && (
        <button className="ui-search-clear" onClick={() => onChange('')} aria-label="Clear search" type="button">
          ✕
        </button>
      )}
    </span>
  );
}

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  count?: number;
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  small = true,
  label,
}: {
  value: T;
  onChange: (id: T) => void;
  options: readonly SegmentedOption<T>[];
  small?: boolean;
  label?: string;
}) {
  return (
    <div className={`segmented ${small ? 'small' : ''}`} role="tablist" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          role="tab"
          aria-selected={value === option.id}
          className={value === option.id ? 'active' : ''}
          onClick={() => onChange(option.id)}
        >
          {option.label}
          {option.count !== undefined && <span className="ui-seg-count">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Single-choice chips with counts, e.g. item kinds or rarities. */
export function FilterChips<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (id: T) => void;
  options: readonly SegmentedOption<T>[];
  label?: string;
}) {
  return (
    <div className="ui-chips" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={`ui-chip ${value === option.id ? 'active' : ''}`}
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
        >
          {option.label}
          {option.count !== undefined && <span className="ui-chip-count">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

export interface SortOption<T extends string> {
  id: T;
  label: string;
}

/**
 * Sort picker. It renders as a native select so the browser keeps focus while
 * the list under it re-renders.
 */
export function SortSelect<T extends string>({
  value,
  onChange,
  options,
  label = 'Sort',
}: {
  value: T;
  onChange: (id: T) => void;
  options: readonly SortOption<T>[];
  label?: string;
}) {
  return (
    <label className="ui-sort">
      <span className="kicker">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function GroupHeader({
  label,
  count,
  open,
  onToggle,
  right,
}: {
  label: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  right?: ReactNode;
}) {
  return (
    <div className={`ui-group-head-row ${open ? '' : 'collapsed'}`}>
      <button className="ui-group-head" onClick={onToggle} aria-expanded={open} type="button">
        <span className={`ui-caret ${open ? 'open' : ''}`} aria-hidden="true">
          ▸
        </span>
        <span className="ui-group-label">{label}</span>
        {count !== undefined && <span className="ui-count">{count}</span>}
      </button>
      {right && <div className="ui-group-right">{right}</div>}
    </div>
  );
}

export function Group({
  label,
  count,
  open,
  onToggle,
  children,
  right,
}: {
  label: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <section className={`ui-group ${open ? '' : 'collapsed'}`}>
      <GroupHeader label={label} count={count} open={open} onToggle={onToggle} right={right} />
      {open && <div className="ui-group-body">{children}</div>}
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
      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuenow={Math.round(value)} aria-valuemax={Math.round(max)}>
        <div className="bar-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

export function Chip({ children, color, title }: { children: ReactNode; color?: string; title?: string }) {
  return (
    <span className="chip" style={color ? { borderColor: toneBorder(color), color } : undefined} title={title}>
      {children}
    </span>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="ui-empty">
      <p>{children}</p>
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  );
}

// Shared open-overlay bookkeeping: one body scroll lock and one topmost-only
// escape stack, so nested overlays do not lock twice or all close at once.
let scrollLockCount = 0;
export function lockScroll() {
  if (scrollLockCount === 0) document.body.style.overflow = 'hidden';
  scrollLockCount += 1;
}
export function unlockScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) document.body.style.overflow = '';
}
let modalStack: number[] = [];
let modalSeq = 0;
export function nextModalId(): number {
  return ++modalSeq;
}
export function pushModal(id: number): void {
  modalStack.push(id);
}
export function removeModal(id: number): void {
  modalStack = modalStack.filter((entry) => entry !== id);
}
export function topModal(): number | undefined {
  return modalStack[modalStack.length - 1];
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
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pushedRef = useRef(false);
  const instanceId = useRef(0);
  if (instanceId.current === 0) instanceId.current = ++modalSeq;
  const titleId = useId();

  // A dialog is part of the browser's history: Back closes it instead of
  // leaving the page, and closing it through its own button removes that entry.
  // Only the topmost open overlay answers a Back press, so nested dialogs do
  // not all close at once.
  useEffect(() => {
    if (!open) return;
    const id = instanceId.current;
    modalStack.push(id);
    pushedRef.current = true;
    window.history.pushState({ aotmModal: true }, '');
    const onPop = () => {
      if (modalStack[modalStack.length - 1] !== id) return;
      pushedRef.current = false;
      modalStack = modalStack.filter((entry) => entry !== id);
      onCloseRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      modalStack = modalStack.filter((entry) => entry !== id);
      if (pushedRef.current) {
        pushedRef.current = false;
        window.history.back();
      }
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const id = instanceId.current;
    const dialog = dialogRef.current;
    const previous = document.activeElement as HTMLElement | null;
    // Lock the page behind the dialog so it cannot scroll while open; the
    // counter keeps nested dialogs from unlocking too early.
    lockScroll();
    // Move focus into the dialog so keyboard users start inside it.
    const focusable = dialog
      ? Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
          ),
        )
      : [];
    // A dialog can name its safe default (a confirm's Cancel button).
    const preferred = dialog?.querySelector<HTMLElement>('[data-autofocus]');
    (preferred ?? focusable[0] ?? dialog)?.focus();
    const onKey = (e: KeyboardEvent) => {
      // Only the topmost overlay answers keys, so a dialog behind another
      // cannot be dismissed or tabbed into by accident.
      if (modalStack[modalStack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unlockScroll();
      // Return focus to wherever it was before the dialog opened, if it is
      // still on the page; otherwise land on a safe element, never nowhere.
      if (previous && (previous.isConnected || document.contains(previous))) {
        previous.focus();
      } else {
        const fallback =
          document.querySelector<HTMLElement>('main, [role="main"]')?.querySelector<HTMLElement>(
            'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
          ) ?? document.querySelector<HTMLElement>('main, [role="main"]');
        (fallback ?? document.body)?.focus?.();
      }
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`modal ${wide ? 'wide' : ''}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={!title ? 'Dialog' : undefined}
      >
        <header className="modal-head">
          <h3 id={titleId}>{title}</h3>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

/** A question asked before something is destroyed or cannot be undone. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = true,
  busy = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="ui-confirm">
        {children && <div className="lede">{children}</div>}
        <div className="button-row">
          <button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </button>
          <button className="btn ghost" data-autofocus onClick={onClose}>
            {cancelLabel}
          </button>
        </div>
      </div>
    </Modal>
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
  const color = rarityColor(item.rarity);
  return (
    <button
      className={`item-card ${compact ? 'compact' : ''} ${selected ? 'selected' : ''}`}
      style={{ borderColor: `${color}55` }}
      onClick={onClick}
      title={`${item.name} — ${rarityLabel(item.rarity)}`}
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
            {item.durability !== undefined
              ? item.durability <= 0
                ? ' · broken'
                : ` · durability ${item.durability}%`
              : ''}
          </span>
        )}
        {compact && item.durability !== undefined && (
          <span className="item-sub">
            {item.durability <= 0 ? 'broken' : `${item.durability}%`}
          </span>
        )}
      </span>
      {item.qty > 1 && compact && <span className="item-qty">×{item.qty}</span>}
    </button>
  );
}

/**
 * Quantity chooser for a stack of consumables.
 *
 * The default is smart: when a heal would leave you short it offers the exact
 * number of units that reaches full, so one click is enough; at full health it
 * offers one. Every other count is one click away, and a large batch asks first.
 */
export function QtyUse({
  owned,
  useful,
  preview,
  busy = false,
  disabledReason,
  xp = false,
  confirmLabel = 'Use',
  onUse,
}: {
  owned: number;
  /** Units that still do something; pass Infinity when every unit is useful (XP). */
  useful: number;
  preview: (qty: number, stopAtFull: boolean) => string;
  busy?: boolean;
  disabledReason?: string;
  xp?: boolean;
  confirmLabel?: string;
  onUse: (qty: number, stopAtFull: boolean) => void;
}) {
  const cap = Math.max(1, Math.min(owned, 999));
  const full = Math.max(1, Math.min(Number.isFinite(useful) ? useful : cap, cap));
  const smartFull = full < cap;
  const [qty, setQty] = useState(() => (smartFull ? full : 1));
  const [stopAtFull, setStopAtFull] = useState(smartFull);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    const nextCap = Math.max(1, Math.min(owned, 999));
    const nextFull = Math.max(1, Math.min(Number.isFinite(useful) ? useful : nextCap, nextCap));
    setQty(nextFull < nextCap ? nextFull : 1);
    setStopAtFull(nextFull < nextCap);
  }, [owned, useful]);

  const clamped = Math.max(1, Math.min(qty, cap));
  const needsConfirm = clamped > 10 || (clamped === owned && owned > 10) || (xp && clamped >= 5);
  const pick = (next: number, stop: boolean) => {
    setQty(Math.max(1, Math.min(next, cap)));
    setStopAtFull(stop);
  };
  const commit = () => {
    if (disabledReason) return;
    if (needsConfirm) setConfirm(true);
    else onUse(clamped, stopAtFull);
  };

  return (
    <div className="ui-qty">
      <div className="ui-qty-chips" role="group" aria-label="How many to use">
        {[1, 5, 10]
          .filter((n) => n <= cap)
          .map((n) => (
            <button
              key={n}
              type="button"
              className={`ui-chip ${clamped === n && !stopAtFull ? 'active' : ''}`}
              aria-pressed={clamped === n && !stopAtFull}
              onClick={() => pick(n, false)}
            >
              ×{n}
            </button>
          ))}
        {full < cap && (
          <button
            type="button"
            className={`ui-chip ${clamped === full && stopAtFull ? 'active' : ''}`}
            aria-pressed={clamped === full && stopAtFull}
            onClick={() => pick(full, true)}
          >
            To full ({full})
          </button>
        )}
        <button
          type="button"
          className={`ui-chip ${clamped === cap && !stopAtFull ? 'active' : ''}`}
          aria-pressed={clamped === cap && !stopAtFull}
          onClick={() => pick(cap, false)}
        >
          All ({cap})
        </button>
      </div>

      <div className="ui-qty-row">
        <div className="ui-qty-stepper">
          <button type="button" aria-label="One fewer" onClick={() => pick(clamped - 1, false)}>
            −
          </button>
          <input
            type="number"
            min={1}
            max={cap}
            value={clamped}
            aria-label={`Amount, maximum ${cap}`}
            onChange={(event) => pickNumber(Number(event.target.value), cap, setQty, setStopAtFull)}
          />
          <button type="button" aria-label="One more" onClick={() => pick(clamped + 1, false)}>
            +
          </button>
        </div>
        <span className="ui-qty-cap fineprint">of {owned} in the bag</span>
        <button className="btn small" disabled={busy || Boolean(disabledReason)} onClick={commit}>
          {confirmLabel} {clamped === 1 && !xp ? '' : clamped}
        </button>
      </div>
      <p className="ui-qty-preview fineprint" aria-live="polite">
        {disabledReason ?? preview(clamped, stopAtFull)}
        {needsConfirm && !disabledReason && ' · asks for confirmation'}
      </p>

      <ConfirmDialog
        open={confirm}
        title={`${confirmLabel} ${clamped}?`}
        confirmLabel={`${confirmLabel} ${clamped}`}
        busy={busy}
        danger={false}
        onClose={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          onUse(clamped, stopAtFull);
        }}
      >
        {preview(clamped, stopAtFull)}
      </ConfirmDialog>
    </div>
  );
}

function pickNumber(
  raw: number,
  cap: number,
  setQty: (next: number) => void,
  setStopAtFull: (next: boolean) => void,
): void {
  if (!Number.isFinite(raw)) return;
  setQty(Math.max(1, Math.min(Math.floor(raw), cap)));
  setStopAtFull(false);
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
  const done = max > 0 && value >= max;
  return (
    <div className="progress-row">
      <div className="progress-label">
        <span>
          {done ? '✓ ' : ''}
          {label}
        </span>
        <span className="mono">
          {value}/{max}
        </span>
      </div>
      <Bar value={value} max={max} color={color} thin />
    </div>
  );
}

/** Keeps a value inside a caller-owned filter without losing the sort order. */
export function useDebounced<T>(value: T, delay = 120): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

/** Case-insensitive "does this record match the search box" helper. */
export function makeMatcher(query: string) {
  const needle = query.trim().toLowerCase();
  return (...fields: (string | number | null | undefined)[]) => {
    if (!needle) return true;
    return fields.some(
      (field) => field !== null && field !== undefined && String(field).toLowerCase().includes(needle),
    );
  };
}

/** Counts per key, for chips that show how many rows each filter holds. */
export function useCounts<T>(rows: T[], keys: (row: T) => string[]): Record<string, number> {
  return useMemo(() => {
    const counts: Record<string, number> = {};
    for (const row of rows) for (const key of keys(row)) counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, [rows, keys]);
}
