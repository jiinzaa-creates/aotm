/**
 * Letters that wait.
 *
 * Real modules, real database. These tests prove the promises the mail panel
 * makes: a letter moves gold and plain stacks in one transaction, the recipient
 * claims exactly once, a refusal moves nothing, expiry returns value once and
 * then lets it go, a block is private, and a system letter is ledgered like any
 * other grant.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { uid, type ItemInstance } from '../server/core.ts';
import { rateLimit } from '../server/http.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { generateItem } from '../server/game/loot.ts';
import {
  MAIL_INBOX_CAP,
  MAIL_LIFETIME_MS,
  MAIL_PAGE_SIZE,
  MAIL_SEND_PER_MINUTE,
  MAIL_SYSTEM_SENDER,
  claimMail,
  deleteMail,
  mailCursor,
  mailInbox,
  mailPage,
  mailTotal,
  mailUnread,
  readMail,
  sendMail,
  sendSystemMail,
  sweepMail,
} from '../server/game/mail.ts';
import { blockPlayer, blockedRows, unblockPlayer } from '../server/game/blocks.ts';
import { friendsView, respondToFriendRequest, sendFriendRequest } from '../server/game/friends.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(gold = 500): { id: string; name: string } {
  seq += 1;
  const user = `u-mail-${RUN}-${seq}`;
  const id = `c-mail-${RUN}-${seq}`;
  const name = `Letter ${RUN} ${seq}`;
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

function bag(charId: string, item: ItemInstance, qty = 1, listed = 0, slot: string | null = null): string {
  const id = uid();
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    charId,
    JSON.stringify(item),
    item.templateId,
    slot,
    qty,
    listed,
    NOW,
  );
  return id;
}

function row(id: string): {
  sender_char_id: string | null;
  sender_name: string;
  subject: string;
  gold: number;
  items_json: string;
  expires_at: number;
  read_at: number | null;
  claimed_at: number | null;
} {
  const found = one<{
    sender_char_id: string | null;
    sender_name: string;
    subject: string;
    gold: number;
    items_json: string;
    expires_at: number;
    read_at: number | null;
    claimed_at: number | null;
  }>('SELECT * FROM mail WHERE id = ?', id);
  assert.ok(found, `mail ${id} exists`);
  return found;
}

function insertMail(input: {
  sender: string | null;
  senderName?: string;
  recipient: string;
  subject: string;
  gold?: number;
  items?: { templateId: string; qty: number }[];
  created?: number;
  expires?: number;
  read?: number | null;
  claimed?: number | null;
}): string {
  const id = uid();
  const created = input.created ?? NOW;
  run(
    `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at, read_at, claimed_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)`,
    id,
    input.sender,
    input.senderName ?? 'Sender',
    input.recipient,
    input.subject.slice(0, 80),
    input.gold ?? 0,
    JSON.stringify(input.items ?? []),
    created,
    input.expires ?? created + MAIL_LIFETIME_MS,
    input.read ?? null,
    input.claimed ?? null,
  );
  return id;
}

function refusal(fn: () => unknown): { status: number; code?: string; message: string } {
  try {
    fn();
  } catch (error) {
    return error as { status: number; code?: string; message: string };
  }
  assert.fail('expected a refusal');
}

function ledger(
  mailId: string,
): { char_id: string; amount: number; balance_after: number; counterparty_char_id: string | null }[] {
  return all('SELECT * FROM player_transactions WHERE ref_type = ? AND ref_id = ? ORDER BY at', 'mail', mailId);
}

function auditCount(event: string, mailId: string): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND detail_json LIKE '%' || ? || '%'",
      event,
      mailId,
    )?.n ?? 0
  );
}

/* ------------------------------------------------------------------- send -- */

