/**
 * The arena ladder and bout history through a block.
 *
 * A blocked pair must not find each other on the ladder, in its totals, in its
 * ranks or through a cursor from before the block. The viewer's own history
 * keeps every bout and its own result and rating change, but a blocked former
 * opponent is unnamed like any unavailable opponent. Competition, matchmaking
 * and season payout by true rank do not move.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { arenaHistoryPage, arenaLadderPage, arenaView } from '../server/game/arena.ts';
import {
  ARENA_HISTORY_LIMIT,
  ARENA_LADDER_LIMIT,
  ARENA_REWARDS,
  ARENA_SEASON,
  seasonIdFor,
} from '../server/content/arena.ts';
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';

const BASE = Date.now() - 600_000;
const RUN = Math.random().toString(36).slice(2, 8);
const SEASON = seasonIdFor(Date.now());
let seq = 0;

function seedCharacter(): { id: string; name: string } {
  seq += 1;
  const user = `u-arena-block-${RUN}-${seq}`;
  const id = `c-arena-block-${RUN}-${seq}`;
  const name = `Arena Block ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    BASE,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    BASE,
    BASE,
  );
  return { id, name };
}

function seedRating(
  charId: string,
  season: string,
  place: { rating: number; peak?: number; wins?: number; losses?: number; rated?: number },
): void {
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    charId,
    season,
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
  opts: { winner?: string | null; delta?: number; mode?: 'async' | 'live' } = {},
): void {
  const winner = opts.winner === undefined ? attacker : opts.winner;
  const delta = opts.delta ?? 5;
  run(
    `INSERT INTO pvp_matches
       (id, season, mode, status, attacker_char_id, defender_char_id, attacker_rating, defender_rating,
        seed, state_json, winner_char_id, attacker_delta, defender_delta, rated,
        created_at, started_at, last_action_at, turn_deadline, finished_at)
     VALUES (?, ?, ?, 'finished', ?, ?, 1000, 1000, ?, '{}', ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    id,
    SEASON,
    opts.mode ?? 'async',
    attacker,
    defender,
    randomUUID(),
    winner,
    delta,
    -delta,
    finishedAt,
    finishedAt,
    finishedAt,
    finishedAt,
    finishedAt,
  );
}

function cursorId(cursor: string): string {
  return cursor.split(':')[2]!;
}

/** Walk the ladder exactly as the panel does, with one viewer. */
function walkLadder(viewerCharId: string): {
  entries: ReturnType<typeof arenaLadderPage>['entries'];
  pages: ReturnType<typeof arenaLadderPage>['entries'][];
  total: number;
  pageSizes: number[];
} {
  let page = arenaLadderPage(null, ARENA_LADDER_LIMIT, viewerCharId);
  const pages = [page.entries];
  const entries = [...page.entries];
  const pageSizes = [page.entries.length];
  const total = page.total;
  let guard = 0;
  while (page.entries.length === page.pageSize && guard < 30) {
    guard += 1;
    const last = page.entries[page.entries.length - 1]!;
    page = arenaLadderPage(last.cursor, ARENA_LADDER_LIMIT, viewerCharId);
    pages.push(page.entries);
    entries.push(...page.entries);
    pageSizes.push(page.entries.length);
  }
  return { entries, pages, total, pageSizes };
}

function walkHistory(viewerCharId: string): {
  entries: ReturnType<typeof arenaHistoryPage>['entries'];
  total: number;
  pages: number;
} {
  const char = loadCharacterOrThrow(viewerCharId);
  let page = arenaHistoryPage(char);
  const entries = [...page.entries];
  const total = page.total;
  let pages = 1;
  let guard = 0;
  while (page.entries.length === page.pageSize && guard < 10) {
    guard += 1;
    const last = page.entries[page.entries.length - 1]!;
    page = arenaHistoryPage(char, `${last.at}:${last.id}`);
    entries.push(...page.entries);
    pages += 1;
  }
  return { entries, total, pages };
}

