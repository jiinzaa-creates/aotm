/**
 * Batch 51: find a character by part of a name.
 *
 * The game had exact-name doors only: whisper by exact name, friend request by
 * exact name, a profile URL by exact name. A player who half-remembers a name
 * had nothing. This module answers one question — "who is called something like
 * this?" — and answers it with public facts only.
 *
 * Partial and case-insensitive: the match is a substring of the folded name, so
 * "ash" finds "Ash Warden" and "Bramble Ash". `%` and `_` are escaped, so a
 * query is a name fragment and never a wildcard. Two letters are the floor,
 * because one letter matches half the world and invites a scrape.
 *
 * The result carries name, species, level, power, prestige, guild badge and the
 * public avatar. It never carries gold, account id, e-mail, world, location,
 * equipment or session state: this is a notice board, not a database dump.
 */
import { all, one } from '../db.ts';
import { SPECIES_BY_ID } from '../content/species.ts';
import { avatarsFor, type AvatarView } from './avatar.ts';

/** A query shorter than this is refused with a note, not a world list. */
export const SEARCH_QUERY_MIN = 2;
/** One screen of results; the count still says how many matched. */
export const SEARCH_LIMIT_DEFAULT = 12;
export const SEARCH_LIMIT_MAX = 20;
export const SEARCH_QUERY_MAX = 32;

/** The guild badge: the only guild fact a public card needs. */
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
  /** The public look, the same view every other card draws. */
  avatar: AvatarView;
}

export interface PlayerSearchView {
  query: string;
  minChars: number;
  limit: number;
  /** How many characters match, before the limit. */
  total: number;
  results: PlayerSearchResult[];
  note: string;
}

/**
 * Escapes the two LIKE wildcards so the query is literal text. A backslash
 * escapes itself; the SQL below declares the same escape character, so SQLite
 * and Postgres read the pattern the same way.
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** The guild badge for each character, in one read. */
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

/**
 * Searches by name fragment. Results are ordered exact match, prefix, then
 * substring, and by power inside each group, so the likeliest name is first.
 */
export function searchPlayers(rawQuery: string, rawLimit = SEARCH_LIMIT_DEFAULT): PlayerSearchView {
  const query = String(rawQuery ?? '')
    .trim()
    .slice(0, SEARCH_QUERY_MAX);
  const limit = Math.max(1, Math.min(SEARCH_LIMIT_MAX, Math.floor(rawLimit) || SEARCH_LIMIT_DEFAULT));
  if (query.length < SEARCH_QUERY_MIN) {
    return {
      query,
      minChars: SEARCH_QUERY_MIN,
      limit,
      total: 0,
      results: [],
      note: `Type at least ${SEARCH_QUERY_MIN} letters of a name.`,
    };
  }

  const folded = escapeLike(query.toLowerCase());
  const contains = `%${folded}%`;
  const prefix = `${folded}%`;
  const total =
    one<{ n: number }>("SELECT COUNT(*) AS n FROM characters WHERE name_lower LIKE ? ESCAPE '\\'", contains)?.n ?? 0;
  const rows = all<{
    id: string;
    name: string;
    species: string;
    level: number;
    power: number;
    prestige: number;
  }>(
    `SELECT id, name, species, level, power, prestige
       FROM characters
      WHERE name_lower LIKE ? ESCAPE '\\'
      ORDER BY CASE WHEN name_lower = ? THEN 0 WHEN name_lower LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END,
               power DESC,
               name_lower
      LIMIT ?`,
    contains,
    folded,
    prefix,
    limit,
  );

  const avatars = avatarsFor(rows.map((row) => row.id));
  const guilds = guildsFor(rows.map((row) => row.id));
  const results = rows.map<PlayerSearchResult>((row) => ({
    name: row.name,
    species: row.species,
    speciesName: SPECIES_BY_ID.get(row.species)?.name ?? row.species,
    level: row.level,
    power: row.power,
    prestige: row.prestige,
    guild: guilds.get(row.id) ?? null,
    avatar: avatars.get(row.id)!,
  }));

  const note =
    results.length === 0
      ? 'No character matches that name.'
      : total > results.length
        ? `${total - results.length} more match. Add a letter to narrow it.`
        : `${total} match${total === 1 ? '' : 'es'}.`;
  return { query, minChars: SEARCH_QUERY_MIN, limit, total, results, note };
}
