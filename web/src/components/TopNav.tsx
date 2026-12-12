/**
 * Batch 26 — top navigation.
 *
 * The old left rail printed every destination at once. The bar now prints the
 * six categories in one sticky row; a category opens its own items, so one
 * click opens and one click goes. A badge rides on the category while it is
 * closed and moves onto the items while it is open.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Glyph } from '../glyphs.tsx';
import type { TabId } from '../game-types.ts';

export interface NavItem {
  id: TabId;
  /** Must match the panel's own heading. */
  label: string;
  icon: string;
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export default function TopNav({
  groups,
  active,
  badges,
  isDisabled,
  onNavigate,
}: {
  groups: NavGroup[];
  active: TabId;
  badges: Partial<Record<TabId, number>>;
  isDisabled: (item: NavItem) => boolean;
  onNavigate: (id: TabId) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLElement | null>(null);
  const openGroup = groups.find((group) => group.id === open) ?? null;
  const hereGroup = groups.find((group) => group.items.some((item) => item.id === active)) ?? null;
  const here = hereGroup?.items.find((item) => item.id === active) ?? null;

  // A press anywhere else puts the bar back to its compact state.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!bar.current?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // An open category never outlives the screen it was opened on.
  useEffect(() => setOpen(null), [active]);

  function go(id: TabId) {
    setOpen(null);
    onNavigate(id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (!target.classList.contains('topnav-btn') && !target.classList.contains('topnav-item')) return;
    const categories = [...(bar.current?.querySelectorAll<HTMLElement>('.topnav-btn') ?? [])];
    const items = [...(bar.current?.querySelectorAll<HTMLElement>('.topnav-item:not(:disabled)') ?? [])];
    const isCategory = target.classList.contains('topnav-btn');

    if (event.key === 'Escape') {
      if (!open) return;
      event.preventDefault();
      const owner = open;
      setOpen(null);
      requestAnimationFrame(() =>
        bar.current?.querySelector<HTMLElement>(`.topnav-btn[data-group="${owner}"]`)?.focus(),
      );
      return;
    }

    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const list = isCategory ? categories : items;
      const at = list.indexOf(target);
      if (at < 0) return;
      event.preventDefault();
      const step = event.key === 'ArrowRight' ? 1 : -1;
      list[(at + step + list.length) % list.length]?.focus();
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (isCategory) {
        const id = target.dataset.group ?? '';
        if (step === 1) {
          // Down from a category opens it and lands on its first item.
          event.preventDefault();
          setOpen(id);
          requestAnimationFrame(() =>
            bar.current?.querySelector<HTMLElement>(`#topnav-${id} .topnav-item:not(:disabled)`)?.focus(),
          );
          return;
        }
        if (!items.length) return;
        event.preventDefault();
        items[0]?.focus();
        return;
      }
      if (!items.length) return;
      event.preventDefault();
      const at = items.indexOf(target);
      items[(at + step + items.length) % items.length]?.focus();
      return;
    }

    if (event.key === 'Home' || event.key === 'End') {
      const list = isCategory ? categories : items;
      if (!list.length) return;
      event.preventDefault();
      list[event.key === 'Home' ? 0 : list.length - 1]?.focus();
    }
  }

  return (
    <nav className="topnav" aria-label="Sections" ref={bar} onKeyDown={onKeyDown}>
      <div className="topnav-row">
        {groups.map((group) => {
          const waiting = group.items.reduce((total, item) => total + (badges[item.id] ?? 0), 0);
          const isOpen = open === group.id;
          return (
            <button
              key={group.id}
              type="button"
              className={`topnav-btn ${hereGroup?.id === group.id ? 'current' : ''}`}
              data-group={group.id}
              aria-expanded={isOpen}
              aria-controls={`topnav-${group.id}`}
              aria-label={waiting > 0 ? `${group.label}, ${waiting} waiting` : group.label}
              title={`${group.label} · ${group.items.length} screen${group.items.length > 1 ? 's' : ''}`}
              onClick={() => setOpen(isOpen ? null : group.id)}
            >
              <span>{group.label}</span>
              {waiting > 0 && !isOpen && (
                <i className="badge" aria-label={`${waiting} waiting`}>
                  {waiting}
                </i>
              )}
            </button>
          );
        })}
        {hereGroup && here && (
          <p className="topnav-crumb" aria-live="polite">
            {hereGroup.label} <span aria-hidden="true">/</span> {here.label}
          </p>
        )}
      </div>

      {openGroup && (
        <div className="topnav-menu" id={`topnav-${openGroup.id}`} role="group" aria-label={openGroup.label}>
          {openGroup.items.map((item) => {
            const disabled = isDisabled(item);
            const badge = badges[item.id] ?? 0;
            return (
              <button
                key={item.id}
                type="button"
                className="topnav-item"
                aria-current={active === item.id ? 'page' : undefined}
                disabled={disabled}
                title={disabled ? 'Finish the fight first' : item.label}
                onClick={() => go(item.id)}
              >
                <Glyph name={item.icon} size={16} />
                <span>{item.label}</span>
                {badge > 0 && (
                  <i className="badge" aria-label={`${badge} waiting`}>
                    {badge}
                  </i>
                )}
              </button>
            );
          })}
        </div>
      )}
    </nav>
  );
}