after(() => {
  run('DELETE FROM characters WHERE id LIKE ?', `c-arena-block-${RUN}-%`);
  run('DELETE FROM users WHERE id LIKE ?', `u-arena-block-${RUN}-%`);
});

test('a blocked pair is absent from each other\'s ladder pages, totals, ranks and cursors', () => {
  const pairA = seedCharacter();
  const pairB = seedCharacter();
  const third = seedCharacter();

  // Fifty-eight fillers put pair B at original rank 50, exactly on the page
  // boundary, so a hidden row there would leave a short first page if the limit
  // ran before the filter.
  for (let index = 0; index < 58; index += 1) {
    const filler = seedCharacter();
    seedRating(filler.id, SEASON, { rating: 9900 - index * 10 });
  }
  seedRating(pairA.id, SEASON, { rating: 9950, wins: 9, losses: 1 });
  seedRating(pairB.id, SEASON, { rating: 9425, wins: 6, losses: 4 });
  seedRating(third.id, SEASON, { rating: 9300, wins: 5, losses: 5 });

  const beforeA = walkLadder(pairA.id);
  const beforeB = walkLadder(pairB.id);
  const beforeThird = walkLadder(third.id);
  const beforeViewA = arenaView(loadCharacterOrThrow(pairA.id));
  const beforeViewB = arenaView(loadCharacterOrThrow(pairB.id));
  const beforeViewThird = arenaView(loadCharacterOrThrow(third.id));
  const bEntry = beforeA.entries.find((entry) => cursorId(entry.cursor) === pairB.id);
  const aEntry = beforeB.entries.find((entry) => cursorId(entry.cursor) === pairA.id);
  assert.ok(bEntry && aEntry, 'both fighters appear on the full ladder before the block');
  assert.equal(bEntry!.rank, 50, 'the blocked fighter starts on the page boundary');
  const bCursor = bEntry!.cursor;
  const bRankBefore = beforeViewB.standing!.rank;
  assert.equal(bRankBefore, 50);

  blockPlayer(pairA.id, pairB.name);

  const afterA = walkLadder(pairA.id);
  const afterB = walkLadder(pairB.id);
  const afterThird = walkLadder(third.id);
  const viewA = arenaView(loadCharacterOrThrow(pairA.id));
  const viewB = arenaView(loadCharacterOrThrow(pairB.id));
  const viewThird = arenaView(loadCharacterOrThrow(third.id));

  // Neither side sees the other by name, avatar, rating, record or cursor.
  assert.equal(afterA.total, beforeA.total - 1, 'the ladder total drops by the hidden fighter');
  assert.equal(afterB.total, beforeB.total - 1, 'in both directions');
  assert.equal(afterA.entries.length, afterA.total, 'the walk covers every visible ranked fighter');
  assert.equal(afterB.entries.length, afterB.total);
  assert.equal(afterA.entries.some((entry) => cursorId(entry.cursor) === pairB.id), false);
  assert.equal(afterB.entries.some((entry) => cursorId(entry.cursor) === pairA.id), false);
  assert.equal(afterA.entries.some((entry) => entry.name === pairB.name), false);
  assert.equal(afterB.entries.some((entry) => entry.name === pairA.name), false);
  assert.equal(afterA.entries.some((entry) => entry.cursor === bCursor), false);
  assert.equal(viewA.ladder.some((entry) => entry.name === pairB.name), false);
  assert.equal(viewB.ladder.some((entry) => entry.name === pairA.name), false);
  assert.equal(viewA.ladderTotal, afterA.total);
  assert.equal(viewB.ladderTotal, afterB.total);

  // Every page fills with visible rows and ranks stay contiguous from one.
  assert.equal(afterA.pages[0]!.length, ARENA_LADDER_LIMIT, 'the first page still holds fifty visible rows');
  assert.equal(afterA.pageSizes[0], ARENA_LADDER_LIMIT);
  for (let index = 1; index < afterA.pageSizes.length; index += 1) {
    if (index < afterA.pageSizes.length - 1) {
      assert.equal(afterA.pageSizes[index], ARENA_LADDER_LIMIT, 'middle pages stay full');
    }
  }
  assert.equal(afterA.pageSizes.at(-1)! > 0 && afterA.pageSizes.at(-1)! <= ARENA_LADDER_LIMIT, true);
  afterA.entries.forEach((entry, index) => {
    assert.equal(entry.rank, index + 1, `rank is contiguous at ${index}`);
  });
  afterB.entries.forEach((entry, index) => {
    assert.equal(entry.rank, index + 1, `the other direction is contiguous at ${index}`);
  });
  assert.deepEqual(
    afterA.entries.map((entry) => entry.cursor),
    beforeA.entries.filter((entry) => cursorId(entry.cursor) !== pairB.id).map((entry) => entry.cursor),
    'visible rows keep their order with no gap',
  );
  assert.deepEqual(
    afterB.entries.map((entry) => entry.cursor),
    beforeB.entries.filter((entry) => cursorId(entry.cursor) !== pairA.id).map((entry) => entry.cursor),
  );

  // Ranks agree with what the viewer can see. B loses the hidden fighter ahead.
  assert.equal(viewA.standing!.rank, 1, 'the viewer ahead keeps the true visible place');
  assert.equal(viewA.rank, viewA.standing!.rank);
  assert.equal(afterA.entries.find((entry) => cursorId(entry.cursor) === pairA.id)!.rank, 1);
  assert.equal(viewB.standing!.rank, bRankBefore - 1, 'the hidden fighter ahead leaves no gap in place');
  assert.equal(viewB.rank, viewB.standing!.rank);
  assert.equal(afterB.entries.find((entry) => cursorId(entry.cursor) === pairB.id)!.rank, viewB.standing!.rank);

  // A cursor from the hidden row falls back exactly like a missing cursor.
  const hiddenProbe = arenaLadderPage(bCursor, ARENA_LADDER_LIMIT, pairA.id);
  const absentProbe = arenaLadderPage(`${bEntry!.rating}:${bEntry!.rating}:no-such-fighter`, ARENA_LADDER_LIMIT, pairA.id);
  const newest = arenaLadderPage(null, ARENA_LADDER_LIMIT, pairA.id);
  assert.deepEqual(hiddenProbe, newest, 'a hidden cursor cannot open a page or reveal a place');
  assert.deepEqual(hiddenProbe, absentProbe, 'blocked and absent cursors give the same answer');
  assert.deepEqual(Object.keys(hiddenProbe).sort(), ['entries', 'pageSize', 'total']);
  assert.deepEqual(
    Object.keys(hiddenProbe.entries[0]!).sort(),
    Object.keys(beforeA.entries[0]!).sort(),
    'a hidden row leaves no changed response shape',
  );

  // A third party sees the ladder byte-for-byte as before, and views match the walk.
  assert.deepEqual(afterThird.entries, beforeThird.entries, 'a third party ladder is unchanged');
  assert.equal(afterThird.total, beforeThird.total);
  assert.deepEqual(viewThird.ladder, beforeViewThird.ladder);
  assert.equal(viewThird.ladderTotal, beforeViewThird.ladderTotal);
  assert.equal(viewThird.standing!.rank, beforeViewThird.standing!.rank);
  assert.deepEqual(viewA.ladder, afterA.pages[0], 'the arena view carries the filtered newest page');
  assert.equal(viewA.rank, beforeViewA.rank, 'the leader keeps the same displayed place');

  // Unblocking restores the ordinary ladder exactly on both sides.
  unblockPlayer(pairA.id, pairB.name);
  assert.deepEqual(walkLadder(pairA.id).entries, beforeA.entries);
  assert.equal(walkLadder(pairA.id).total, beforeA.total);
  assert.deepEqual(walkLadder(pairB.id).entries, beforeB.entries);
  assert.equal(walkLadder(pairB.id).total, beforeB.total);
  const restoredB = arenaView(loadCharacterOrThrow(pairB.id));
  assert.equal(restoredB.standing!.rank, beforeViewB.standing!.rank);
  assert.equal(restoredB.rank, beforeViewB.rank);
});

