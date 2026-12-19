/**
 * Name integrity: one name, one owner, everywhere a player can be named,
 * searched, invited, mailed, traded with or reported.
 *
 * The promises under test:
 *   * character names and guild names fold case and common lookalike spacing
 *     or apostrophes to one key, and the reserved words match on characters,
 *     companions, guild names and guild tags;
 *   * two simultaneous claims for the same character name, username, guild
 *     name or guild tag leave exactly one winner and an honest refusal, with
 *     no guild fee charged to the loser;
 *   * a former character name stays reserved after a rename, so another player
 *     cannot claim it;
 *   * a typed recipient name resolves to exactly one character and the reply
 *     names that character, with value moving only to them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { all, one, run } from '../server/db.ts';
import { applyPresenceUpdate } from '../server/hub.ts';
import { createCharacter, validateCharacterName } from '../server/game/creation.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { createGuild, disbandGuild } from '../server/game/guild.ts';
import { createUser } from '../server/auth.ts';
import { renameCharacter } from '../server/game/rename.ts';
import { claimMail, sendMail } from '../server/game/mail.ts';
import { inviteTrade } from '../server/game/trade.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.UTC(2026, 11, 18, 12);
const RUN = Array.from({ length: 4 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
let seq = 0;

function suffix(): string {
  seq += 1;
  const letter = String.fromCharCode(64 + ((seq - 1) % 26) + 1);
  return `${RUN}${letter}`;
}

function refusal(fn: () => unknown): { code?: string; status?: number; message?: string } {
  try {
    fn();
    return {};
  } catch (err) {
    return err as { code?: string; status?: number; message?: string };
  }
}

function seedUser(): string {
  const n = suffix();
  const id = `u-name-${n}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    `User${n}`,
    `user${n}`.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  return id;
}

function seedCharacter(opts: { userId?: string; name?: string; gold?: number } = {}): { id: string; name: string; userId: string } {
  const userId = opts.userId ?? seedUser();
  const id = `c-name-${userId}-${++seq}`;
  const name = opts.name ?? `N${suffix()}`;
  const attrs = { str: 8, dex: 8, agi: 8, vit: 8, int: 8, wis: 8, per: 8, cha: 8, wil: 8, end: 8 };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', ?, 100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?, ?)`,
    id,
    userId,
    name,
    name.toLowerCase(),
    JSON.stringify(attrs),
    opts.gold ?? 5000,
    NOW,
    NOW,
  );
  return { id, userId, name };
}

interface ChildResult {
  ok: boolean;
  code?: string;
  status?: number;
  message?: string;
  name?: string;
  charId?: string;
}

function runChild(source: string): Promise<ChildResult> {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', source], {
      cwd: ROOT,
      env: process.env,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      const line = out.split('\n').find((entry) => entry.startsWith('RESULT '));
      if (!line) {
        reject(new Error(`child exited ${code}\nstdout: ${out}\nstderr: ${err}`));
        return;
      }
      done(JSON.parse(line.slice(7)) as ChildResult);
    });
  });
}

function moduleUrl(path: string): string {
  return pathToFileURL(resolve(ROOT, path)).href;
}

test('reserved words, lookalike characters and spacing fold to one character name', () => {
  for (const attempt of ['admin', '  AdMiN  ', 'system', 'Moderator', 'NPC']) {
    assert.equal(refusal(() => validateCharacterName(attempt)).code, 'reserved_name', attempt);
  }
  for (const attempt of ['Ａｄｍｉｎ', 'Ad\u200bmin', 'Ad\u200dmin']) {
    assert.equal(refusal(() => validateCharacterName(attempt)).code, 'bad_name', attempt);
  }

  const userId = seedUser();
  const name = `Ash ${suffix()}`;
  const created = createCharacter(userId, {
    name: `Ash  ${name.slice(4)}`,
    species: 'human',
    origin: 'crossroads',
    background: 'street-orphan',
    alignment: 'balance',
    attributes: {},
  });
  assert.equal(created.name, name, 'extra spacing is folded before storage');
  assert.equal(refusal(() => validateCharacterName(`  ${name.toLowerCase()}  `)).code, 'name_taken');
  assert.equal(refusal(() => validateCharacterName(`ASH   ${name.slice(4)}`)).code, 'name_taken');
});

test('guild names collapse spacing and apostrophe lookalikes and obey the reserved list', () => {
  const a = seedCharacter();
  const b = seedCharacter();
  const c = seedCharacter();
  const name = `Kings’  Guard ${RUN}`;

  const founded = createGuild(loadCharacterOrThrow(a.id), { name, tag: `K${RUN}` });
  assert.equal(founded.name, `Kings' Guard ${RUN}`, 'curly apostrophe and double space fold to one spelling');
  assert.equal(
    one<{ name_lower: string }>('SELECT name_lower FROM guilds WHERE id = ?', founded.id)!.name_lower,
    `kings' guard ${RUN}`.toLowerCase(),
  );

  assert.equal(
    refusal(() => createGuild(loadCharacterOrThrow(b.id), { name: `kings' guard ${RUN}`, tag: `M${RUN}` })).code,
    'guild_name_taken',
    'case and straight apostrophe hit the same key',
  );
  assert.equal(
    refusal(() => createGuild(loadCharacterOrThrow(b.id), { name: `KINGS’ GUARD ${RUN}`, tag: `M${RUN}` })).code,
    'guild_name_taken',
    'case and curly apostrophe hit the same key',
  );
  assert.equal(
    refusal(() => createGuild(loadCharacterOrThrow(b.id), { name: `Kings'   Guard ${RUN}`, tag: `M${RUN}` })).code,
    'guild_name_taken',
    'a double quote fold also shares the key',
  );

  assert.equal(
    refusal(() => createGuild(loadCharacterOrThrow(b.id), { name: 'Admin', tag: `M${RUN}` })).code,
    'reserved_name',
    'a reserved guild name is refused',
  );
  assert.equal(
    refusal(() => createGuild(loadCharacterOrThrow(b.id), { name: `Shadow ${RUN}`, tag: 'GM' })).code,
    'reserved_name',
    'a reserved guild tag is refused',
  );
  assert.match(
    refusal(() => createGuild(loadCharacterOrThrow(b.id), { name: 'No', tag: `M${RUN}` })).message ?? '',
    /hyphens/,
    'the guild-name refusal lists the allowed punctuation it really accepts',
  );

  const second = createGuild(loadCharacterOrThrow(b.id), { name: `Shadow ${RUN}`, tag: `M${RUN}` });
  assert.equal(second.tag, `M${RUN}`);
  // Current behaviour, recorded for the audit: a disbanded guild name and tag
  // are free again at once for a different founder.
  disbandGuild(loadCharacterOrThrow(b.id));
  const reused = createGuild(loadCharacterOrThrow(c.id), { name: `Shadow ${RUN}`, tag: `M${RUN}` });
  assert.equal(reused.name, `Shadow ${RUN}`);
});

test('two simultaneous character name claims leave one winner and an honest refusal', async () => {
  const userA = seedUser();
  const userB = seedUser();
  const name = `Race${RUN}`;
  const createModule = JSON.stringify(moduleUrl('server/game/creation.ts'));
  const source = (userId: string) => `
    import { createCharacter } from ${createModule};
    try {
      const c = createCharacter(${JSON.stringify(userId)}, {
        name: ${JSON.stringify(name)},
        species: 'human',
        origin: 'crossroads',
        background: 'street-orphan',
        alignment: 'balance',
        attributes: {},
      });
      console.log('RESULT ' + JSON.stringify({ ok: true, name: c.name, charId: c.id }));
    } catch (e) {
      console.log('RESULT ' + JSON.stringify({ ok: false, code: e.code, status: e.status, message: e.message, name: e.name }));
    }
  `;
  const results = await Promise.all([runChild(source(userA)), runChild(source(userB))]);
  assert.equal(results.filter((entry) => entry.ok).length, 1, 'exactly one simultaneous claim wins');
  const loser = results.find((entry) => !entry.ok)!;
  assert.equal(loser.code, 'name_taken');
  assert.equal(loser.status, 409);
  assert.equal(loser.message, 'That name is already taken by another legend.');
  assert.equal(
    all('SELECT id FROM characters WHERE name_lower = ?', name.toLowerCase()).length,
    1,
    'the database holds one row for the normalized name',
  );
  const loserUser = results[0].ok ? userB : userA;
  assert.equal(all('SELECT id FROM characters WHERE user_id = ?', loserUser).length, 0, 'the loser keeps the slot');
});

test('two simultaneous username claims leave one winner and an honest refusal', async () => {
  const name = `Race${RUN}`;
  const authModule = JSON.stringify(moduleUrl('server/auth.ts'));
  const source = (username: string) => `
    import { createUser } from ${authModule};
    try {
      const user = createUser(${JSON.stringify(username)}, 'multiverse-123', null);
      console.log('RESULT ' + JSON.stringify({ ok: true, name: user.username }));
    } catch (e) {
      console.log('RESULT ' + JSON.stringify({ ok: false, code: e.code, status: e.status, message: e.message, name: e.name }));
    }
  `;
  const results = await Promise.all([runChild(source(name)), runChild(source(name.toLowerCase()))]);
  assert.equal(results.filter((entry) => entry.ok).length, 1, 'exactly one simultaneous registration wins');
  const loser = results.find((entry) => !entry.ok)!;
  assert.equal(loser.code, 'username_taken');
  assert.equal(loser.status, 409);
  assert.equal(
    all('SELECT id FROM users WHERE username_lower = ?', name.toLowerCase()).length,
    1,
    'case variants share one account key',
  );
});

test('two simultaneous guild claims of one normalized name leave one winner and no fee taken', async () => {
  const a = seedCharacter({ gold: 5000 });
  const b = seedCharacter({ gold: 5000 });
  const guildModule = JSON.stringify(moduleUrl('server/game/guild.ts'));
  const charModule = JSON.stringify(moduleUrl('server/game/character.ts'));
  const source = (charId: string, name: string, tag: string) => `
    import { createGuild } from ${guildModule};
    import { loadCharacterOrThrow } from ${charModule};
    try {
      const guild = createGuild(loadCharacterOrThrow(${JSON.stringify(charId)}), {
        name: ${JSON.stringify(name)},
        tag: ${JSON.stringify(tag)},
      });
      console.log('RESULT ' + JSON.stringify({ ok: true, charId: ${JSON.stringify(charId)}, name: guild.name }));
    } catch (e) {
      console.log('RESULT ' + JSON.stringify({ ok: false, charId: ${JSON.stringify(charId)}, code: e.code, status: e.status, message: e.message, name: e.name }));
    }
  `;
  const results = await Promise.all([
    runChild(source(a.id, `Twin  Banner ${RUN}`, `A${RUN}`)),
    runChild(source(b.id, `twin banner ${RUN}`, `B${RUN}`)),
  ]);
  assert.equal(results.filter((entry) => entry.ok).length, 1, 'exactly one simultaneous guild claim wins');
  const loser = results.find((entry) => !entry.ok)!;
  assert.equal(loser.code, 'guild_name_taken');
  assert.equal(loser.status, 409);

  const rows = all<{ id: string; name_lower: string; leader_char_id: string }>(
    'SELECT id, name_lower, leader_char_id FROM guilds WHERE name_lower = ?',
    `twin banner ${RUN}`.toLowerCase(),
  );
  assert.equal(rows.length, 1, 'one guild row exists for the normalized name');
  const winnerId = rows[0]!.leader_char_id;
  const loserId = winnerId === a.id ? b.id : a.id;
  assert.equal(
    one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', loserId)!.gold,
    5000,
    'the failed founder keeps all their gold',
  );
});

test('a renamed former name cannot be reclaimed by another player', () => {
  const owner = seedCharacter();
  const newName = `New${suffix()}`;
  renameCharacter(loadCharacterOrThrow(owner.id), newName);
  assert.equal(refusal(() => validateCharacterName(owner.name)).code, 'name_taken', 'the former name stays reserved');

  const otherUser = seedUser();
  const attempt = refusal(() =>
    createCharacter(otherUser, {
      name: owner.name,
      species: 'human',
      origin: 'crossroads',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: {},
    }),
  );
  assert.equal(attempt.code, 'name_taken');
  assert.equal(all('SELECT id FROM characters WHERE name_lower = ?', owner.name.toLowerCase()).length, 0);
  assert.equal(
    all('SELECT name_lower FROM character_name_history WHERE char_id = ? AND name_lower = ?', owner.id, owner.name.toLowerCase()).length,
    1,
    'the history row keeps the old name reserved to its owner',
  );
});

test('a typed recipient name resolves to one character and the reply names them', () => {
  const sender = seedCharacter({ gold: 1000 });
  const target = seedCharacter({ gold: 100 });
  const bystander = seedCharacter({ gold: 100 });

  const mail = sendMail(loadCharacterOrThrow(sender.id), {
    toName: `  ${target.name.toUpperCase()}  `,
    subject: 'Hello',
    body: 'Only one mailbox.',
    gold: 10,
  });
  assert.equal(mail.message, `Letter sent to ${target.name}. It waits for them.`, 'the reply names the resolved character');
  const row = one<{ recipient_char_id: string }>('SELECT recipient_char_id FROM mail WHERE id = ?', mail.mailId)!;
  assert.equal(row.recipient_char_id, target.id);
  assert.equal(one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', sender.id)!.gold, 990);
  assert.equal(one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', bystander.id)!.gold, 100);
  assert.equal(one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', target.id)!.gold, 100, 'gold waits in the letter until it is claimed');
  claimMail(loadCharacterOrThrow(target.id), mail.mailId);
  assert.equal(one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', target.id)!.gold, 110, 'only the resolved recipient can claim the gold');

  const beforeMail = all('SELECT id FROM mail').length;
  const wrong = refusal(() =>
    sendMail(loadCharacterOrThrow(sender.id), {
      toName: `${target.name} two`,
      subject: 'Hello',
      body: 'No such mailbox.',
      gold: 5,
    }),
  );
  assert.equal(wrong.code, 'mail_refused', 'a near-spaced name resolves to nobody and sends nothing');
  assert.equal(all('SELECT id FROM mail').length, beforeMail);
  assert.equal(one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', sender.id)!.gold, 990);

  applyPresenceUpdate({
    charId: target.id,
    online: true,
    name: target.name,
    level: 1,
    power: 10,
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
  });
  const trade = inviteTrade(loadCharacterOrThrow(sender.id), ` ${target.name.toLowerCase()} `);
  assert.equal(trade.counterparty.name, target.name, 'the trade confirmation names the resolved character');
});
