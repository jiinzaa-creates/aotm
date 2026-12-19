/**
 * Shared name policy: the small reserved list already used for characters and
 * companions, the display folding rules for guild names, and unique-conflict
 * detection so every claim race gets the same honest refusal.
 */
const RESERVED_NAME = /^(admin|system|gm|moderator|npc)$/i;

/** True only for a whole name that matches one reserved word, ignoring case. */
export function isReservedName(name: unknown): boolean {
  return RESERVED_NAME.test(String(name ?? '').normalize('NFC').trim());
}

/**
 * Guild names fold the way character names do: NFKC/NFC-safe spacing, curly
 * apostrophes read as straight ones, and repeated whitespace collapsed. Two
 * spellings that look the same become one key and cannot coexist.
 */
export function normalizeGuildName(value: unknown): string {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when a database write lost a uniqueness race. */
export function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  const message = (error as { message?: unknown })?.message;
  const text = `${typeof message === 'string' ? message : ''} ${String(error ?? '')}`;
  return code === '23505' || code === 'SQLITE_CONSTRAINT' || /UNIQUE constraint failed|duplicate key value|unique constraint/i.test(text);
}
