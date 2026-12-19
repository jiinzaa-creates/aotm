/**
 * Unsaved-work registry shared by panels and the game shell.
 *
 * A panel registers a message while it holds input the player has not
 * committed. The shell asks for these messages before it changes screen, so a
 * misclick cannot silently discard typed work. The registry is deliberately
 * tiny and pure: no React and no DOM, so tests can exercise it directly.
 */

export type UnsavedScope = 'main' | 'side';

interface UnsavedEntry {
  id: symbol;
  message: string;
}

const registry: Record<UnsavedScope, UnsavedEntry[]> = { main: [], side: [] };

export function registerUnsaved(scope: UnsavedScope, id: symbol, message: string): void {
  const list = registry[scope];
  const at = list.findIndex((entry) => entry.id === id);
  if (at >= 0) list[at] = { id, message };
  else list.push({ id, message });
}

export function unregisterUnsaved(scope: UnsavedScope, id: symbol): void {
  const list = registry[scope];
  const at = list.findIndex((entry) => entry.id === id);
  if (at >= 0) list.splice(at, 1);
}

export function unsavedMessages(scope: UnsavedScope): string[] {
  return registry[scope].map((entry) => entry.message);
}

/** Test helper: forget every registration between cases. */
export function clearUnsavedForTests(): void {
  registry.main.length = 0;
  registry.side.length = 0;
}
