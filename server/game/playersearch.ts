/**
 * Batch 51: find a character by part of a name.
 *
 * Batch 73: the search now knows who is asking. A caller's character id is
 * required; characters that have blocked the caller never appear, and every
 * result carries the relationship between caller and candidate so the client
 * can show only honest actions.
 *
 * Batch 78: a crowded search says how much of itself it is showing, and the
 * order ends in a stable tiebreaker so two identical searches can never swap
 * rows.
 *
 * Batch 133: a block hides the pair in both directions, not only the candidate
 * who blocked the caller. The exclusion runs in SQL before COUNT(*) and LIMIT,
 * so a hidden character leaves no count, page-size or cursor residue.
 */
import { all, one } from '../db.ts';
import { SPECIES_BY_ID } from '../content/species.ts';
import { avatarsFor, type AvatarView } from './avatar.ts';
import { FRIEND_REQUEST_TTL_MS } from '../content/social.ts';

export const SEARCH_QUERY_MIN = 2;
export const SEARCH_LIMIT_DEFAULT = 12;
export const SEARCH_LIMIT_MAX = 20;
export const SEARCH_QUERY_MAX = 32;

export interface GuildBadge {
  name: string;
  tag: string;
}

export interface PlayerSearchResult {
  name: string;
  species: string;
  speciesName: string;
  level: number;
  power: number;
  prestige: number;
  guild: GuildBadge | null;
  avatar: AvatarView;
  isSelf: boolean;
  isFriend: boolean;
  requestPending: boolean;
  pendingDirection: 'outgoing' | 'incoming' | null;
  blockedByMe: boolean;
}

export interface PlayerSearchView {
  query: string;
  minChars: number;
  limit: number;
  offset: number;
  total: number;
  results: PlayerSearchResult[];
  note: string;
  // Paging cursor for the next page (null when exhausted). Several aliases are
  // kept so a client written against any of the existing paged panels works.
  cursor: string | null;
  nextCursor: string | null;
  next: string | null;
  before: string | null;
  nextBefore: string | null;
  nextOffset: number | null;
  hasMore: boolean;
}

export function escapeLike(text: string): string {
  let out = '';
  for (const char of text) {
    if (char === '\\' || char === '%' || char === '_') out += '\\';
    out += char;
  }
  return out;
}

function guildsFor(charIds: string[]): Map<string, GuildBadge> {
  if (charIds.length === 0) return new Map();
  const marks = charIds.map(() => '?').join(', ');
  const rows = all<{ char_id: string; name: string; tag: string }>(
    `SELECT m.char_id, g.name, g.tag
       FROM guild_members m
       JOIN guilds g ON g.id = m.guild_id
      WHERE m.char_id IN (${marks})`,
    ...charIds,
  );
  return new Map(rows.map((row) => [row.char_id, { name: row.name, tag: row.tag }]));
}

type FriendshipRow = {
  id: string;
  requester_char_id: string;
  addressee_char_id: string;
  status: 'pending' | 'accepted' | 'declined' | 'blocked';
  created_at: number;
};