test('a letter carries gold and a plain stack, and the claim moves each exactly once', () => {
  const alice = seed(500);
  const brin = seed(0);
  const dust = bag(alice.id, generateItem('aether-dust', 'common'), 3);

  const sent = sendMail(
    { ...loadCharacterOrThrow(alice.id), gold: 500 },
    {
      toName: brin.name,
      subject: 'For the road',
      body: 'Two dust and a little gold. Spend it badly.',
      gold: 120,
      items: [{ inventoryId: dust, qty: 2 }],
    },
  );
  assert.ok(sent.mailId);

  const sender = loadCharacterOrThrow(alice.id);
  assert.equal(sender.gold, 380, 'gold left the sender in the same transaction');
  assert.equal(
    one<{ qty: number }>('SELECT qty FROM inventory WHERE id = ?', dust)?.qty,
    1,
    'only the attached units left the stack',
  );
  assert.equal(mailUnread(brin.id), 1, 'the recipient has one unread letter');

  const inbox = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(inbox.mail.length, 1);
  assert.equal(inbox.mail[0]!.senderName, alice.name);
  assert.equal(inbox.mail[0]!.gold, 120);
  assert.deepEqual(inbox.mail[0]!.items, [
    { templateId: 'aether-dust', qty: 2, name: 'Aether Dust', icon: inbox.mail[0]!.items[0]!.icon },
  ]);
  assert.equal(inbox.mail[0]!.readAt, null);
  assert.equal(inbox.mail[0]!.expiresAt, inbox.mail[0]!.createdAt + MAIL_LIFETIME_MS);

  const beforeRead = mailUnread(brin.id);
  const read = readMail(loadCharacterOrThrow(brin.id), sent.mailId);
  assert.equal(read.entry.readAt !== null, true);
  assert.equal(read.unread, beforeRead - 1, 'reading lowers the unread count');

  const claimed = claimMail(loadCharacterOrThrow(brin.id), sent.mailId);
  assert.equal(claimed.gold, 120);
  assert.deepEqual(claimed.items, ['Aether Dust × 2']);
  assert.equal(loadCharacterOrThrow(brin.id).gold, 120, 'the claim paid the exact gold once');
  assert.equal(
    one<{ qty: number }>(
      'SELECT qty FROM inventory WHERE id IN (SELECT id FROM inventory WHERE char_id = ? AND template_id = ?)',
      brin.id,
      'aether-dust',
    )?.qty,
    2,
    'the claim granted the exact quantity',
  );
  assert.equal(row(sent.mailId).claimed_at !== null, true);

  const rows = ledger(sent.mailId);
  assert.equal(rows.length, 2, 'the ledger has one row for each side');
  const fromSender = rows.find((entry) => entry.char_id === alice.id)!;
  const toRecipient = rows.find((entry) => entry.char_id === brin.id)!;
  assert.equal(fromSender.amount, -120);
  assert.equal(fromSender.balance_after, 380);
  assert.equal(fromSender.counterparty_char_id, brin.id);
  assert.equal(toRecipient.amount, 120);
  assert.equal(toRecipient.balance_after, 120);
  assert.equal(toRecipient.counterparty_char_id, alice.id);

  const again = refusal(() => claimMail(loadCharacterOrThrow(brin.id), sent.mailId));
  assert.equal(again.status, 409);
  assert.equal(loadCharacterOrThrow(brin.id).gold, 120, 'a second claim moves nothing');
  assert.equal(
    one<{ total: number }>(
      'SELECT SUM(qty) AS total FROM inventory WHERE char_id = ? AND template_id = ?',
      brin.id,
      'aether-dust',
    )?.total,
    2,
  );
  assert.equal(auditCount('mail.send', sent.mailId), 1);
  assert.equal(auditCount('mail.claim', sent.mailId), 1);
});

