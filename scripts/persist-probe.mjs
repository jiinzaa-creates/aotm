/**
 * Prints a stable fingerprint of persisted character state.
 * Used by the restart test: run before and after a server restart, then compare.
 */
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(new URL('../data/multiverse.db', import.meta.url).pathname);
db.exec('PRAGMA journal_mode = WAL');

const rows = db
  .prepare(
    `SELECT name, level, xp, gold, hp, location_id, world_id, attribute_points
       FROM characters ORDER BY created_at DESC LIMIT 5`,
  )
  .all();

const counts = {};
for (const table of ['users', 'characters', 'inventory', 'abilities', 'quests', 'chat', 'market']) {
  counts[table] = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
}

console.log(JSON.stringify({ rows, counts }, null, 2));
db.close();
