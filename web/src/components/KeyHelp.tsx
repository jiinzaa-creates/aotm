/**
 * Batch 61 — the key list, built from the registry.
 *
 * Every row here is a `Shortcut`. Nothing in this file names a key on its own,
 * so the list cannot describe a shortcut that does not exist, or miss one that
 * does. `?` opens it anywhere, and Settings has a button for players who cannot
 * press `?` (or have single keys switched off).
 */
import { useEffect, useRef } from 'react';
import { Modal, useBooleanPref } from '../ui.tsx';
import { SHORTCUT_GROUPS } from '../keys.ts';

export default function KeyHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [singleKeys] = useBooleanPref('settings.singleKeys', true);
  const wasFocused = useRef<HTMLElement | null>(null);

  // Focus goes to the dialog and comes back to whatever had it before, so a
  // keyboard player is never dropped at the top of the page.
  useEffect(() => {
    if (!open) return;
    wasFocused.current = document.activeElement as HTMLElement | null;
    const panel = document.querySelector<HTMLElement>('.key-help');
    panel?.focus();
    return () => {
      wasFocused.current?.focus?.();
    };
  }, [open]);

  // Tab stays inside the dialog while it is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const panel = document.querySelector<HTMLElement>('.key-help');
      if (!panel) return;
      const stops = [...panel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex="0"]')];
      if (stops.length === 0) return;
      const at = stops.indexOf(document.activeElement as HTMLElement);
      event.preventDefault();
      const step = event.shiftKey ? -1 : 1;
      stops[(at + step + stops.length) % stops.length]?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Keys" wide>
      <div className="key-help" tabIndex={-1} aria-label="Every keyboard shortcut">
        <p className="lede">
          A key does exactly what its button does — nothing more.{' '}
          {singleKeys ? (
            <>
              Press <kbd>?</kbd> again or <kbd>Esc</kbd> to close this list.
            </>
          ) : (
            <>
              Single-key shortcuts are off, so press <kbd>Esc</kbd> or use Close to close this list.
            </>
          )}
        </p>
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.context} className="key-group" aria-label={group.title}>
            <h4 className="kicker">{group.title}</h4>
            {group.note && <p className="fineprint">{group.note}</p>}
            <ul className="key-list">
              {group.rows.map((row) => (
                <li key={row.id}>
                  <span className="key-combo">
                    {row.keys.map((key, index) => (
                      <span key={`${row.id}-${key}-${index}`}>
                        {index > 0 && <span className="key-then"> then </span>}
                        <kbd>{key}</kbd>
                      </span>
                    ))}
                  </span>
                  <span>{row.label}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="fineprint">
          Single-key shortcuts can be switched off in Settings, under Controls, if you use speech input or a switch
          device. Every action stays available by click or touch.
        </p>
      </div>
    </Modal>
  );
}