test('bout history keeps the viewer\'s own record and leaves a blocked opponent unnamed', () => {
  const viewer = seedCharacter();
  const blockedOpponent = seedCharacter();
  const third = seedCharacter();

  const ids: string[] = [];
  for (let index = 0; index < 25; index += 1) {
    const id = randomUUID();
    ids.push(id);
    const opponent = index % 2 === 0 ? blockedOpponent : third;
    // Two bouts share each millisecond, so paging crosses a tie.
    seedFinishedMatch(id, viewer.id, opponent.id, BASE - Math.floor(index / 2) * 1000, {
      winner: index % 3 === 0 ? opponent.id : viewer.id,
      delta: index % 5 === 0 ? -7 : 5 + index,
      mode: index % 2 === 0 ? 'async' : 'live',
    });
  }

  const beforeViewer = arenaView(loadCharacterOrThrow(viewer.id));
  const beforeOpponent = arenaView(loadCharacterOrThrow(blockedOpponent.id));
  const beforeThird = arenaView(loadCharacterOrThrow(third.id));
  const beforeWalk = walkHistory(viewer.id);
  const beforeOpponentWalk = walkHistory(blockedOpponent.id);
  const beforeThirdWalk = walkHistory(third.id);

  blockPlayer(viewer.id, blockedOpponent.name);

  const viewerView = arenaView(loadCharacterOrThrow(viewer.id));
  const opponentView = arenaView(loadCharacterOrThrow(blockedOpponent.id));
  const thirdView = arenaView(loadCharacterOrThrow(third.id));
  const afterWalk = walkHistory(viewer.id);
  const afterOpponentWalk = walkHistory(blockedOpponent.id);
  const afterThirdWalk = walkHistory(third.id);

  // Every bout stays: the viewer's own record cannot silently lose fights.
  assert.equal(viewerView.historyTotal, 25, 'the history total keeps every bout');
  assert.equal(viewerView.history.length, ARENA_HISTORY_LIMIT);
  assert.equal(afterWalk.total, 25);
  assert.equal(afterWalk.pages, 2);
  assert.deepEqual(afterWalk.entries.map((entry) => entry.id), beforeWalk.entries.map((entry) => entry.id));

  const beforeById = new Map(beforeWalk.entries.map((entry) => [entry.id, entry]));
  assert.equal(viewerView.history.some((entry) => entry.opponentName === blockedOpponent.name), false);
  for (const entry of afterWalk.entries) {
    const before = beforeById.get(entry.id)!;
    const rawIndex = ids.indexOf(entry.id);
    const againstBlocked = rawIndex % 2 === 0;
    assert.equal(entry.result, before.result, 'own result is unchanged');
    assert.equal(entry.ratingDelta, before.ratingDelta, 'own rating delta is unchanged');
    assert.equal(entry.mode, before.mode, 'mode is unchanged');
    assert.equal(entry.rated, before.rated, 'rated flag is unchanged');
    assert.equal(entry.at, before.at, 'time is unchanged');
    assert.equal(
      entry.opponentName,
      againstBlocked ? 'Someone' : before.opponentName,
      'only the blocked opponent\'s name is replaced',
    );
    assert.deepEqual(Object.keys(entry).sort(), Object.keys(before).sort(), 'the row shape does not change');
  }

  // The other side is unnamed too, and keeps every bout and result.
  assert.equal(opponentView.historyTotal, 13);
  assert.equal(afterOpponentWalk.total, 13);
  assert.equal(afterOpponentWalk.entries.some((entry) => entry.opponentName === viewer.name), false);
  assert.equal(opponentView.history.some((entry) => entry.opponentName === viewer.name), false);
  for (const entry of afterOpponentWalk.entries) {
    const before = beforeOpponentWalk.entries.find((row) => row.id === entry.id)!;
    assert.equal(entry.opponentName, 'Someone');
    assert.equal(entry.result, before.result);
    assert.equal(entry.ratingDelta, before.ratingDelta);
    assert.equal(entry.at, before.at);
  }

  // History cursors still reach every bout with the same fixed order.
  assert.deepEqual(
    afterOpponentWalk.entries.map((entry) => entry.id),
    beforeOpponentWalk.entries.map((entry) => entry.id),
  );

  // A third party sees the same history as before the block.
  assert.deepEqual(thirdView.history, beforeThird.history);
  assert.equal(thirdView.historyTotal, beforeThird.historyTotal);
  assert.deepEqual(afterThirdWalk.entries, beforeThirdWalk.entries);
  assert.equal(afterThirdWalk.total, beforeThirdWalk.total);
  assert.deepEqual(beforeViewer.history, beforeWalk.entries.slice(0, ARENA_HISTORY_LIMIT));
  assert.deepEqual(beforeOpponent.history, beforeOpponentWalk.entries.slice(0, ARENA_HISTORY_LIMIT));

  // Unblocking restores the ordinary names on both sides.
  unblockPlayer(viewer.id, blockedOpponent.name);
  const restoredViewer = arenaView(loadCharacterOrThrow(viewer.id));
  const restoredOpponent = arenaView(loadCharacterOrThrow(blockedOpponent.id));
  assert.deepEqual(restoredViewer.history, beforeViewer.history);
  assert.equal(restoredViewer.historyTotal, beforeViewer.historyTotal);
  assert.deepEqual(walkHistory(viewer.id).entries, beforeWalk.entries);
  assert.deepEqual(restoredOpponent.history, beforeOpponent.history);
  assert.deepEqual(walkHistory(blockedOpponent.id).entries, beforeOpponentWalk.entries);
});