test('every bad attachment refuses the whole send and the sender is unchanged', () => {
  const alice = seed(100);
  const brin = seed(0);
  const sender = loadCharacterOrThrow(alice.id);

  const cases: { label: string; item: ItemInstance; qty?: number; code: string; slot?: string; listed?: number }[] = [
    {
      label: 'enhanced',
      item: { ...generateItem('scrap-sword', 'common'), upgrade: 3 },
      code: 'enhanced',
    },
    {
      label: 'affixed',
      item: {
        ...generateItem('minor-potion', 'common'),
        affixes: [{ id: 'test', label: 'Test +1', stat: 'str', value: 1 }],
      },
      code: 'affixed',
    },
    {
      label: 'equipped',
      item: generateItem('scrap-sword', 'common'),
      code: 'equipped',
      slot: 'weapon',
    },
    {
      label: 'listed',
      item: generateItem('minor-potion', 'common'),
      code: 'listed',
      listed: 1,
    },
    {
      label: 'pass-only',
      item: generateItem('ember-archive-blade', 'common'),
      code: 'not_sellable',
    },
    {
      label: 'a weapon',
      item: generateItem('scrap-sword', 'common'),
      code: 'not_stackable',
    },
  ];

  for (const entry of cases) {
    const inventoryId = bag(alice.id, entry.item, 2, entry.listed ?? 0, entry.slot ?? null);
    const before = loadCharacterOrThrow(alice.id);
    const error = refusal(() =>
      sendMail(before, {
        toName: brin.name,
        subject: entry.label,
        body: '',
        gold: 0,
        items: [{ inventoryId, qty: 1 }],
      }),
    );
    assert.equal(error.code, entry.code, `${entry.label} is refused with its own reason`);
    assert.equal(loadCharacterOrThrow(alice.id).gold, before.gold, `${entry.label}: sender gold unchanged`);
    assert.equal(
      one<{ qty: number }>('SELECT qty FROM inventory WHERE id = ?', inventoryId)?.qty,
      2,
      `${entry.label}: the stack is unchanged`,
    );
    assert.equal(mailUnread(brin.id), 0, `${entry.label}: nothing reached the inbox`);
  }

  const stack = bag(alice.id, generateItem('minor-potion', 'common'), 2);
  const tooMany = refusal(() =>
    sendMail(loadCharacterOrThrow(alice.id), {
      toName: brin.name,
      subject: 'Too many',
      body: '',
      items: [{ inventoryId: stack, qty: 3 }],
    }),
  );
  assert.equal(tooMany.code, 'not_enough');

  const broke = seed(10);
  const poor = refusal(() =>
    sendMail(loadCharacterOrThrow(broke.id), {
      toName: brin.name,
      subject: 'Beyond me',
      body: '',
      gold: 11,
    }),
  );
  assert.equal(poor.code, 'insufficient_gold');
  assert.equal(loadCharacterOrThrow(broke.id).gold, 10);
  assert.equal(mailUnread(brin.id), 0);
  assert.equal(sender.gold, 100);
});

test('unknown, self and blocked names give one indistinguishable refusal', () => {
  const alice = seed(50);
  const brin = seed(50);
  const sender = loadCharacterOrThrow(alice.id);

  const unknown = refusal(() => sendMail(sender, { toName: 'No Such Letter', subject: 'Hi', body: '' }));
  const self = refusal(() => sendMail(sender, { toName: alice.name, subject: 'Hi', body: '' }));
  blockPlayer(alice.id, brin.name);
  const blocked = refusal(() => sendMail(sender, { toName: brin.name, subject: 'Hi', body: '' }));

  for (const error of [self, blocked]) {
    assert.equal(error.status, unknown.status);
    assert.equal(error.code, unknown.code);
    assert.equal(error.message, unknown.message);
  }
  assert.equal(unknown.code, 'mail_refused');

  const blockedToSender = refusal(() =>
    sendMail(loadCharacterOrThrow(brin.id), { toName: alice.name, subject: 'Hi', body: '' }),
  );
  assert.equal(blockedToSender.message, unknown.message, 'a block works in both directions');
});

/* ------------------------------------------------------- read, claim, delete -- */

test('another character’s letter, and an unknown id, are the same 404', () => {
  const alice = seed(50);
  const brin = seed(0);
  const cass = seed(0);
  const sent = sendMail(loadCharacterOrThrow(alice.id), { toName: brin.name, subject: 'Private', body: '' });

  const missingId = 'ffffffff-0000-4000-8000-000000000000';
  for (const action of [
    (id: string) => readMail(loadCharacterOrThrow(cass.id), id),
    (id: string) => claimMail(loadCharacterOrThrow(cass.id), id),
    (id: string) => deleteMail(loadCharacterOrThrow(cass.id), id),
  ]) {
    const foreign = refusal(() => action(sent.mailId));
    const missing = refusal(() => action(missingId));
    assert.equal(foreign.status, 404);
    assert.equal(foreign.code, 'no_mail');
    assert.equal(missing.status, foreign.status);
    assert.equal(missing.code, foreign.code);
    assert.equal(missing.message, foreign.message, "another player's id is indistinguishable from an unknown id");
  }

  assert.equal(mailUnread(brin.id), 1, 'the letter is untouched');
  assert.equal(loadCharacterOrThrow(cass.id).gold, 0);
});

