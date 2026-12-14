/**
 * The contribution board of a shared boss.
 *
 * A world boss and a cross-server boss credit the same `boss_damage` table, so
 * one read serves both. The board used to be the newest ten names and damages
 * with no total and no place for a fighter below them; this module pages it by a
 * fixed total order and places the reader.
 */
import { all, one } from '../db.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';

/** The fighters the board shows at once; older places are read by cursor. */
export const BOSS_BOARD_PAGE_SIZE = 10;

export interface BossBoardEntry {
  rank: number;
  name: string;
  damage: number;
  worldId: string;
  worldName: string;
  /** An opaque place in the order; hand it back to read the next page. */
  cursor: string;
}

export interface BossBoardPage {
  entries: BossBoardEntry[];
  total: number;
  pageSize: number;
  /** The reader's own row, whether or not the newest page holds it. */
  standing: BossBoardEntry | null;
}

/**
 * The order is total: damage first, then the character id. Two fighters who have
 * landed the same damage keep a steady place, so a page boundary can neither hide
 * one of them nor show one twice. A cursor that does not parse is ignored, so a
 * hand-edited link shows the top of the board.
 */
const BOARD_SELECT = `SELECT b.char_id, COALESCE(c.name, 'Unknown') AS name, b.damage, b.world_id
   FROM boss_damage b LEFT JOIN characters c ON c.id = b.char_id
  WHERE b.boss_instance = ?`;
const BOARD_NEWEST = ' ORDER BY b.damage DESC, b.char_id ASC LIMIT ?';
const BOARD_OLDER = ' AND (b.damage < ? OR (b.damage = ? AND b.char_id > ?))';

interface BoardRow {
  char_id: string;
  name: string;
  damage: number;
  world_id: string;
}

function boardCursorOf(before: string | null | undefined): { damage: number; charId: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const damage = Number(before.slice(0, cut));
  const charId = before.slice(cut + 1);
  if (!Number.isInteger(damage) || damage < 0 || charId.length > 64) return null;
  return { damage, charId };
}

/** Places that sort ahead of this one: the count is the rank minus one. */
export function boardRankBase(instanceId: string, damage: number, charId: string): number {
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM boss_damage b
        WHERE b.boss_instance = ? AND (b.damage > ? OR (b.damage = ? AND b.char_id < ?))`,
      instanceId,
      damage,
      damage,
      charId,
    )?.n ?? 0
  );
}

export function boardTotal(instanceId: string): number {
  return (one<{ n: number }>('SELECT COUNT(*) AS n FROM boss_damage WHERE boss_instance = ?', instanceId)?.n ?? 0);
}

function boardEntry(row: BoardRow, rank: number): BossBoardEntry {
  return {
    rank,
    name: row.name,
    damage: row.damage,
    worldId: row.world_id,
    worldName: WORLD_BY_ID.get(row.world_id)?.name ?? row.world_id,
    cursor: `${row.damage}:${row.char_id}`,
  };
}

/**
 * One instance's contribution board, a page at a time. The board was already
 * public to every player at a door (`bossStateFor` carried the top ten names and
 * damages), so paging adds reach, not visibility. `viewerCharId` is only used to
 * place the reader's own row.
 */
export function bossBoardPage(
  instanceId: string,
  viewerCharId: string | null,
  before?: string | null,
): BossBoardPage {
  const cursor = boardCursorOf(before);
  // A cursor names the last row already read, so the page starts one rank later.
  const base = cursor ? boardRankBase(instanceId, cursor.damage, cursor.charId) + 1 : 0;
  const rows = all<BoardRow>(
    BOARD_SELECT + (cursor ? BOARD_OLDER : '') + BOARD_NEWEST,
    ...(cursor
      ? [instanceId, cursor.damage, cursor.damage, cursor.charId, BOSS_BOARD_PAGE_SIZE]
      : [instanceId, BOSS_BOARD_PAGE_SIZE]),
  );
  let standing: BossBoardEntry | null = null;
  if (viewerCharId) {
    const mine = one<BoardRow>(BOARD_SELECT + ' AND b.char_id = ?', instanceId, viewerCharId);
    if (mine) standing = boardEntry(mine, boardRankBase(instanceId, mine.damage, mine.char_id) + 1);
  }
  return {
    entries: rows.map((row, index) => boardEntry(row, base + index + 1)),
    total: boardTotal(instanceId),
    pageSize: BOSS_BOARD_PAGE_SIZE,
    standing,
  };
}