test('season payout still uses the true rank when a blocked fighter stands ahead', () => {
  // Put the clock in season 5 so season 4 has just ended and pays out.
  const fakeNow = ARENA_SEASON.epoch + 4 * ARENA_SEASON.days * 86_400_000 + 1000;
  const top = seedCharacter();
  const viewer = seedCharacter();
  seedRating(top.id, 's4', { rating: 3000, wins: 10, losses: 0, rated: 10 });
  seedRating(viewer.id, 's4', { rating: 2800, wins: 8, losses: 2, rated: 10 });
  for (let index = 0; index < 8; index += 1) {
    const other = seedCharacter();
    seedRating(other.id, 's4', { rating: 2500 - index * 100, wins: 5, losses: 5, rated: 10 });
  }
  blockPlayer(viewer.id, top.name);
  const goldBefore = loadCharacterOrThrow(viewer.id).gold;

  const realNow = Date.now;
  Date.now = () => fakeNow;
  let payout: ReturnType<typeof arenaView>['seasonPayout'];
  let second: ReturnType<typeof arenaView>['seasonPayout'];
  let currentLadderTotal = -1;
  try {
    const firstView = arenaView(loadCharacterOrThrow(viewer.id));
    payout = firstView.seasonPayout;
    currentLadderTotal = firstView.ladderTotal;
    second = arenaView(loadCharacterOrThrow(viewer.id)).seasonPayout;
  } finally {
    Date.now = realNow;
  }

  const expectedGold = ARENA_REWARDS.seasonPayouts[1]!.gold;
  assert.equal(payout?.season, 's4');
  assert.equal(payout?.rank, 2, 'the hidden top fighter still counts toward the true payout rank');
  assert.equal(payout?.gold, expectedGold, 'second place still pays second-place gold');
  assert.deepEqual(second, payout, 'the payout is idempotent');
  assert.equal(loadCharacterOrThrow(viewer.id).gold - goldBefore, expectedGold, 'gold is credited once');
  // The visible current-season ladder has no previous-season rows and stays empty.
  assert.equal(currentLadderTotal, 0);
});
