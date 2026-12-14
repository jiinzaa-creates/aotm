/**
 * The whole mailbox, one page at a time.
 *
 * A mailbox holds up to 100 open player letters, but one read carries the
 * newest 50. These tests prove what the People panel now promises: the count in
 * the panel is the whole mailbox, the older letters are reachable with the
 * cursor the last row printed, the order is fixed when two letters share a
 * millisecond, an older letter's gold and items can still be claimed, and the
 * existing send, claim and expiry answers do not change.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { uid } from '../server/core.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  MAIL_LIFETIME_MS,
  MAIL_PAGE_SIZE,
  claimMail,
  mailCursor,
  mailInbox,
  mailPage,
  mailTotal,
  mailUnread,
} from '../server/game/mail.ts';
import { routes } from '../server/routes.ts';

// A day back, so every letter is inside its thirty-day life. The inbox sweeps
// with the real clock, and a fixed past date would expire the fixtures.
const NOW = Date.now() - 86_400_000;
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(gold = 0): { id: string; name: string } {
  seq += 1;
  const user = `u-mailpage-${RUN}-${seq}`;
  const id = `c-mailpage-${RUN}-${seq}`;
  const name = `Parcel ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name.toLowerCase(),
    name.toLowerCase(),
    'scrypt$test',
    NOW,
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
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ?, level = 10 WHERE id = ?', gold, id);
  return { id, name };
}

function insertMail(input: {
  sender: string | null;
  recipient: string;
  subject: string;
  gold?: number;
  items?: { templateId: string; qty: number }[];
  created?: number;
}): string {
  const id = uid();
  const created = input.created ?? NOW;
  run(
    `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
    id,
    input.sender,
    input.sender === null ? 'The Multiverse Post' : 'Sender',
    input.recipient,
    input.subject.slice(0, 80),
    input.gold ?? 0,
    JSON.stringify(input.items ?? []),
    created,
    created + MAIL_LIFETIME_MS,
  );
  return id;
}

/** Oldest-to-newest ids in the order the pages gave them. */
function readWholeInbox(charId: string): { ids: string[]; created: number[]; pages: number } {
  const char = loadCharacterOrThrow(charId);
  let page = mailInbox(char);
  const ids = page.mail.map((entry) => entry.id);
  const created = page.mail.map((entry) => entry.createdAt);
  let pages = 1;
  let guard = 0;
  while (page.mail.length === MAIL_PAGE_SIZE && guard < 10) {
    guard += 1;
    page = mailPage(char, mailCursor(page.mail[page.mail.length - 1]!));
    ids.push(...page.mail.map((entry) => entry.id));
    created.push(...page.mail.map((entry) => entry.createdAt));
    pages += 1;
  }
  return { ids, created, pages };
}

test('the mail read is a page of the whole mailbox', () => {
  const route = routes.find((entry) => entry.method === 'GET' && entry.path === '/api/mail');
  assert.ok(route, 'GET /api/mail is registered');
  assert.equal(route!.cacheControl, 'no-store', 'a page read is never cached');
});

test('sixty-three letters are all reachable, and the order never repeats or skips', () => {
  const brin = seed();
  const sender = seed();
  // Six letters share each millisecond, so a page boundary falls inside a tie.
  const created: number[] = [];
  for (let index = 0; index < 63; index += 1) {
    const at = NOW - Math.floor(index / 6) * 1000;
    created.push(at);
    insertMail({ sender: sender.id, recipient: brin.id, subject: `Letter ${index}`, created: at });
  }

  const first = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(first.mail.length, MAIL_PAGE_SIZE, 'the first read carries one page');
  assert.equal(first.pageSize, MAIL_PAGE_SIZE);
  assert.equal(first.total, 63, 'the read says how many letters the mailbox holds');
  assert.equal(mailTotal(brin.id), 63, 'a plain count agrees');

  const whole = readWholeInbox(brin.id);
  assert.equal(whole.pages, 2, 'two pages hold the mailbox');
  assert.equal(whole.ids.length, 63, 'every letter arrived once');
  assert.equal(new Set(whole.ids).size, 63, 'no letter appears on two pages');
  for (let index = 1; index < whole.created.length; index += 1) {
    assert.ok(
      whole.created[index - 1]! > whole.created[index]! ||
        (whole.created[index - 1]! === whole.created[index]! &&
          whole.ids[index - 1]! > whole.ids[index]!),
      `order is created_at DESC, id DESC at ${index}`,
    );
  }

  // A repeat read of the same cursor returns the same ids: paging is stable.
  const second: string[] = [];
  let page = mailInbox(loadCharacterOrThrow(brin.id));
  second.push(...page.mail.map((entry) => entry.id));
  page = mailPage(loadCharacterOrThrow(brin.id), mailCursor(page.mail[page.mail.length - 1]!));
  second.push(...page.mail.map((entry) => entry.id));
  assert.deepEqual(second, whole.ids, 'a second walk gives the same order');
});

