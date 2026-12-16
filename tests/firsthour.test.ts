/**
 * The first hour tells the truth: creation, First Steps, starting grants,
 * reward announcements, chat safety and the power explanation.
 *
 * Each test covers one gap fixed in this pass, against the real server rows
 * where a row exists. Copy-only fixes are checked at the source line that
 * prints them, because the client has no DOM test runner.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import { createCharacter } from '../server/game/creation.ts';
import { BACKGROUNDS, ORIGINS_BY_ID } from '../server/content/species.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  acceptQuest,
  claimMessage,
  claimQuest,
  progressQuestObjectives,
} from '../server/game/quests.ts';
import { claimDaily } from '../server/game/daily.ts';
import { firstStepsFor } from '../server/game/firstSteps.ts';
import { chatEvidenceFor, sendChatLine } from '../server/game/chat.ts';
import { assertWorldOpen, worldIsOpen } from '../server/game/cadence.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.UTC(2026, 11, 16, 12);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function letterTag(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(97 + Math.floor(Math.random() * 26));
  return out;
}

function freshName(prefix = 'Hour'): string {
  return `${prefix}${letterTag()}`;
}

function seedUser(): string {
  seq += 1;
  const userId = `u-hour-${RUN}-${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    userId,
    userId.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  return userId;
}

function newCharacter(origin = 'crossroads', background = 'street-orphan') {
  return createCharacter(seedUser(), {
    name: freshName('Hr'),
    species: 'human',
    origin,
    background,
    alignment: 'balance',
    attributes: {},
  });
}

test('closed origin worlds are refused and creation shows why before submit', () => {
  assert.equal(worldIsOpen('glass-coast', NOW), false, 'The Glass Coast is closed on 16 Dec 2026');
  assert.equal(worldIsOpen('bell-orchard', NOW), false, 'The Bell Orchard is closed on 16 Dec 2026');
  assert.equal(worldIsOpen('verdant-frontier', NOW), true, 'Verdant Frontier is open');
  assert.throws(
    () => assertWorldOpen('glass-coast', NOW),
    (err: unknown) =>
      err instanceof HttpError && err.code === 'world_closed' && /23 Dec 2026/.test(err.message),
    'the server names the opening day',
  );

  const creation = readFileSync('web/src/screens/CreationScreen.tsx', 'utf8');
  assert.match(creation, /option\.open === false/, 'the creation screen marks a closed origin');
  assert.match(creation, /disabled=\{closed\}/, 'a closed origin cannot be chosen');
  assert.match(creation, /Closed until \{option\.opensOn\}/, 'the card names the opening day');
  assert.match(creation, /find\(\(option\) => option\.open !== false\)/, 'the default origin is open');

  const routes = readFileSync('server/routes.ts', 'utf8');
  assert.match(routes, /open: windows\.get\(origin\.id\)\?\.open \?\? true/, 'bootstrap carries the open flag');
  assert.match(routes, /opensOn: windows\.get\(origin\.id\)\?\.opensOn/, 'bootstrap carries the opening day');
});

test('starting kit matches the creation cards: gold, art, item and draughts', () => {
  const crossroads = ORIGINS_BY_ID.get('crossroads')!;
  for (const background of BACKGROUNDS) {
    const created = newCharacter('crossroads', background.id);
    assert.equal(created.gold, background.gold + crossroads.gold, `${background.id} gold is exact`);
    const art = one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM abilities WHERE char_id = ? AND ability_id = ?',
      created.id,
      background.ability,
    );
    assert.equal(art?.n, 1, `${background.id} starts with ${background.ability}`);
    const rows = all<{ template_id: string; qty: number; item_json: string }>(
      'SELECT template_id, qty, item_json FROM inventory WHERE char_id = ?',
      created.id,
    );
    assert.equal(
      rows.find((row) => row.template_id === 'minor-potion')?.qty,
      3,
      'every new character starts with 3 Minor Healing Draughts',
    );
    const item = rows.find((row) => row.template_id === background.itemTemplate);
    assert.ok(item, `${background.id} starts with ${background.itemTemplate}`);
    assert.equal(JSON.parse(item!.item_json).rarity, 'uncommon', 'the background item is uncommon');
  }

  const verdant = newCharacter('verdant-frontier', 'street-orphan');
  const verdantPotion = one<{ qty: number }>(
    "SELECT qty FROM inventory WHERE char_id = ? AND template_id = 'minor-potion'",
    verdant.id,
  );
  assert.equal(ORIGINS_BY_ID.get('verdant-frontier')!.perk, 'Start with 2 extra Minor Healing Draughts');
  assert.equal(verdantPotion?.qty, 5, 'Verdant adds exactly two extra draughts to the base three');

  const ironhold = newCharacter('ironhold-reach', 'street-orphan');
  const ore = one<{ qty: number }>(
    "SELECT qty FROM inventory WHERE char_id = ? AND template_id = 'iron-ore'",
    ironhold.id,
  );
  assert.equal(ore?.qty, 2, 'Ironhold starts with Iron Ore x2');

  const creation = readFileSync('web/src/screens/CreationScreen.tsx', 'utf8');
  assert.match(creation, /option\.perk\} · \{option\.gold\} gold/, 'the origin card prints its gold');
  assert.match(creation, /Starts with \{option\.abilityName/, 'the background card prints its art');
  assert.match(creation, /3 Minor Healing Draughts/, 'the screen says every legend gets the base draughts');
  const routes = readFileSync('server/routes.ts', 'utf8');
  assert.match(routes, /abilityName: ABILITY_BY_ID\.get\(background\.ability\)/, 'bootstrap names the art');
  assert.match(routes, /itemName: ITEM_BY_ID\.get\(background\.itemTemplate\)/, 'bootstrap names the item');
});

test('First Steps names where to go and carries the title the finish grants', () => {
  const created = newCharacter('verdant-frontier');
  const view = firstStepsFor(loadCharacterOrThrow(created.id));
  assert.equal(view.title, 'First Door');
  const hints = Object.fromEntries(view.steps.map((step) => [step.id, step.hint]));
  assert.match(hints['meet-oracle'], /Return Door/, 'the Oracle hint says how to leave the origin hub');
  assert.match(hints['first-fight'], /Crossroads/, 'the fight hint names the world');
  assert.match(hints['first-skill'], /Hall of Instructors/, 'the skill hint names the trainer');

  const card = readFileSync('web/src/components/FirstStepsCard.tsx', 'utf8');
  assert.doesNotMatch(card, /card\.complete \|\| card\.dismissed/, 'a finished card is not silently dropped');
  assert.match(card, /First Steps complete/, 'the finished card acknowledges completion');
  assert.match(card, /card\.title/, 'the finished card names the granted title');

  const abilities = readFileSync('web/src/panels/Abilities.tsx', 'utf8');
  assert.match(abilities, /Open World Map/, 'the no-trainer empty state offers a way to the map');
});

test('a quest turn-in names every reward paid, including items, titles and a level', () => {
  const summary = claimMessage({
    xp: 140,
    gold: 50,
    items: ['Minor Healing Draught'],
    ability: 'Smite',
    title: 'Doorwalker',
    reputation: 20,
    levelUps: 1,
    level: 2,
  });
  assert.match(summary, /\+140 XP/);
  assert.match(summary, /\+50 gold/);
  assert.match(summary, /item: Minor Healing Draught/);
  assert.match(summary, /learned Smite/);
  assert.match(summary, /title: Doorwalker/);
  assert.match(summary, /\+20 reputation/);
  assert.match(summary, /reached level 2/);

  const created = newCharacter('crossroads');
  run("UPDATE characters SET talent = 'anomaly', potential = 1.6 WHERE id = ?", created.id);
  acceptQuest(loadCharacterOrThrow(created.id), 'first-door-number');
  progressQuestObjectives(created.id, 'visit', 'hall-of-instructors', 1);
  const claimed = claimQuest(loadCharacterOrThrow(created.id), 'first-door-number');
  assert.ok((claimed.levelUps ?? 0) >= 1, 'the turn-in records the level gained');
  assert.equal(claimed.level, 2);
  assert.match(claimMessage(claimed), /reached level 2/, 'the turn-in line announces the level');

  const routes = readFileSync('server/routes.ts', 'utf8');
  assert.match(routes, /message: claimMessage\(result\)/, 'the claim route uses the complete summary');
});

test('a daily claim announces a level gained', () => {
  const created = newCharacter('crossroads');
  run('UPDATE characters SET xp = 50 WHERE id = ?', created.id);
  const result = claimDaily(created.id, NOW);
  assert.match(result.message, /Level 2 reached/, 'a level from the daily reward is named');
  assert.match(result.message, /3 attribute points and 1 skill point/, 'the level rewards are named');
});

test('global and local chat lines can be reported directly from the chat room', () => {
  const speaker = newCharacter('crossroads');
  const quiet = { online: () => [], inWorld: () => [], send: () => false };
  sendChatLine(
    { charId: speaker.id, name: speaker.name, worldId: speaker.worldId },
    'global',
    'Global line for a report',
    quiet,
  );
  const globalId = one<{ id: number }>(
    "SELECT id FROM chat WHERE text = 'Global line for a report' ORDER BY id DESC LIMIT 1",
  )!.id;
  assert.equal(chatEvidenceFor(speaker.id, speaker.worldId, globalId)?.channel, 'global');

  sendChatLine(
    { charId: speaker.id, name: speaker.name, worldId: speaker.worldId },
    'local',
    'Local line for a report',
    quiet,
  );
  const localId = one<{ id: number }>(
    "SELECT id FROM chat WHERE text = 'Local line for a report' ORDER BY id DESC LIMIT 1",
  )!.id;
  assert.equal(chatEvidenceFor(speaker.id, speaker.worldId, localId)?.channel, 'local');

  const chatRoom = readFileSync('web/src/components/ChatRoom.tsx', 'utf8');
  assert.doesNotMatch(
    chatRoom,
    /\(line\.channel === 'guild' \|\| line\.channel === 'party'\) && Number\.isInteger/,
    'the report control is no longer limited to group channels',
  );
  assert.match(chatRoom, /line\.channel !== 'system' && line\.channel !== 'pm'/, 'every real chat line can be reported');
});

test('power rating explains what it counts where it is shown', () => {
  const phrase = /Power counts your level, attributes, gear and mastery/;
  assert.match(readFileSync('web/src/panels/Explore.tsx', 'utf8'), phrase);
  assert.match(readFileSync('web/src/panels/WorldMap.tsx', 'utf8'), phrase);
  assert.match(readFileSync('web/src/panels/Character.tsx', 'utf8'), phrase);
});