test('delete needs a flag while value waits, and goes quietly after it is claimed', () => {
  const alice = seed(100);
  const brin = seed(0);
  const sent = sendMail(loadCharacterOrThrow(alice.id), {
    toName: brin.name,
    subject: 'Keep this',
    body: 'Gold inside.',
    gold: 30,
  });

  const held = refusal(() => deleteMail(loadCharacterOrThrow(brin.id), sent.mailId));
  assert.equal(held.code, 'discard_required');
  assert.equal(row(sent.mailId).gold, 30, 'the refused delete kept the letter');

  claimMail(loadCharacterOrThrow(brin.id), sent.mailId);
  deleteMail(loadCharacterOrThrow(brin.id), sent.mailId);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM mail WHERE id = ?', sent.mailId)?.n,
    0,
    'a claimed letter can be deleted',
  );

  const empty = sendMail(loadCharacterOrThrow(alice.id), { toName: brin.name, subject: 'No gift', body: '' });
  deleteMail(loadCharacterOrThrow(brin.id), empty.mailId);
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM mail WHERE id = ?', empty.mailId)?.n, 0);

  const discarded = sendMail(loadCharacterOrThrow(alice.id), {
    toName: brin.name,
    subject: 'Throw it away',
    body: '',
    gold: 10,
  });
  deleteMail(loadCharacterOrThrow(brin.id), discarded.mailId, true);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM mail WHERE id = ?', discarded.mailId)?.n,
    0,
    'the discarded row is gone',
  );
});

/* ------------------------------------------------------------------ expiry -- */

test('expiry returns value once, then deletes the returned letter without another', () => {
  const brin = seed(0);
  const original = insertMail({
    sender: seed(0).id,
    senderName: 'Old Friend',
    recipient: brin.id,
    subject: 'A gift that waited',
    gold: 50,
    items: [{ templateId: 'aether-dust', qty: 2 }],
    created: NOW - 40 * 86_400_000,
    expires: NOW - 86_400_000,
  });

  const first = mailInbox(loadCharacterOrThrow(brin.id));
  const returned = first.mail.filter((entry) => entry.subject.startsWith('Returned: '));
  assert.equal(returned.length, 1, 'the value came back once');
  assert.equal(returned[0]!.fromSystem, true);
  assert.equal(returned[0]!.senderName, MAIL_SYSTEM_SENDER);
  assert.equal(returned[0]!.gold, 50);
  assert.deepEqual(
    returned[0]!.items.map((entry) => [entry.templateId, entry.qty]),
    [['aether-dust', 2]],
  );
  assert.equal(returned[0]!.returned, true);
  assert.equal(row(original).claimed_at !== null, true, 'the original stops waiting');
  assert.equal(auditCount('mail.return', original), 1);

  const before = one<{ n: number }>('SELECT COUNT(*) AS n FROM mail WHERE recipient_char_id = ?', brin.id)!.n;
  const second = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(second.mail.filter((entry) => entry.subject.startsWith('Returned: ')).length, 1, 'no second copy');
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM mail WHERE recipient_char_id = ?', brin.id)!.n, before);

  // A returned letter has nobody to return it to: expiry removes it with an audit
  // row. The sweep takes an explicit clock so the test does not wait 30 days.
  sweepMail(brin.id, Date.now() + 31 * 86_400_000);
  const after = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(after.mail.filter((entry) => entry.subject.startsWith('Returned: ')).length, 0);
  assert.equal(auditCount('mail.expire', returned[0]!.id), 1);
  assert.equal(loadCharacterOrThrow(brin.id).gold, 0, 'the recipient still has to claim by hand');
});

