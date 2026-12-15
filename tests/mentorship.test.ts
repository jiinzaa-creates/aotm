/**
 * A hand on the road.
 *
 * These tests drive the real mentorship services against the throwaway database.
 * They prove the two roles, the same-account and block refusals, the three-mentee
 * and one-a-day caps, the seven-day expiry, the pre-met rule, claim idempotence,
 * graduation, the end forfeit, the gold ceiling and the promise that neither side
 * gains a stat or experience.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { uid } from '../server/core.ts';
import { validateContent } from '../server/content/index.ts';
import { QUESTS } from '../server/content/quests.ts';
import {
  MENTORSHIP_GOLD_TOTAL,
  MENTORSHIP_MILESTONES,
  MENTORSHIP_POINTS_TOTAL,
  MENTORSHIP_REQUEST_TTL_MS,
  MENTOR_LIFETIME_TITLES,
  MENTOR_MILESTONE_TITLES,
  mentorshipContentErrors,
} from '../server/content/mentorship.ts';
import {
  MENTORSHIP_REQUEST_ACK,
  claimMentorshipMilestone,
  endMentorship,
  mentorshipView,
  requestMentorship,
  respondMentorship,
} from '../server/game/mentorship.ts';
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';
import { derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import { MAIL_SYSTEM_SENDER } from '../server/game/mail.ts';
import { profileByName } from '../server/game/social.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

interface SeedOptions {
  level?: number;
  prestige?: number;
  profession?: Record<string, number>;
  quests?: number;
  guildJoinedAt?: number;
  graduated?: boolean;
  user?: string;
}

interface Seeded {
  id: string;
  user: string;
  name: string;
}

function seed(options: SeedOptions = {}): Seeded {
  seq += 1;
  const user = options.user ?? `u-mentor-${RUN}-${seq}`;
  const id = `c-mentor-${RUN}-${seq}`;
  const name = `Road ${RUN} ${seq}`;
  if (!one<{ id: string }>('SELECT id FROM users WHERE id = ?', user)) {
    run(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      user,
      name,
      name.toLowerCase(),
      'scrypt$test',
      NOW,
    );
  }
  const attrs = { str: 12, dex: 10, agi: 8, vit: 15, int: 12, wis: 9, per: 7, cha: 6, wil: 5, end: 11 };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', ?,
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    JSON.stringify(attrs),
    NOW,
    NOW,
  );
  run(
    `UPDATE characters SET level = ?, prestige = ?, profession_json = ?, mentorship_graduated = ? WHERE id = ?`,
    options.level ?? 1,
    options.prestige ?? 0,
    JSON.stringify(options.profession ?? { gathering: 0, smithing: 0, alchemy: 0 }),
    options.graduated ? 1 : 0,
    id,
  );
  for (let index = 0; index < (options.quests ?? 0); index += 1) {
    run(
      `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey)
       VALUES (?, ?, ?, 'claimed', '{}', ?, ?, 0, 0)`,
      `${id}:quest-${index}`,
      id,
      `mentor-quest-${index}`,
      NOW,
      NOW,
    );
  }
  if (options.guildJoinedAt !== undefined) joinGuild(id, options.guildJoinedAt);
  return { id, user, name };
}

function joinGuild(charId: string, joinedAt: number): string {
  const guildId = `g-mentor-${RUN}-${seq}-${Math.random().toString(36).slice(2, 6)}`;
  run(
    `INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    guildId,
    `Road ${RUN} ${seq}`,
    `road ${RUN} ${seq}`.toLowerCase(),
    `R${guildId.slice(-4)}`.toUpperCase(),
    `r${guildId.slice(-4)}`.toLowerCase(),
    charId,
    joinedAt,
    joinedAt,
  );
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, 'officer', 0, 0, ?)",
    guildId,
    charId,
    joinedAt,
  );
  return guildId;
}

function errorOf(fn: () => unknown): { status: number; message: string } {
  try {
    fn();
  } catch (err) {
    const error = err as { status?: number; message?: string };
    return { status: error.status ?? 0, message: error.message ?? '' };
  }
  throw new Error('expected a refusal');
}

function pendingId(menteeId: string): string {
  return one<{ id: string }>(
    "SELECT id FROM mentorships WHERE mentee_char_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
    menteeId,
  )!.id;
}

function acceptPair(mentor: Seeded, mentee: Seeded): string {
  requestMentorship(loadCharacterOrThrow(mentee.id), mentor.name);
  const id = pendingId(mentee.id);
  respondMentorship(loadCharacterOrThrow(mentor.id), id, true);
  return id;
}

function insertPending(mentor: Seeded, mentee: Seeded): string {
  const id = uid();
  run(
    `INSERT INTO mentorships
       (id, mentor_char_id, mentee_char_id, status, snapshot_level, snapshot_quests, snapshot_tier,
        milestones_claimed_json, created_at, accepted_at, closed_at, ended_by_char_id, requested_by_char_id)
     VALUES (?, ?, ?, 'pending', 0, 0, 0, '[]', ?, NULL, NULL, NULL, ?)`,
    id,
    mentor.id,
    mentee.id,
    Date.now(),
    mentee.id,
  );
  return id;
}

function backdateAccepted(id: string): void {
  run('UPDATE mentorships SET accepted_at = ? WHERE id = ?', NOW - 2 * 86_400_000, id);
}

function setLevel(charId: string, level: number): void {
  run('UPDATE characters SET level = ? WHERE id = ?', level, charId);
}

function goldOf(charId: string): number {
  return one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', charId)!.gold;
}

function mentorPoints(charId: string): number {
  return one<{ mentor_points: number }>('SELECT mentor_points FROM characters WHERE id = ?', charId)!.mentor_points;
}

test('the content is valid and the gold ceiling is far below an ordinary run', () => {
  assert.deepEqual(mentorshipContentErrors(), []);
  assert.deepEqual(validateContent(), []);
  assert.equal(MENTORSHIP_GOLD_TOTAL, 190);
  assert.equal(MENTORSHIP_POINTS_TOTAL, 135);
  assert.equal(MENTORSHIP_MILESTONES.length, 6);
  assert.equal(MENTORSHIP_MILESTONES.filter((entry) => entry.graduates).length, 1);
  assert.equal(MENTOR_MILESTONE_TITLES.length, 2);
  assert.equal(MENTOR_LIFETIME_TITLES.length, 3);

  const questGold = QUESTS.filter((quest) => quest.minLevel <= 25 && !quest.repeatable).reduce(
    (sum, quest) => sum + quest.rewards.gold,
    0,
  );
  assert.ok(questGold > 0);
  assert.ok(MENTORSHIP_GOLD_TOTAL < questGold, 'mentee gold stays below the ordinary 1-25 quest gold');
  assert.ok(MENTORSHIP_GOLD_TOTAL * 100 < questGold, 'mentee gold is under one percent of that run');
});

test('roles follow level and prestige, and a pair shows a name-and-role chip', () => {
  const low = seed({ level: 15 });
  const high = seed({ level: 30 });
  const either = seed({ level: 1, prestige: 1 });

  assert.equal(mentorshipView(low.id).eligibility.canMentee, true);
  assert.equal(mentorshipView(low.id).eligibility.canMentor, false);
  assert.equal(mentorshipView(high.id).eligibility.canMentor, true);
  assert.equal(mentorshipView(high.id).eligibility.canMentee, false);
  assert.equal(mentorshipView(either.id).eligibility.canMentor, true);
  assert.equal(mentorshipView(either.id).eligibility.canMentee, true);

  const id = acceptPair(high, low);
  const view = mentorshipView(low.id);
  assert.equal(view.role, 'mentee');
  assert.equal(view.pairs.length, 1);
  assert.equal(view.pairs[0]!.id, id);
  assert.equal(view.pairs[0]!.otherName, high.name);
  assert.equal(view.pairs[0]!.role, 'mentee');

  const profile = profileByName(low.name);
  assert.deepEqual(profile.mentorship, { role: 'mentee', name: high.name });
  assert.deepEqual(Object.keys(profile.mentorship!).sort(), ['name', 'role'], 'the chip leaks no location or presence');
});

test('a blocked mentorship partner leaves no chip and no name on a profile', () => {
  const owner = seed({ level: 1 });
  const partner = seed({ level: 30 });
  const viewerA = seed({ level: 1 });
  const viewerB = seed({ level: 1 });
  const noPairOwner = seed({ level: 1 });
  acceptPair(partner, owner);

  const baseline = profileByName(owner.name);
  assert.deepEqual(baseline.mentorship, { role: 'mentee', name: partner.name });
  const thirdBefore = profileByName(viewerA.id, owner.name);
  assert.deepEqual(thirdBefore.mentorship, baseline.mentorship, 'an unblocked third party sees the chip');
  assert.deepEqual(profileByName(partner.id, owner.name).mentorship, baseline.mentorship, 'the partner sees the chip');
  assert.deepEqual(profileByName(owner.id, owner.name).mentorship, baseline.mentorship, 'the owner sees the chip');
  const pairBefore = mentorshipView(owner.id).pairs[0]!;
  const historyBefore = mentorshipView(owner.id).historyTotal;

  // The viewer blocks the partner. The profile owner is not blocked, so every
  // public fact stays; only the chip that would name the partner disappears.
  blockPlayer(viewerA.id, partner.name);
  const blockedA = profileByName(viewerA.id, owner.name);
  assert.equal(blockedA.mentorship, null, 'no chip names the blocked partner');
  assert.equal(JSON.stringify(blockedA).includes(partner.name), false, 'no partner name anywhere in the payload');
  const { mentorship: _blockedChip, ...blockedRest } = blockedA;
  const { mentorship: _baselineChip, ...baselineRest } = baseline;
  assert.deepEqual(blockedRest, baselineRest, 'the owner\'s public facts are unchanged');

  // The null chip has the same shape as a profile with no active mentorship.
  const noPair = profileByName(viewerA.id, noPairOwner.name);
  assert.equal(noPair.mentorship, null);
  assert.deepEqual(blockedA.mentorship, noPair.mentorship);
  assert.deepEqual(Object.keys(blockedA).sort(), Object.keys(noPair).sort());

  // Legacy no-viewer callers and the partner themselves keep the ordinary chip.
  assert.deepEqual(profileByName(owner.name).mentorship, baseline.mentorship);
  assert.deepEqual(profileByName(partner.id, owner.name).mentorship, baseline.mentorship);
  assert.deepEqual(profileByName(owner.id, owner.name).mentorship, baseline.mentorship);

  // The pair, its milestones and its history did not move.
  assert.deepEqual(mentorshipView(owner.id).pairs[0], pairBefore);
  assert.equal(mentorshipView(owner.id).historyTotal, historyBefore);

  unblockPlayer(viewerA.id, partner.name);
  assert.deepEqual(profileByName(viewerA.id, owner.name).mentorship, baseline.mentorship, 'unblock restores the chip');

  // The other direction: the partner blocks the viewer.
  blockPlayer(partner.id, viewerB.name);
  const blockedB = profileByName(viewerB.id, owner.name);
  assert.equal(blockedB.mentorship, null);
  assert.equal(JSON.stringify(blockedB).includes(partner.name), false);
  unblockPlayer(partner.id, viewerB.name);
  assert.deepEqual(profileByName(viewerB.id, owner.name).mentorship, baseline.mentorship);

  // A direct block with the profile owner still withholds world and location,
  // and leaves the chip because the viewer has no block with the partner.
  blockPlayer(viewerA.id, owner.name);
  const direct = profileByName(viewerA.id, owner.name);
  assert.equal(direct.world, '');
  assert.equal(direct.location, '');
  assert.deepEqual(direct.mentorship, baseline.mentorship);
  const { world: _world, location: _location, mentorship: _directChip, ...directRest } = direct;
  const { world: _baseWorld, location: _baseLocation, mentorship: _baseChip, ...baseRest } = baseline;
  assert.deepEqual(directRest, baseRest, 'the rest of the profile still reads as before');
  unblockPlayer(viewerA.id, owner.name);
  assert.deepEqual(profileByName(viewerA.id, owner.name), thirdBefore, 'unblock restores the whole profile');
});

test('same account, a blocked pair and an unknown name all get the same generic answer', () => {
  const user = `u-mentor-same-${RUN}`;
  const mentor = seed({ level: 30, user });
  const mentee = seed({ level: 1, user });
  const before = one<{ n: number }>('SELECT COUNT(*) AS n FROM mentorships')!.n;
  const same = requestMentorship(loadCharacterOrThrow(mentee.id), mentor.name);
  assert.equal(same.message, MENTORSHIP_REQUEST_ACK);
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM mentorships')!.n, before);

  const blocker = seed({ level: 30 });
  const blocked = seed({ level: 1 });
  blockPlayer(blocker.id, blocked.name);
  const blockedResult = requestMentorship(loadCharacterOrThrow(blocked.id), blocker.name);
  assert.equal(blockedResult.message, MENTORSHIP_REQUEST_ACK);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM mentorships WHERE mentor_char_id = ? AND mentee_char_id = ?', blocker.id, blocked.id)!
      .n,
    0,
  );

  const unknown = requestMentorship(loadCharacterOrThrow(blocked.id), 'No Such Walker At All');
  assert.equal(unknown.message, MENTORSHIP_REQUEST_ACK);
});

test('a mentor holds three active mentees and takes one new pair per UTC day', () => {
  const mentor = seed({ level: 30 });
  const mentees = [seed({ level: 1 }), seed({ level: 1 }), seed({ level: 1 }), seed({ level: 1 })];
  const first = acceptPair(mentor, mentees[0]!);
  backdateAccepted(first);
  const second = acceptPair(mentor, mentees[1]!);
  backdateAccepted(second);
  acceptPair(mentor, mentees[2]!);
  assert.equal(mentorshipView(mentor.id).activeMentees, 3);

  const fourth = insertPending(mentor, mentees[3]!);
  const full = errorOf(() => respondMentorship(loadCharacterOrThrow(mentor.id), fourth, true));
  assert.equal(full.status, 409);
  assert.match(full.message, /three active mentees/);

  const dailyMentor = seed({ level: 30 });
  const dailyA = seed({ level: 1 });
  const dailyB = seed({ level: 1 });
  acceptPair(dailyMentor, dailyA);
  const dailyPending = insertPending(dailyMentor, dailyB);
  const daily = errorOf(() => respondMentorship(loadCharacterOrThrow(dailyMentor.id), dailyPending, true));
  assert.equal(daily.status, 409);
  assert.match(daily.message, /today/);
});

test('a mentor who ends a pair waits a UTC day; a mentee may ask again at once', () => {
  const mentor = seed({ level: 30 });
  const mentee = seed({ level: 1 });
  const other = seed({ level: 1 });
  const id = acceptPair(mentor, mentee);
  backdateAccepted(id);
  endMentorship(loadCharacterOrThrow(mentor.id), id);

  const waiting = insertPending(mentor, other);
  const refused = errorOf(() => respondMentorship(loadCharacterOrThrow(mentor.id), waiting, true));
  assert.equal(refused.status, 409);
  assert.match(refused.message, /ended a pair today/);

  const nextMentor = seed({ level: 30 });
  const again = requestMentorship(loadCharacterOrThrow(mentee.id), nextMentor.name);
  assert.equal(again.message, MENTORSHIP_REQUEST_ACK);
  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM mentorships WHERE mentee_char_id = ? AND status = 'pending'",
      mentee.id,
    )!.n,
    1,
  );
});

test('a fact already true when the pair began pays nothing', () => {
  const mentor = seed({ level: 30 });
  const mentee = seed({
    level: 12,
    quests: 12,
    profession: { gathering: 10, smithing: 0, alchemy: 0 },
    guildJoinedAt: NOW - 10 * 86_400_000,
  });
  const id = acceptPair(mentor, mentee);
  const pair = mentorshipView(mentee.id).pairs[0]!;
  for (const milestoneId of ['level-10', 'quests-10', 'profession-2', 'guild']) {
    const milestone = pair.milestones.find((entry) => entry.id === milestoneId)!;
    assert.equal(milestone.preMet, true, `${milestoneId} was already true`);
    assert.equal(milestone.reached, false, `${milestoneId} does not pay`);
  }
  const before = goldOf(mentee.id);
  const claim = errorOf(() =>
    claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'level-10'),
  );
  assert.equal(claim.status, 409);
  assert.match(claim.message, /already true/);
  assert.equal(goldOf(mentee.id), before);
  assert.equal(mentorPoints(mentor.id), 0);
});

test('a claim pays once, grants the mentor honour and titles, and changes no stat or experience', () => {
  const mentor = seed({ level: 30 });
  const mentee = seed({ level: 1 });
  const id = acceptPair(mentor, mentee);
  setLevel(mentee.id, 10);

  const menteeBefore = loadCharacterOrThrow(mentee.id);
  const mentorBefore = loadCharacterOrThrow(mentor.id);
  const menteeStats = derivedFor(menteeBefore);
  const mentorStats = derivedFor(mentorBefore);
  const menteeXp = menteeBefore.xp;
  const mentorXp = mentorBefore.xp;
  const goldBefore = menteeBefore.gold;
  const itemsBefore = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', mentee.id)!.n;

  const first = claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'level-10');
  assert.equal(first.reward.gold, 20);
  assert.equal(first.reward.points, 10);
  assert.equal(goldOf(mentee.id), goldBefore + 20);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', mentee.id)!.n,
    itemsBefore + 1,
  );
  assert.equal(mentorPoints(mentor.id), 10);

  const second = errorOf(() => claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'level-10'));
  assert.equal(second.status, 409);
  assert.match(second.message, /already claimed/);
  assert.equal(goldOf(mentee.id), goldBefore + 20, 'the second claim pays nothing');

  const menteeAfter = loadCharacterOrThrow(mentee.id);
  const mentorAfter = loadCharacterOrThrow(mentor.id);
  assert.deepEqual(derivedFor(menteeAfter), menteeStats, 'the mentee gains no stat');
  assert.deepEqual(derivedFor(mentorAfter), mentorStats, 'the mentor gains no stat');
  assert.equal(menteeAfter.xp, menteeXp, 'the mentee gains no experience');
  assert.equal(mentorAfter.xp, mentorXp, 'the mentor gains no experience');

  setLevel(mentee.id, 20);
  claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'level-20');
  for (let index = 0; index < 10; index += 1) {
    run(
      `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey)
       VALUES (?, ?, ?, 'claimed', '{}', ?, ?, 0, 0)`,
      `${mentee.id}:after-${index}`,
      mentee.id,
      `after-quest-${index}`,
      Date.now(),
      Date.now(),
    );
  }
  claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'quests-10');
  assert.ok(loadCharacterOrThrow(mentor.id).titles.includes('Roadwarden'), 'three claims grant Roadwarden');

  run(
    "UPDATE characters SET profession_json = '{\"gathering\":10,\"smithing\":0,\"alchemy\":0}' WHERE id = ?",
    mentee.id,
  );
  claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'profession-2');
  assert.ok(loadCharacterOrThrow(mentor.id).titles.includes('Kindling'), 'fifty lifetime honour grants Kindling');

  joinGuild(mentee.id, Date.now());
  claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'guild');
  assert.ok(loadCharacterOrThrow(mentor.id).titles.includes('First Lantern'), 'five claims grant First Lantern');
  assert.equal(mentorPoints(mentor.id), 85);
});

test('graduation completes the pair, bars a second mentorship as mentee, and still allows mentoring', () => {
  const mentor = seed({ level: 30 });
  const mentee = seed({ level: 1 });
  const id = acceptPair(mentor, mentee);
  setLevel(mentee.id, 25);
  const result = claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'graduation');
  assert.equal(result.reward.gold, 50);
  assert.equal(result.reward.points, 50);
  assert.equal(
    one<{ status: string }>('SELECT status FROM mentorships WHERE id = ?', id)!.status,
    'graduated',
  );
  assert.equal(
    one<{ mentorship_graduated: number }>('SELECT mentorship_graduated FROM characters WHERE id = ?', mentee.id)!
      .mentorship_graduated,
    1,
  );
  const view = mentorshipView(mentee.id);
  assert.equal(view.eligibility.graduated, true);
  assert.equal(view.eligibility.canMentee, false);
  assert.equal(view.history[0]!.status, 'graduated');

  const anotherMentor = seed({ level: 30 });
  const barred = requestMentorship(loadCharacterOrThrow(mentee.id), anotherMentor.name);
  assert.equal(barred.message, MENTORSHIP_REQUEST_ACK);
  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM mentorships WHERE mentee_char_id = ? AND status IN ('pending','active')",
      mentee.id,
    )!.n,
    0,
  );

  setLevel(mentee.id, 30);
  const newMentee = seed({ level: 1 });
  const asMentor = requestMentorship(loadCharacterOrThrow(mentee.id), newMentee.name);
  assert.equal(asMentor.message, MENTORSHIP_REQUEST_ACK);
  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM mentorships WHERE mentor_char_id = ? AND mentee_char_id = ? AND status = 'pending'",
      mentee.id,
      newMentee.id,
    )!.n,
    1,
  );
});

test('ending keeps what was claimed and forfeits the rest', () => {
  const mentor = seed({ level: 30 });
  const mentee = seed({ level: 1 });
  const id = acceptPair(mentor, mentee);
  setLevel(mentee.id, 10);
  claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'level-10');
  const goldAfterClaim = goldOf(mentee.id);
  setLevel(mentee.id, 20);

  endMentorship(loadCharacterOrThrow(mentee.id), id);
  const forfeited = errorOf(() => claimMentorshipMilestone(loadCharacterOrThrow(mentor.id), id, 'level-20'));
  assert.equal(forfeited.status, 409);
  assert.match(forfeited.message, /not active/);
  assert.equal(goldOf(mentee.id), goldAfterClaim);
  const history = mentorshipView(mentee.id).history[0]!;
  assert.equal(history.status, 'ended');
  assert.equal(history.claimedCount, 1);
});

test('a request expires after seven days and cannot be accepted', () => {
  const mentor = seed({ level: 30 });
  const mentee = seed({ level: 1 });
  requestMentorship(loadCharacterOrThrow(mentee.id), mentor.name);
  const id = pendingId(mentee.id);
  run('UPDATE mentorships SET created_at = ? WHERE id = ?', Date.now() - MENTORSHIP_REQUEST_TTL_MS - 1000, id);
  const view = mentorshipView(mentee.id);
  assert.equal(view.outgoing.length, 0);
  assert.equal(view.history[0]!.status, 'expired');
  const refused = errorOf(() => respondMentorship(loadCharacterOrThrow(mentor.id), id, true));
  assert.equal(refused.status, 409);
  assert.match(refused.message, /already answered/);
});

test('offline notices use the one system-mail path, not a second reward path', () => {
  const mentor = seed({ level: 30 });
  const mentee = seed({ level: 1 });
  requestMentorship(loadCharacterOrThrow(mentee.id), mentor.name);
  const requestMail = one<{ n: number; sender_name: string }>(
    'SELECT COUNT(*) AS n, MAX(sender_name) AS sender_name FROM mail WHERE recipient_char_id = ? AND subject = ?',
    mentor.id,
    'A mentorship request',
  )!;
  assert.equal(requestMail.n, 1);
  assert.equal(requestMail.sender_name, MAIL_SYSTEM_SENDER);

  const id = pendingId(mentee.id);
  respondMentorship(loadCharacterOrThrow(mentor.id), id, true);
  const acceptMail = one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM mail WHERE recipient_char_id = ? AND subject = ?',
    mentee.id,
    'A mentorship request',
  )!;
  assert.equal(acceptMail.n, 1);
  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM mail WHERE recipient_char_id IN (?, ?) AND subject = 'A mentorship request' AND (gold > 0 OR items_json <> '[]')",
      mentor.id,
      mentee.id,
    )!.n,
    0,
    'mentorship notices carry no reward',
  );
});
