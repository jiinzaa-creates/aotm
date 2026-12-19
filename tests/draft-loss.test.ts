/**
 * Batch 259: keep uncommitted player work.
 *
 * These tests cover the pure draft/conflict helpers, the account-scoped
 * creation draft, source contracts for the leave guards, and the server rule
 * that a failed creation (taken name) writes no character.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import { HttpError } from '../server/errors.ts';
import { createCharacter } from '../server/game/creation.ts';
import {
  CREATION_DRAFT_KEY,
  CREATION_DRAFT_TTL_MS,
  clearCreationDraft,
  readCreationDraft,
  reconcileTextDraft,
  reconcileTradeOffer,
  sameTradeOffer,
  writeCreationDraft,
  type CreationDraft,
  type DraftStorage,
} from '../web/src/drafts.ts';
import {
  clearUnsavedForTests,
  registerUnsaved,
  unregisterUnsaved,
  unsavedMessages,
} from '../web/src/unsaved.ts';

const source = (path: string): string => readFileSync(path, 'utf8');

function letterTag(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(97 + Math.floor(Math.random() * 26));
  return out;
}

function fakeStorage(): DraftStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

const SAMPLE_DRAFT: CreationDraft = {
  name: 'Draft Hero',
  species: 'human',
  origin: 'verdant-frontier',
  background: 'street-orphan',
  alignment: 'chaos',
  alloc: { str: 4, dex: 6 },
  picks: { bodyShape: 'athletic' },
};

test('unsaved messages are registered per shell scope and removed cleanly', () => {
  clearUnsavedForTests();
  const first = Symbol('first');
  const second = Symbol('second');
  registerUnsaved('main', first, 'Unsent mail');
  registerUnsaved('main', second, 'Unsent note');
  registerUnsaved('side', second, 'Unsent chat');
  assert.deepEqual(unsavedMessages('main'), ['Unsent mail', 'Unsent note']);
  assert.deepEqual(unsavedMessages('side'), ['Unsent chat']);

  registerUnsaved('main', first, 'Updated mail');
  assert.deepEqual(unsavedMessages('main'), ['Updated mail', 'Unsent note']);

  unregisterUnsaved('main', first);
  unregisterUnsaved('side', second);
  assert.deepEqual(unsavedMessages('main'), ['Unsent note']);
  assert.deepEqual(unsavedMessages('side'), []);
  clearUnsavedForTests();
});

test('guild text drafts keep local edits and report a server conflict', () => {
  assert.deepEqual(reconcileTextDraft('new local', 'old', 'old'), {
    value: 'new local',
    conflict: false,
  });
  assert.deepEqual(reconcileTextDraft('old', 'old', 'server changed'), {
    value: 'server changed',
    conflict: false,
  });
  assert.deepEqual(reconcileTextDraft('new local', 'old', 'server changed'), {
    value: 'new local',
    conflict: true,
  });
  assert.deepEqual(reconcileTextDraft('server changed', 'old', 'server changed'), {
    value: 'server changed',
    conflict: false,
  });
});

test('trade offer reconciliation adopts clean updates and keeps conflicting edits', () => {
  const previous = { gold: '10', items: ['a'] };
  const next = { gold: '20', items: ['a', 'b'] };

  assert.deepEqual(reconcileTradeOffer(previous, previous, next), {
    next,
    keepLocal: false,
    conflict: false,
  });

  const local = { gold: '30', items: ['c'] };
  assert.deepEqual(reconcileTradeOffer(local, previous, next), {
    next: local,
    keepLocal: true,
    conflict: true,
  });

  // The player's own save landed: local matches the new server offer.
  assert.deepEqual(reconcileTradeOffer(next, previous, next), {
    next,
    keepLocal: false,
    conflict: false,
  });
  assert.equal(sameTradeOffer({ gold: '05', items: ['b', 'a'] }, { gold: '5', items: ['a', 'b'] }), true);
});

test('creation draft survives a refresh only for the same account and before expiry', () => {
  const storage = fakeStorage();
  const now = 1_800_000_000_000;
  assert.equal(writeCreationDraft(storage, 'acct-a', SAMPLE_DRAFT, now), true);
  assert.deepEqual(readCreationDraft(storage, 'acct-a', now + 1000), SAMPLE_DRAFT);

  // A different account on the same browser gets nothing and the old draft is removed.
  assert.equal(readCreationDraft(storage, 'acct-b', now + 1000), null);
  assert.equal(storage.map.has(CREATION_DRAFT_KEY), false);

  writeCreationDraft(storage, 'acct-a', SAMPLE_DRAFT, now);
  assert.equal(readCreationDraft(storage, 'acct-a', now + CREATION_DRAFT_TTL_MS + 1), null);
  assert.equal(storage.map.has(CREATION_DRAFT_KEY), false);

  writeCreationDraft(storage, 'acct-a', SAMPLE_DRAFT, now);
  clearCreationDraft(storage);
  assert.equal(readCreationDraft(storage, 'acct-a', now + 1), null);
});

test('creation draft rejects corrupt, impossible or over-budget data and storage faults', () => {
  const now = 1_800_000_000_000;
  const storage = fakeStorage();
  storage.map.set(CREATION_DRAFT_KEY, '{bad json');
  assert.equal(readCreationDraft(storage, 'acct-a', now), null);
  assert.equal(storage.map.has(CREATION_DRAFT_KEY), false);

  writeCreationDraft(storage, 'acct-a', { ...SAMPLE_DRAFT, alloc: { str: 6, dex: 5 } }, now);
  assert.equal(readCreationDraft(storage, 'acct-a', now + 1), null, 'more than ten points is refused');

  writeCreationDraft(storage, 'acct-a', SAMPLE_DRAFT, now);
  const stored = JSON.parse(storage.map.get(CREATION_DRAFT_KEY)!) as { expiresAt: number };
  stored.expiresAt = now + CREATION_DRAFT_TTL_MS * 5;
  storage.map.set(CREATION_DRAFT_KEY, JSON.stringify(stored));
  assert.equal(readCreationDraft(storage, 'acct-a', now + 1), null, 'an overlong expiry is refused');

  const refusing: DraftStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('full');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(writeCreationDraft(refusing, 'acct-a', SAMPLE_DRAFT, now), false);
  assert.equal(readCreationDraft(refusing, 'acct-a', now), null);
  clearCreationDraft(refusing);
});

test('the shell asks before leaving unsaved work and names the loss', () => {
  const shell = source('web/src/screens/GameShell.tsx');
  assert.match(shell, /unsavedMessages\('main'\)/, 'main-screen changes ask the registry');
  assert.match(shell, /unsavedMessages\('side'\)/, 'side-tab changes ask the registry');
  assert.match(shell, /title="Leave without finishing\?"/);
  assert.match(shell, /confirmLabel="Discard and leave"/);
  assert.match(shell, /navigate: requestTab/, 'panels navigate through the guard');
  assert.match(shell, /onNavigate=\{requestTab\}/, 'the top bar navigates through the guard');
  assert.match(shell, /Staying keeps everything you typed\./);

  const ui = source('web/src/ui.tsx');
  assert.match(ui, /export function useUnsavedWarning/);
  assert.match(ui, /window\.addEventListener\('beforeunload', onBeforeUnload\)/);
  assert.match(ui, /const onCloseRef = useRef\(onClose\)/, 'modal focus does not reset on each keystroke');
  assert.match(ui, /\}, \[open\]\);\s*\n\s*if \(!open\) return null;/, 'the modal effect depends only on open');
});

test('closing a dirty mail, rename or Mirror dialog confirms and names the loss', () => {
  const social = source('web/src/panels/Social.tsx');
  assert.match(social, /useUnsavedWarning/);
  assert.match(social, /onClose=\{requestCloseCompose\}/);
  assert.match(social, /onClick=\{requestCloseCompose\}/);
  assert.match(social, /title="Discard this letter\?"/);
  assert.match(social, /Its subject, words/);
  assert.match(social, /, gold/);
  assert.match(social, /, and attachments/);

  const character = source('web/src/panels/Character.tsx');
  assert.match(character, /useUnsavedWarning/);
  assert.match(character, /title="Discard this new name\?"/);
  assert.match(character, /has not been saved\. \{character\.name\} stays your name\./);
  assert.match(character, /title="Discard these appearance changes\?"/);
  assert.match(character, /Mirror has not been saved/);
  assert.match(character, /onClose=\{requestCloseRename\}/);
  assert.match(character, /onClose=\{requestCloseMirror\}/);
});

test('shared guild text and trade offers keep drafts when the server changes', () => {
  const guild = source('web/src/panels/Guild.tsx');
  assert.match(guild, /reconcileTextDraft/);
  assert.match(guild, /The motto changed on another screen/);
  assert.match(guild, /The announcement changed on another screen/);
  assert.match(guild, /useUnsavedWarning/);
  assert.match(guild, /Your unsaved guild announcement will be lost\./);

  const trade = source('web/src/panels/Trade.tsx');
  assert.match(trade, /reconcileTradeOffer/);
  assert.match(trade, /The offer changed in another tab or from your partner/);
  assert.match(trade, /Save offer will replace the newer offer/);
  assert.match(trade, /Use the newer offer/);
  assert.match(trade, /Your unsaved trade offer will be lost\./);
});

test('other compose surfaces register their unsaved text with the shell', () => {
  const settings = source('web/src/panels/Settings.tsx');
  assert.match(settings, /Your new recovery codes have not been saved yet and will not be shown again\./);
  assert.match(settings, /Your unsent problem report will be lost\./);
  assert.match(settings, /Your password change entries will be lost\./);
  assert.match(settings, /Your account deletion entries will be lost\./);
  assert.match(settings, /useUnsavedWarning/);

  const chat = source('web/src/components/ChatRoom.tsx');
  assert.match(chat, /'Your unsent chat message will be lost\.', 'side'/);
  const housing = source('web/src/panels/Housing.tsx');
  assert.match(housing, /Your unsent guestbook note will be lost\./);
});

test('character creation keeps an account-scoped 24-hour draft and clears it on success', () => {
  const creation = source('web/src/screens/CreationScreen.tsx');
  assert.match(creation, /userId: string/);
  assert.match(creation, /readCreationDraft\(window\.localStorage, userId\)/);
  assert.match(creation, /writeCreationDraft\(window\.localStorage, userId/);
  assert.match(creation, /kept in this browser for 24 hours, tied to this account/);
  assert.match(creation, /A refresh or a taken name keeps them/);
  assert.match(creation, /await http\('\/api\/characters'[\s\S]*clearCreationDraft[\s\S]*onCreated\(me\)/);
  assert.doesNotMatch(creation, /catch \(err\) \{\s*clearCreationDraft/, 'a failed creation keeps the draft');
  const gate = source('web/src/screens/CharacterGate.tsx');
  assert.match(gate, /userId=\{me\.user\.id\}/);
});

test('a creation refused for a taken name writes no character and consumes no slot', () => {
  const tag = letterTag(5);
  const taken = `Taken${tag}`;
  const now = Date.UTC(2026, 11, 16, 12);
  const userA = `u-draft-a-${tag}`;
  const userB = `u-draft-b-${tag}`;
  for (const id of [userA, userB]) {
    run(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      id,
      id.toLowerCase(),
      'scrypt$test',
      now,
    );
  }
  const first = createCharacter(userA, {
    name: taken,
    species: 'human',
    origin: 'crossroads',
    background: 'street-orphan',
    alignment: 'balance',
    attributes: {},
  });
  const before = {
    total: one<{ n: number }>('SELECT COUNT(*) AS n FROM characters')!.n,
    second: all<{ id: string }>('SELECT id FROM characters WHERE user_id = ?', userB).length,
    firstGold: one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', first.id)!.gold,
  };

  let refused: unknown = null;
  try {
    createCharacter(userB, {
      name: taken,
      species: 'human',
      origin: 'crossroads',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: {},
    });
  } catch (err) {
    refused = err;
  }
  assert.ok(refused instanceof HttpError);
  assert.equal((refused as HttpError).code, 'name_taken');
  assert.equal(
    all<{ id: string }>('SELECT id FROM characters WHERE user_id = ?', userB).length,
    before.second,
    'the failed attempt uses no character slot',
  );
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM characters')!.n, before.total);
  assert.equal(
    one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', first.id)!.gold,
    before.firstGold,
    'the existing owner keeps their character and gold',
  );
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM character_name_history WHERE name_lower = ?', taken.toLowerCase())!.n,
    0,
    'a failed creation leaves no retired name behind',
  );
});
