/**
 * Where you stand in the arena.
 *
 * The view carries the newest fifty ranks and the newest twenty bouts. These
 * tests prove what the panel now promises: every rated fighter has a place even
 * below the newest page, the ranks page by a fixed total order so a tie cannot
 * hide or repeat a fighter, older bouts are reachable with the cursor the last
 * row prints, the counts cover the whole ladder and the whole history, and the
 * reads are never cached.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { arenaHistoryPage, arenaLadder, arenaLadderPage, arenaView } from '../server/game/arena.ts';
import { ARENA_HISTORY_LIMIT, ARENA_LADDER_LIMIT, seasonIdFor } from '../server/content/arena.ts';
import { routes } from '../server/routes.ts';

const BASE = Date.now() - 600_000;
const RUN = Math.random().toString(36).slice(2, 8);
const SEASON = seasonIdFor(Date.now());
let seq = 0;

/* ------------------------------------------------------------------ seed -- */

function seedCharacter(id?: string, name?: string): { id: string; name: string } {
  seq += 1;
  const user = `u-arena-${RUN}-${seq}`;
  const charId = id ?? `c-arena-${RUN}-${seq}`;
  const charName = name ?? `Duelist ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    charName,
    charName.toLowerCase(),
    'scrypt$test',
    BASE,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    charName,
    charName.toLowerCase(),
    BASE,
    BASE,
  );
  return { id: charId, name: charName };
}

function seedRating(
  charId: string,
  place: { rating: number; peak?: number; wins?: number; losses?: number; rated?: number },
): void {
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    charId,
    SEASON,
    place.rating,
    place.peak ?? place.rating,
    place.wins ?? 3,
    place.losses ?? 1,
    place.rated ?? 4,
    BASE,
  );
}

function seedFinishedMatch(
  id: string,
  attacker: string,
  defender: string,
  finishedAt: number,
): void {
  run(
    `INSERT INTO pvp_matches
       (id, season, mode, status, attacker_char_id, defender_char_id, attacker_rating, defender_rating,
        seed, state_json, winner_char_id, attacker_delta, defender_delta, rated,
        created_at, started_at, last_action_at, turn_deadline, finished_at)
     VALUES (?, ?, 'async', 'finished', ?, ?, 1000, 1000, ?, '{}', ?, 5, -5, 1, ?, ?, ?, ?, ?)`,
    id,
    SEASON,
    attacker,
    defender,
    randomUUID(),
    attacker,
    finishedAt,
    finishedAt,
    finishedAt,
    finishedAt,
    finishedAt,
  );
}

/** The whole ladder, walked exactly as the panel walks it. */
function walkLadder(): { cursors: string[]; ranks: number[]; total: number; pages: number } {
  let page = arenaLadderPage();
  const cursors = page.entries.map((entry) => entry.cursor);
  const ranks = page.entries.map((entry) => entry.rank);
  const total = page.total;
  let pages = 1;
  let guard = 0;
  while (page.entries.length === page.pageSize && guard < 20) {
    guard += 1;
    page = arenaLadderPage(page.entries[page.entries.length - 1]!.cursor);
    cursors.push(...page.entries.map((entry) => entry.cursor));
    ranks.push(...page.entries.map((entry) => entry.rank));
    pages += 1;
  }
  return { cursors, ranks, total, pages };
}

function cursorParts(cursor: string): { rating: number; peak: number; id: string } {
  const [rating, peak, id] = cursor.split(':');
  return { rating: Number(rating), peak: Number(peak), id: id! };
}

/** +1 when a sorts after b in the ladder order (rating DESC, peak DESC, id ASC). */
function outOfOrder(a: string, b: string): boolean {
  const left = cursorParts(a);
  const right = cursorParts(b);
  if (left.rating !== right.rating) return left.rating < right.rating;
  if (left.peak !== right.peak) return left.peak < right.peak;
  return left.id > right.id;
}

// The ladder is global, so this suite puts its hundred fighters back when it is
// done and leaves the season as it found it for the files that run after it.
after(() => {
  run('DELETE FROM characters WHERE id LIKE ?', `c-arena-${RUN}-%`);
  run('DELETE FROM users WHERE id LIKE ?', `u-arena-${RUN}-%`);
});

/* ----------------------------------------------------------------- tests -- */

test('the ladder read is a page, and it is never cached', () => {
  for (const path of ['/api/arena/ladder', '/api/arena/history']) {
    const route = routes.find((entry) => entry.method === 'GET' && entry.path === path);
    assert.ok(route, `${path} is registered`);
    assert.equal(route!.cacheControl, 'no-store', `${path} is never cached`);
  }
  assert.equal(ARENA_LADDER_LIMIT, 50, 'the page is the fifty the ladder already carried');
  assert.equal(ARENA_HISTORY_LIMIT, 20, 'the history page is the twenty it already carried');
});

test('a full ladder pages by a fixed order, ties included', () => {
  // Fifty-six rated fighters, so the newest page cannot hold them all, and three
  // of them share a rating and a peak so a page boundary falls inside a tie.
  for (let index = 0; index < 53; index += 1) {
    const char = seedCharacter();
    seedRating(char.id, { rating: 3000 - index * 7 });
  }
  const tieIds = ['a', 'b', 'c'].map((letter) =>
    seedCharacter(`c-arena-${RUN}-tie-${letter}`, `Tied ${letter} ${RUN}`),
  );
  for (const char of tieIds) seedRating(char.id, { rating: 1500, peak: 1500 });

  const whole = walkLadder();
  assert.ok(whole.pages >= 2, 'more than one page holds the ladder');
  assert.equal(arenaLadder(500).length, ARENA_LADDER_LIMIT, 'a request cannot read more than one page');
  assert.equal(whole.total, whole.cursors.length, 'the count covers the ladder, not just the page');
  assert.equal(new Set(whole.cursors).size, whole.cursors.length, 'no rank appears on two pages');
  for (let index = 1; index < whole.ranks.length; index += 1) {
    assert.equal(whole.ranks[index], whole.ranks[index - 1]! + 1, `ranks stay contiguous at ${index}`);
  }
  for (let index = 1; index < whole.cursors.length; index += 1) {
    assert.ok(
      !outOfOrder(whole.cursors[index - 1]!, whole.cursors[index]!),
      `order is rating DESC, peak DESC, id ASC at ${index}`,
    );
  }

  // The tied trio keeps one order, and it is the id order.
  const tiedInWalk = whole.cursors.filter((cursor) => cursor.includes(`-tie-`)).map((cursor) => cursorParts(cursor).id);
  assert.deepEqual(tiedInWalk, [...tiedInWalk].sort(), 'a full tie falls back to the id, ascending');
  assert.deepEqual(walkLadder().cursors, whole.cursors, 'a second walk gives the same order');
});

test('a fighter below the newest page still sees their own place', () => {
  // Fifty-two rated fighters ahead of the viewer, so the newest page cannot hold
  // them all and the viewer's own place is off the page.
  for (let index = 0; index < 52; index += 1) {
    const char = seedCharacter();
    seedRating(char.id, { rating: 2000 - index * 5 });
  }
  const viewer = seedCharacter();
  seedRating(viewer.id, { rating: 100, peak: 100, wins: 0, losses: 4, rated: 4 });

  const view = arenaView(loadCharacterOrThrow(viewer.id));
  assert.ok(view.standing, 'a rated fighter always has a standing');
  assert.equal(view.rank, view.standing!.rank, 'the header rank and the standing row agree');
  assert.equal(view.standing!.rating, 100);
  assert.ok(view.standing!.rank > ARENA_LADDER_LIMIT, 'the viewer sits below the newest page');
  assert.equal(view.ladder.length, ARENA_LADDER_LIMIT, 'the view still carries the newest page');
  assert.equal(view.ladderPageSize, ARENA_LADDER_LIMIT);
  assert.ok(view.ladderTotal >= ARENA_LADDER_LIMIT + 1, 'and says how many are ranked');
  assert.equal(
    view.ladder.some((entry) => entry.rank === view.standing!.rank),
    false,
    'the viewer is not on the newest page',
  );

  // The same place is reachable by paging, so the standing is not a special case.
  const whole = walkLadder();
  assert.equal(whole.total, view.ladderTotal, 'the walk and the view count the same ladder');
  const reached = whole.cursors[view.standing!.rank - 1];
  assert.ok(reached, 'the rank exists on a page');
  assert.equal(cursorParts(reached!).id, viewer.id, 'and it is the viewer');
});

test('a rating tie keeps the same place in the ladder and in the standing', () => {
  const tied = ['d', 'e'].map((letter) => seedCharacter(`c-arena-${RUN}-pair-${letter}`, `Pair ${letter} ${RUN}`));
  for (const char of tied) seedRating(char.id, { rating: 1240, peak: 1240 });

  const first = arenaView(loadCharacterOrThrow(tied[0]!.id));
  const second = arenaView(loadCharacterOrThrow(tied[1]!.id));
  assert.ok(first.standing && second.standing);
  assert.equal(second.standing!.rank, first.standing!.rank + 1, 'a tie is settled by the id, not shared');

  // Walking until each of them turns up gives the same rank the view reported.
  const whole = walkLadder();
  for (const [view, char] of [
    [first, tied[0]!],
    [second, tied[1]!],
  ] as const) {
    const at = whole.ranks.indexOf(view.standing!.rank);
    assert.ok(at >= 0, 'the rank is reached by paging');
    assert.equal(cursorParts(whole.cursors[at]!).id, char.id, 'the row at that rank is the same fighter');
  }
});

test('bouts older than the newest twenty are reachable, in one fixed order', () => {
  const viewer = seedCharacter();
  const opponents = [seedCharacter(), seedCharacter(), seedCharacter()];
  for (let index = 0; index < 25; index += 1) {
    // Two bouts share each millisecond, so a page boundary falls inside a tie.
    seedFinishedMatch(
      randomUUID(),
      viewer.id,
      opponents[index % opponents.length]!.id,
      BASE - Math.floor(index / 2) * 1000,
    );
  }

  const view = arenaView(loadCharacterOrThrow(viewer.id));
  assert.equal(view.history.length, ARENA_HISTORY_LIMIT, 'the view carries the newest page');
  assert.equal(view.historyTotal, 25, 'and says how many bouts are kept');
  assert.equal(view.historyPageSize, ARENA_HISTORY_LIMIT);

  const char = loadCharacterOrThrow(viewer.id);
  let page = arenaHistoryPage(char);
  const ids = page.entries.map((entry) => entry.id);
  const at = page.entries.map((entry) => entry.at);
  let pages = 1;
  let guard = 0;
  while (page.entries.length === page.pageSize && guard < 10) {
    guard += 1;
    const last = page.entries[page.entries.length - 1]!;
    page = arenaHistoryPage(char, `${last.at}:${last.id}`);
    ids.push(...page.entries.map((entry) => entry.id));
    at.push(...page.entries.map((entry) => entry.at));
    pages += 1;
  }
  assert.equal(pages, 2, 'two pages hold the history');
  assert.equal(ids.length, 25, 'every bout arrived once');
  assert.equal(new Set(ids).size, 25, 'no bout appears on two pages');
  assert.equal(page.total, 25, 'the count covers the whole history');
  for (let index = 1; index < ids.length; index += 1) {
    assert.ok(
      at[index - 1]! > at[index]! || (at[index - 1]! === at[index]! && ids[index - 1]! > ids[index]!),
      `order is finished_at DESC, id DESC at ${index}`,
    );
  }

  // A cursor that does not parse shows the newest page instead of failing.
  const newest = arenaHistoryPage(char).entries.map((entry) => entry.id);
  for (const bad of ['not-a-cursor', ':', 'soon:', ':abc', `${BASE}:`]) {
    assert.deepEqual(
      arenaHistoryPage(char, bad).entries.map((entry) => entry.id),
      newest,
      `"${bad}" falls back to the newest page`,
    );
  }
});