test('a claim after expiry moves nothing and leaves the returned letter', () => {
  const brin = seed(0);
  const original = insertMail({
    sender: seed(0).id,
    recipient: brin.id,
    subject: 'Too late',
    gold: 25,
    created: NOW - 40 * 86_400_000,
    expires: NOW - 1,
  });

  const error = refusal(() => claimMail(loadCharacterOrThrow(brin.id), original));
  assert.equal(error.status, 409);
  assert.equal(loadCharacterOrThrow(brin.id).gold, 0, 'nothing was paid');
  // The failed claim rolled back its own sweep, so the next inbox read is the
  // moment the return is written. A failure changes nothing.
  const after = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(row(original).claimed_at !== null, true);
  assert.equal(after.mail.filter((entry) => entry.subject.startsWith('Returned: ')).length, 1);
  const returned = all<{ id: string; gold: number }>(
    "SELECT id, gold FROM mail WHERE recipient_char_id = ? AND subject LIKE 'Returned:%'",
    brin.id,
  );
  assert.equal(returned.length, 1);
  assert.equal(returned[0]!.gold, 25);
  assert.equal(mailUnread(brin.id), 1);
});

/* --------------------------------------------------------- cap and system -- */

test('a full inbox refuses a player letter but a system letter still arrives', () => {
  const alice = seed(100);
  const brin = seed(0);
  const other = seed(0);
  for (let index = 0; index < MAIL_INBOX_CAP; index += 1) {
    insertMail({ sender: other.id, recipient: brin.id, subject: `Filler ${index}` });
  }
  assert.equal(mailUnread(brin.id), MAIL_INBOX_CAP);

  const error = refusal(() =>
    sendMail(loadCharacterOrThrow(alice.id), { toName: brin.name, subject: 'One more', body: '' }),
  );
  assert.equal(error.code, 'mail_refused');
  assert.equal(mailUnread(brin.id), MAIL_INBOX_CAP, 'nothing was added');

  const system = sendSystemMail(brin.id, 'A word from the post', 'The post does not wait at the door.', { gold: 10 });
  assert.ok(system.id);
  assert.equal(loadCharacterOrThrow(brin.id).gold, 10, 'system gold is paid at once');
  assert.equal(mailUnread(brin.id), MAIL_INBOX_CAP + 1, 'system mail is exempt from the cap');
  const letter = row(system.id);
  assert.equal(letter.sender_char_id, null);
  assert.equal(letter.sender_name, MAIL_SYSTEM_SENDER);
  const rows = ledger(system.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.amount, 10);
  assert.equal(rows[0]!.char_id, brin.id);
  assert.equal(auditCount('mail.system', system.id), 1);
});

test('the send limit is ten a minute and the eleventh is refused', () => {
  const key = `mail:test-${RUN}`;
  for (let index = 0; index < MAIL_SEND_PER_MINUTE; index += 1) rateLimit(key, MAIL_SEND_PER_MINUTE, 60_000);
  assert.throws(
    () => rateLimit(key, MAIL_SEND_PER_MINUTE, 60_000),
    (error: { status?: number; code?: string }) => error.status === 429 && error.code === 'rate_limited',
  );
});

/* ------------------------------------------------------------------- block -- */

test('a block ends friendship and mail, stays private, and unblocking reopens the door', () => {
  const alice = seed(50);
  const brin = seed(50);
  const a = loadCharacterOrThrow(alice.id);
  const b = loadCharacterOrThrow(brin.id);

  sendFriendRequest(a, brin.name);
  const request = one<{ id: string }>(
    'SELECT id FROM friendships WHERE requester_char_id = ? AND addressee_char_id = ?',
    alice.id,
    brin.id,
  )!;
  respondToFriendRequest(b, request.id, true);
  assert.equal(friendsView(a).friends.length, 1);

  blockPlayer(alice.id, brin.name);
  assert.equal(friendsView(a).friends.length, 0, 'the friendship is gone');
  assert.equal(friendsView(a).blocked.length, 1, 'the blocker sees their list');
  assert.equal(friendsView(a).blocked[0]!.name, brin.name);
  assert.equal(friendsView(b).blocked.length, 0, 'the blocked player sees nothing');
  assert.equal(blockedRows(brin.id).length, 0);

  const unknown = refusal(() => sendMail(a, { toName: 'No Such Letter', subject: 'Hi', body: '' }));
  const fromBlocked = refusal(() => sendMail(b, { toName: alice.name, subject: 'Please', body: '' }));
  assert.equal(fromBlocked.message, unknown.message);
  assert.equal(fromBlocked.code, unknown.code);
  assert.equal(mailUnread(alice.id), 0);

  // A request while blocked is the same generic answer and writes no row.
  const ack = sendFriendRequest(b, alice.name);
  assert.equal(ack.ok, true);
  assert.equal(
    one<{ status: string }>(
      'SELECT status FROM friendships WHERE requester_char_id = ? AND addressee_char_id = ?',
      alice.id,
      brin.id,
    )?.status,
    'blocked',
  );

  // Only the blocker can lift it; the blocked player's call is a quiet no-op.
  unblockPlayer(brin.id, alice.name);
  assert.equal(
    one<{ status: string }>(
      'SELECT status FROM friendships WHERE requester_char_id = ? AND addressee_char_id = ?',
      alice.id,
      brin.id,
    )?.status,
    'blocked',
  );
  unblockPlayer(alice.id, brin.name);
  assert.equal(friendsView(a).blocked.length, 0);
  const sent = sendMail(a, { toName: brin.name, subject: 'After the block', body: '' });
  assert.ok(sent.mailId, 'mail flows again');
});