export function searchPlayers(callerCharId: string, rawQuery: string, rawLimit = SEARCH_LIMIT_DEFAULT, rawOffset: number | string | null | undefined = 0): PlayerSearchView {
  const query = String(rawQuery ?? '')
    .normalize('NFC')
    .trim()
    .slice(0, SEARCH_QUERY_MAX);
  const limit = Math.max(1, Math.min(SEARCH_LIMIT_MAX, Math.floor(rawLimit) || SEARCH_LIMIT_DEFAULT));
  const offset = Math.max(0, Math.floor(Number(rawOffset) || 0));
  if (query.length < SEARCH_QUERY_MIN) {
    return {
      query,
      minChars: SEARCH_QUERY_MIN,
      limit,
      offset,
      total: 0,
      results: [],
      note: `Type at least ${SEARCH_QUERY_MIN} letters of a name.`,
      cursor: null,
      nextCursor: null,
      next: null,
      before: null,
      nextBefore: null,
      nextOffset: null,
      hasMore: false,
    };
  }

  const lower = query.toLowerCase();
  const folded = escapeLike(lower);
  const contains = `%${folded}%`;
  const prefix = `${folded}%`;

  // A block is symmetric: a candidate who blocked the caller and a candidate
  // the caller blocked are both invisible. The exclusion runs in SQL before
  // COUNT(*) and before LIMIT, so a hidden character neither leaks through the
  // count nor consumes a result slot.
  const total =
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM characters c
        WHERE c.name_lower LIKE ? ESCAPE '\\'
          AND NOT EXISTS (
            SELECT 1 FROM friendships f
             WHERE f.status = 'blocked'
               AND ((f.requester_char_id = c.id AND f.addressee_char_id = ?)
                 OR (f.requester_char_id = ? AND f.addressee_char_id = c.id))
          )`,
      contains,
      callerCharId,
      callerCharId,
    )?.n ?? 0;

  const rows = all<{
    id: string;
    name: string;
    species: string;
    level: number;
    power: number;
    prestige: number;
  }>(
    `SELECT id, name, species, level, power, prestige
       FROM characters c
      WHERE c.name_lower LIKE ? ESCAPE '\\'
        AND NOT EXISTS (
          SELECT 1 FROM friendships f
           WHERE f.status = 'blocked'
             AND ((f.requester_char_id = c.id AND f.addressee_char_id = ?)
               OR (f.requester_char_id = ? AND f.addressee_char_id = c.id))
        )
      ORDER BY CASE WHEN c.name_lower = ? THEN 0 WHEN c.name_lower LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END,
               power DESC,
               name_lower,
               id
      LIMIT ? OFFSET ?`,
    contains,
    callerCharId,
    callerCharId,
    lower,
    prefix,
    limit,
    offset,
  );

  // One batched read of the pair rows between the caller and the result set.
  const candidateIds = rows.map((row) => row.id).filter((id) => id !== callerCharId);
  const pairByOther = new Map<string, FriendshipRow>();
  if (candidateIds.length > 0) {
    const marks = candidateIds.map(() => '?').join(', ');
    const pairRows = all<FriendshipRow>(
      `SELECT * FROM friendships
        WHERE (requester_char_id = ? AND addressee_char_id IN (${marks}))
           OR (addressee_char_id = ? AND requester_char_id IN (${marks}))`,
      callerCharId,
      ...candidateIds,
      callerCharId,
      ...candidateIds,
    );
    for (const row of pairRows) {
      const other = row.requester_char_id === callerCharId ? row.addressee_char_id : row.requester_char_id;
      pairByOther.set(other, row);
    }
  }

  const avatars = avatarsFor(rows.map((row) => row.id));
  const guilds = guildsFor(rows.map((row) => row.id));
  const results = rows.map<PlayerSearchResult>((row) => {
    const isSelf = row.id === callerCharId;
    let isFriend = false;
    let requestPending = false;
    let pendingDirection: 'outgoing' | 'incoming' | null = null;
    let blockedByMe = false;
    if (!isSelf) {
      const pr = pairByOther.get(row.id);
      if (pr) {
        if (pr.status === 'accepted') isFriend = true;
        else if (pr.status === 'pending' && Date.now() - pr.created_at < FRIEND_REQUEST_TTL_MS) {
          requestPending = true;
          pendingDirection = pr.requester_char_id === callerCharId ? 'outgoing' : 'incoming';
        } else if (pr.status === 'blocked' && pr.requester_char_id === callerCharId) {
          blockedByMe = true;
        }
      }
    }
    return {
      name: row.name,
      species: row.species,
      speciesName: SPECIES_BY_ID.get(row.species)?.name ?? row.species,
      level: row.level,
      power: row.power,
      prestige: row.prestige,
      guild: guilds.get(row.id) ?? null,
      avatar: avatars.get(row.id)!,
      isSelf,
      isFriend,
      requestPending,
      pendingDirection,
      blockedByMe,
    };
  });

  const nextOffset = offset + results.length < total ? offset + results.length : null;
  const cursorValue = nextOffset === null ? null : String(nextOffset);
  let note: string;
  if (results.length === 0) {
    note = offset > 0 ? 'No more matches.' : 'No character matches that name.';
  } else if (offset + results.length < total) {
    note =
      offset === 0
        ? `Showing the first ${results.length} of ${total}. Add a letter to narrow it.`
        : `Showing ${offset + 1}-${offset + results.length} of ${total}. Add a letter to narrow it.`;
  } else if (offset === 0) {
    note = `${total} match${total === 1 ? '' : 'es'}.`;
  } else {
    note = `Showing ${offset + 1}-${total} of ${total}.`;
  }

  return {
    query,
    minChars: SEARCH_QUERY_MIN,
    limit,
    offset,
    total,
    results,
    note,
    cursor: cursorValue,
    nextCursor: cursorValue,
    next: cursorValue,
    before: cursorValue,
    nextBefore: cursorValue,
    nextOffset,
    hasMore: nextOffset !== null,
  };
}
