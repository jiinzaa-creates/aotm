import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionErrorCopy, readErrorCopy } from '../web/src/errors.ts';

const apiError = (message: string, status: number, code: string) =>
  Object.assign(new Error(message), { status, code });
const connectionError = (kind: 'timeout' | 'unreachable') =>
  Object.assign(new Error(kind === 'timeout' ? 'The server took too long to answer.' : 'Could not reach the server.'), {
    name: 'ConnectionError',
    kind,
  });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

test('a failed change that timed out says it may have happened and to check first', () => {
  const copy = actionErrorCopy(connectionError('timeout'), 'Failed.');
  assert.match(copy, /may already have happened/);
  assert.match(copy, /Check before trying again/);
});

test('an unreachable server names the connection as the next step', () => {
  const copy = actionErrorCopy(connectionError('unreachable'), 'Failed.');
  assert.match(copy, /Check your connection and try again/);
});

test('an unreachable read does not claim the read may have happened', () => {
  const copy = readErrorCopy(connectionError('timeout'), 'Failed.');
  assert.match(copy, /Try again/);
  assert.doesNotMatch(copy, /may already have happened/);
});

test('a server refusal keeps its exact server message', () => {
  assert.equal(actionErrorCopy(apiError('Not enough gold.', 400, 'insufficient_gold'), 'Failed.'), 'Not enough gold.');
  assert.equal(readErrorCopy(apiError('No such character.', 404, 'no_character'), 'Failed.'), 'No such character.');
});

test('an unknown fault never leaks its internal message or stack', () => {
  const internal = new TypeError('SQLITE_CONSTRAINT at /srv/app/db.ts:42');
  assert.equal(actionErrorCopy(internal, 'Could not save that change.'), 'Could not save that change.');
  assert.equal(readErrorCopy(internal, 'Could not load that view.'), 'Could not load that view.');
  assert.doesNotMatch(actionErrorCopy(internal, 'Could not save that change.'), /SQLITE|db\.ts/);
});

test('character creation, auth, character gate and settings use the shared action copy', () => {
  for (const path of [
    'web/src/screens/CreationScreen.tsx',
    'web/src/screens/AuthScreen.tsx',
    'web/src/screens/CharacterGate.tsx',
    'web/src/panels/Character.tsx',
    'web/src/panels/Settings.tsx',
    'web/src/App.tsx',
  ]) {
    assert.match(source(path), /actionErrorCopy\(/, `${path} must use actionErrorCopy for failed changes`);
  }
});

test('a failed character deletion keeps the typed confirmation', () => {
  const gate = source('web/src/screens/CharacterGate.tsx');
  const remove = gate.slice(gate.indexOf('async function remove('), gate.indexOf('if (creating)'));
  const failure = remove.slice(remove.indexOf('} catch (err) {'));
  assert.match(failure, /actionErrorCopy/);
  assert.doesNotMatch(failure, /setConfirmName\(''\)/);
});

test('a failed mentorship request keeps the typed mentor name', () => {
  const social = source('web/src/panels/Social.tsx');
  assert.match(social, /if \(result\) setMentorName\(''\)/);
});

test('a failed history read does not claim the list has ended', () => {
  const factions = source('web/src/panels/Factions.tsx');
  assert.match(factions, /setHistoryError\(readErrorCopy\(err, 'Could not read older settlements\. Try again\.'\)\)/);
  assert.match(factions, /\{historyError && <p className="fineprint ladder-note">\{historyError\}<\/p>\}/);
});

test('a failed session read does not send the player to sign-in', () => {
  const app = source('web/src/App.tsx');
  assert.match(app, /err instanceof ApiError && err\.status === 401/);
});