/* ------------------------------------------------------- block and mailbox -- */

test('a block hides pre-block letters in both directions and unblocking restores them', () => {
  const alice = seed(100);
  const brin = seed(0);
  const cass = seed(0);
  const sentToBrin = sendMail(loadCharacterOrThrow(alice.id), {
    toName: brin.name,
    subject: 'Before the block',
    body: 'Hidden while blocked.',
    gold: 30,
  });
  const sentToAlice = sendMail(loadCharacterOrThrow(brin.id), {
    toName: alice.name,
    subject: 'From the other side',
    body: 'Also hidden.',
  });
  sendSystemMail(brin.id, 'A system notice', 'Still visible.');

  const base = Date.now() - 86_400_000;
  const fillerIds: string[] = [];
  for (let index = 0; index < MAIL_PAGE_SIZE + 5; index += 1) {
    fillerIds.push(
      insertMail({
        sender: cass.id,
        recipient: brin.id,
        subject: `Third party ${index}`,
        created: base + index,
      }),
    );
  }

  const brinBefore = mailInbox(loadCharacterOrThrow(brin.id));
  const aliceBefore = mailInbox(loadCharacterOrThrow(alice.id));
  assert.equal(brinBefore.total, fillerIds.length + 2);
  assert.equal(brinBefore.unread, brinBefore.total);
  assert.equal(aliceBefore.total, 1);

  blockPlayer(alice.id, brin.name);

  const brinAfter = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(brinAfter.mail.some((entry) => entry.id === sentToBrin.mailId), false, 'blocked sender is hidden');
  assert.equal(brinAfter.mail.some((entry) => entry.fromSystem), true, 'system mail is unaffected');
  assert.equal(brinAfter.total, brinBefore.total - 1, 'total excludes the hidden letter');
  assert.equal(brinAfter.unread, brinAfter.total, 'unread matches the visible letters');
  assert.equal(mailUnread(brin.id), brinAfter.unread);
  assert.equal(mailTotal(brin.id), brinAfter.total);

  const ids: string[] = [];
  let page = brinAfter;
  let pages = 1;
  ids.push(...page.mail.map((entry) => entry.id));
  while (page.mail.length === MAIL_PAGE_SIZE && pages < 10) {
    page = mailPage(loadCharacterOrThrow(brin.id), mailCursor(page.mail[page.mail.length - 1]!));
    ids.push(...page.mail.map((entry) => entry.id));
    pages += 1;
  }
  assert.equal(ids.length, brinAfter.total, 'pages cover every visible letter once');
  assert.equal(new Set(ids).size, brinAfter.total, 'no visible letter repeats');
  assert.equal(ids.includes(sentToBrin.mailId), false, 'the hidden letter is on no page');
  for (const id of fillerIds) assert.ok(ids.includes(id), 'third-party letters remain reachable');

  const aliceAfter = mailInbox(loadCharacterOrThrow(alice.id));
  assert.equal(aliceAfter.total, 0, 'the other direction is hidden too');
  assert.equal(aliceAfter.unread, 0);
  assert.equal(aliceAfter.mail.length, 0);

  unblockPlayer(alice.id, brin.name);
  const brinRestored = mailInbox(loadCharacterOrThrow(brin.id));
  assert.equal(brinRestored.total, brinBefore.total, 'the hidden letter returns');
  assert.equal(brinRestored.unread, brinBefore.unread);
  assert.equal(brinRestored.mail.some((entry) => entry.id === sentToBrin.mailId), true);
  const aliceRestored = mailInbox(loadCharacterOrThrow(alice.id));
  assert.equal(aliceRestored.total, 1);
  assert.equal(aliceRestored.mail[0]!.id, sentToAlice.mailId);
});

