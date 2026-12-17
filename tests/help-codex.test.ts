import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTES, noteContentErrors } from '../server/content/notes.ts';

test('What\'s New entries validate', () => {
  assert.deepEqual(noteContentErrors(NOTES), []);
});