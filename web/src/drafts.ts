/**
 * Pure helpers for uncommitted player work.
 *
 * Nothing here talks to the server. These functions decide whether a local
 * edit is dirty, whether a server refresh should replace it or keep it with a
 * warning, and how the short-lived character-creation draft is scoped.
 */

export interface TradeOfferSnapshot {
  gold: string;
  items: string[];
}

export function sameIdList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

export function sameTradeOffer(a: TradeOfferSnapshot, b: TradeOfferSnapshot): boolean {
  const goldA = Number(a.gold);
  const goldB = Number(b.gold);
  const safeA = Number.isFinite(goldA) ? goldA : 0;
  const safeB = Number.isFinite(goldB) ? goldB : 0;
  return safeA === safeB && sameIdList(a.items, b.items);
}

export interface TradeReconcile {
  next: TradeOfferSnapshot;
  keepLocal: boolean;
  conflict: boolean;
}

/**
 * A new server version arrives while the offer editor is open.
 *
 * - If the local editor was not changed from the old server offer, adopt the
 *   new server offer silently.
 * - If the local editor changed and already matches the new server offer, the
 *   player's own save landed: adopt it without a warning.
 * - If the local editor changed and differs from both, keep the local edits and
 *   report a conflict so the UI can say the offer changed elsewhere.
 */
export function reconcileTradeOffer(
  local: TradeOfferSnapshot,
  previousServer: TradeOfferSnapshot,
  nextServer: TradeOfferSnapshot,
): TradeReconcile {
  const localChanged = !sameTradeOffer(local, previousServer);
  if (!localChanged || sameTradeOffer(local, nextServer)) {
    return { next: nextServer, keepLocal: false, conflict: false };
  }
  return { next: local, keepLocal: true, conflict: true };
}

export interface TextDraftReconcile {
  value: string;
  conflict: boolean;
}

/**
 * Same idea for a shared text field (guild motto or announcement): keep an
 * unsaved edit when a server refresh changes the field, and report the conflict
 * instead of silently replacing the player's words.
 */
export function reconcileTextDraft(current: string, previousServer: string, nextServer: string): TextDraftReconcile {
  if (current === nextServer) return { value: current, conflict: false };
  if (current === previousServer) return { value: nextServer, conflict: false };
  if (previousServer === nextServer) return { value: current, conflict: false };
  return { value: current, conflict: true };
}

/* ---------------------------------------------------- character draft ----- */

export const CREATION_DRAFT_KEY = 'aotm.creationDraft';
export const CREATION_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export type CreationAlignment = 'order' | 'balance' | 'chaos';

export interface CreationDraft {
  name: string;
  species: string;
  origin: string;
  background: string;
  alignment: CreationAlignment;
  alloc: Record<string, number>;
  picks: Record<string, string>;
}

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredCreationDraft {
  ownerId: string;
  expiresAt: number;
  draft: CreationDraft;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanDraft(value: unknown): CreationDraft | null {
  if (!isRecord(value)) return null;
  const name = typeof value.name === 'string' ? value.name.slice(0, 16) : null;
  const species = typeof value.species === 'string' && value.species.length > 0 && value.species.length <= 64 ? value.species : null;
  const origin = typeof value.origin === 'string' && value.origin.length > 0 && value.origin.length <= 64 ? value.origin : null;
  const background =
    typeof value.background === 'string' && value.background.length > 0 && value.background.length <= 64 ? value.background : null;
  const alignment = value.alignment === 'order' || value.alignment === 'balance' || value.alignment === 'chaos' ? value.alignment : null;
  if (name === null || species === null || origin === null || background === null || alignment === null) return null;

  if (!isRecord(value.alloc)) return null;
  const alloc: Record<string, number> = {};
  let spent = 0;
  for (const [key, raw] of Object.entries(value.alloc).slice(0, 32)) {
    if (key.length === 0 || key.length > 32 || typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 10) {
      return null;
    }
    alloc[key] = raw;
    spent += raw;
  }
  if (spent > 10) return null;

  const picks: Record<string, string> = {};
  if (value.picks !== undefined) {
    if (!isRecord(value.picks)) return null;
    for (const [key, raw] of Object.entries(value.picks).slice(0, 32)) {
      if (key.length === 0 || key.length > 64 || typeof raw !== 'string' || raw.length === 0 || raw.length > 80) return null;
      picks[key] = raw;
    }
  }

  return { name, species, origin, background, alignment, alloc, picks };
}

/**
 * Read the creation draft only for its owner and only before it expires.
 * Expired, corrupt, or other-account drafts are removed instead of restored,
 * so a shared browser cannot hand one account's unfinished character to the
 * next account.
 */
export function readCreationDraft(
  storage: DraftStorage,
  userId: string,
  now = Date.now(),
): CreationDraft | null {
  if (!userId) return null;
  try {
    const raw = storage.getItem(CREATION_DRAFT_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      !isRecord(parsed) ||
      typeof parsed.ownerId !== 'string' ||
      parsed.ownerId !== userId ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt) ||
      parsed.expiresAt <= now ||
      parsed.expiresAt > now + CREATION_DRAFT_TTL_MS
    ) {
      storage.removeItem(CREATION_DRAFT_KEY);
      return null;
    }
    const draft = cleanDraft(parsed.draft);
    if (!draft) {
      storage.removeItem(CREATION_DRAFT_KEY);
      return null;
    }
    return draft;
  } catch {
    try {
      storage.removeItem(CREATION_DRAFT_KEY);
    } catch {
      /* storage may be unavailable */
    }
    return null;
  }
}

/** Save the draft for 24 hours. Returns false when browser storage refuses it. */
export function writeCreationDraft(
  storage: DraftStorage,
  userId: string,
  draft: CreationDraft,
  now = Date.now(),
): boolean {
  if (!userId) return false;
  const stored: StoredCreationDraft = {
    ownerId: userId,
    expiresAt: now + CREATION_DRAFT_TTL_MS,
    draft,
  };
  try {
    storage.setItem(CREATION_DRAFT_KEY, JSON.stringify(stored));
    return true;
  } catch {
    return false;
  }
}

export function clearCreationDraft(storage: DraftStorage): void {
  try {
    storage.removeItem(CREATION_DRAFT_KEY);
  } catch {
    /* storage may be unavailable */
  }
}