test('a hidden letter refuses read, claim and delete like an unknown id and moves no value', () => {
  const alice = seed(100);
  const brin = seed(0);
  const dust = bag(alice.id, generateItem('aether-dust', 'common'), 3);
  const sent = sendMail(loadCharacterOrThrow(alice.id), {
    toName: brin.name,
    subject: 'Held value',
    body: '',
    gold: 40,
    items: [{ inventoryId: dust, qty: 2 }],
  });
  blockPlayer(alice.id, brin.name);
  const missingId = 'ffffffff-0000-4000-8000-000000000000';

  for (const action of [
    (id: string) => readMail(loadCharacterOrThrow(brin.id), id),
    (id: string) => claimMail(loadCharacterOrThrow(brin.id), id),
    (id: string) => deleteMail(loadCharacterOrThrow(brin.id), id, true),
  ]) {
    const hidden = refusal(() => action(sent.mailId));
    const missing = refusal(() => action(missingId));
    assert.equal(hidden.status, 404);
    assert.equal(hidden.code, 'no_mail');
    assert.equal(hidden.status, missing.status);
    assert.equal(hidden.code, missing.code);
    assert.equal(hidden.message, missing.message, 'blocked and nonexistent are indistinguishable');
  }

  assert.equal(loadCharacterOrThrow(brin.id).gold, 0, 'no gold was paid');
  assert.equal(
    one<{ total: number }>(
      "SELECT COALESCE(SUM(qty), 0) AS total FROM inventory WHERE char_id = ? AND template_id = 'aether-dust'",
      brin.id,
    )?.total,
    0,
    'no item was granted',
  );
  assert.equal(row(sent.mailId).gold, 40, 'the value stays on the hidden letter');
  assert.equal(row(sent.mailId).claimed_at, null, 'the hidden letter was not claimed or deleted');

  unblockPlayer(alice.id, brin.name);
  const claimed = claimMail(loadCharacterOrThrow(brin.id), sent.mailId);
  assert.equal(claimed.gold, 40, 'the value is paid once after unblocking');
  assert.equal(loadCharacterOrThrow(brin.id).gold, 40);
  assert.equal(
    one<{ total: number }>(
      "SELECT COALESCE(SUM(qty), 0) AS total FROM inventory WHERE char_id = ? AND template_id = 'aether-dust'",
      brin.id,
    )?.total,
    2,
    'the items are granted once after unblocking',
  );
});

test('an expiry return across a block carries the value but no quoted text', () => {
  const alice = seed(0);
  const brin = seed(0);
  const original = insertMail({
    sender: alice.id,
    senderName: alice.name,
    recipient: brin.id,
    subject: 'A secret subject',
    gold: 25,
    items: [{ templateId: 'aether-dust', qty: 1 }],
    created: Date.now() - 40 * 86_400_000,
    expires: Date.now() - 86_400_000,
  });
  run('UPDATE mail SET body = ? WHERE id = ?', 'SECRET BODY TEXT', original);
  blockPlayer(alice.id, brin.name);

  const inbox = mailInbox(loadCharacterOrThrow(brin.id));
  const returned = inbox.mail.filter((entry) => entry.subject.startsWith('Returned: '));
  assert.equal(returned.length, 1, 'the value came back once');
  assert.equal(returned[0]!.gold, 25, 'gold is preserved');
  assert.deepEqual(
    returned[0]!.items.map((entry) => [entry.templateId, entry.qty]),
    [['aether-dust', 1]],
    'items are preserved',
  );
  assert.equal(returned[0]!.body.includes('SECRET BODY TEXT'), false, 'the refused text is not quoted');
  assert.equal(returned[0]!.body.toLowerCase().includes('blocked'), false, 'there is no blocked marker');
  assert.equal(row(original).claimed_at !== null, true, 'the original letter stops waiting');
});