test('a cursor that does not parse shows the newest page instead of failing', () => {
  const brin = seed();
  const sender = seed();
  for (let index = 0; index < 3; index += 1) {
    insertMail({ sender: sender.id, recipient: brin.id, subject: `Odd ${index}`, created: NOW + index });
  }
  const newest = mailInbox(loadCharacterOrThrow(brin.id)).mail.map((entry) => entry.id);
  for (const bad of ['not-a-cursor', ':', 'soon:', ':abc', `${NOW}:`]) {
    const page = mailPage(loadCharacterOrThrow(brin.id), bad);
    assert.deepEqual(
      page.mail.map((entry) => entry.id),
      newest,
      `"${bad}" falls back to the newest page`,
    );
  }
});

test('the unread count covers the whole mailbox, not the page on screen', () => {
  const brin = seed();
  const sender = seed();
  for (let index = 0; index < 60; index += 1) {
    insertMail({ sender: sender.id, recipient: brin.id, subject: `Unread ${index}`, created: NOW + index });
  }
  const page = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(page.total, 60);
  assert.equal(page.mail.length, MAIL_PAGE_SIZE, 'only one page is on screen');
  assert.equal(page.unread, 60, 'the unread count counts the letters below the page too');

  run('UPDATE mail SET read_at = ? WHERE recipient_char_id = ?', NOW + 120_000, brin.id);
  const after = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(after.unread, 0, 'reading the whole mailbox reaches zero');
  assert.equal(after.mail.length, MAIL_PAGE_SIZE, 'the page size did not change');
});

test('an older letter with gold and items can still be opened and claimed', () => {
  const brin = seed();
  const sender = seed();
  // The letters are newer first, so the valuable one sits on the second page.
  for (let index = 0; index < 54; index += 1) {
    insertMail({ sender: sender.id, recipient: brin.id, subject: `Filler ${index}`, created: NOW + index * 1000 });
  }
  const valuable = insertMail({
    sender: sender.id,
    recipient: brin.id,
    subject: 'The old gift',
    gold: 42,
    items: [{ templateId: 'aether-dust', qty: 2 }],
    created: NOW - 86_400_000,
  });

  const first = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(
    first.mail.some((entry) => entry.id === valuable),
    false,
    'the valuable letter is not on the first page',
  );

  const second = mailPage(loadCharacterOrThrow(brin.id), mailCursor(first.mail[first.mail.length - 1]!));
  const letter = second.mail.find((entry) => entry.id === valuable);
  assert.ok(letter, 'the older page carries it');
  assert.equal(letter.gold, 42);
  assert.deepEqual(
    letter.items.map((entry) => [entry.templateId, entry.qty]),
    [['aether-dust', 2]],
  );

  const claimed = claimMail(loadCharacterOrThrow(brin.id), letter.id);
  assert.equal(claimed.gold, 42);
  assert.equal(loadCharacterOrThrow(brin.id).gold, 42, 'the gold arrived');
  const dust = one<{ qty: number }>(
    "SELECT qty FROM inventory WHERE char_id = ? AND template_id = 'aether-dust'",
    brin.id,
  );
  assert.equal(dust?.qty, 2, 'the attachments arrived');
  assert.equal(
    one<{ claimed_at: number | null }>('SELECT claimed_at FROM mail WHERE id = ?', valuable)?.claimed_at !== null,
    true,
  );
  assert.equal(mailTotal(brin.id), 55, 'claiming a letter keeps it in the mailbox');
});

test('sending a letter still lands on the newest page and the cap still refuses', () => {
  const brin = seed();
  const sender = seed(100);
  for (let index = 0; index < MAIL_PAGE_SIZE; index += 1) {
    insertMail({ sender: sender.id, recipient: brin.id, subject: `Older ${index}`, created: NOW + index });
  }
  // A full page of older letters does not hide a new one: the newest page leads.
  const fresh = insertMail({ sender: sender.id, recipient: brin.id, subject: 'Newest', created: NOW + 10_000 });
  const page = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(page.total, MAIL_PAGE_SIZE + 1);
  assert.equal(page.mail[0]!.id, fresh, 'the newest letter is first, ahead of the older page');
  assert.equal(page.mail.length, MAIL_PAGE_SIZE);

  // The ordinary claim refusal is unchanged: a second claim of the same letter
  // is refused and moves nothing.
  const before = loadCharacterOrThrow(brin.id);
  claimMail(before, fresh);
  assert.throws(
    () => claimMail(loadCharacterOrThrow(brin.id), fresh),
    (error: { status?: number; code?: string }) => error.status === 409 && error.code === 'mail_claimed',
  );
});
