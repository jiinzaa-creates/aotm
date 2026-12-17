/**
 * Names of deleted accounts and characters.
 *
 * A tombstone is a lower-cased name and the date it was retired. It carries no
 * account id, no character data and no contact detail, so a deleted player stays
 * deleted while their name cannot be claimed by someone else.
 *
 * Both registration and character creation ask this module, so a retired name is
 * refused exactly like a live one, with the same message a player already knows.
 */
import { one, run } from '../db.ts';

export type TombstoneKind = 'username' | 'character';

/** True when this name belongs to a deleted account or character. */
export function nameIsTombstoned(kind: TombstoneKind, name: string): boolean {
  return Boolean(
    one<{ kind: string }>(
      'SELECT kind FROM name_tombstones WHERE kind = ? AND name_lower = ?',
      kind,
      String(name ?? '').normalize('NFC').trim().toLowerCase(),
    ),
  );
}

/** Remembers a name without remembering anything about its owner. */
export function tombstoneName(kind: TombstoneKind, name: string, at = Date.now()): void {
  run(
    'INSERT INTO name_tombstones (kind, name_lower, deleted_at) VALUES (?, ?, ?) ON CONFLICT(kind, name_lower) DO NOTHING',
    kind,
    String(name ?? '').normalize('NFC').trim().toLowerCase(),
    at,
  );
}
