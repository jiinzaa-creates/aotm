/**
 * Batch 45: one drawn file, every body.
 *
 * Equipment and hair are drawn once, on the athletic masculine base. A broad
 * chest or a feminine waist needs the same drawing in a different place, so the
 * card warps the file from the body it was drawn on to the body wearing it.
 *
 * The tests here hold the promises that make that safe:
 *
 *   * the anchor table covers all twelve bodies and passes the boot check;
 *   * the same body on both sides is an exact identity, so nothing moves by
 *     accident on the body the art was drawn for;
 *   * a broad build widens at the shoulders, a stocky one at the waist, and a
 *     feminine presentation narrows the waist against the same build;
 *   * a weapon is only scaled, never stretched point by point;
 *   * the body a file was drawn on is read from its name, and a name nobody
 *     recognises is treated as the plain file rather than guessed at;
 *   * the payload carries the anchors and the layer list, and changes no stat.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { one, run } from '../server/db.ts';
import { ITEM_BY_ID } from '../server/content/items.ts';
import { avatarFor } from '../server/game/avatar.ts';
import { setCustomization } from '../server/game/appearance.ts';
import { customizationCatalog } from '../server/content/customization.ts';
import {
  ANCHOR_IDS,
  BODY_ANCHORS,
  SLOT_ANCHORS,
  SOURCE_ANCHORS,
  anchorBody,
  anchorCatalog,
  bodyAnchorErrors,
  warpBodiesFor,
} from '../server/content/bodyanchors.ts';
import { validateContent } from '../server/content/index.ts';
import {
  GRID_COLS,
  GRID_ROWS,
  meshTriangles,
  needsWarp,
  shoulderWidth,
  sourceBodyFor,
  waistWidth,
  warpMesh,
} from '../web/src/components/avatarwarp.ts';

const NOW = Date.now();
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(species = 'human'): string {
  seq += 1;
  const user = `u-warp-${RUN}-${seq}`;
  const charId = `c-warp-${RUN}-${seq}`;
  const name = `Warp ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, ?, 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    species,
    NOW,
    NOW,
  );
  return charId;
}

function equipItem(charId: string, templateId: string): void {
  const template = ITEM_BY_ID.get(templateId)!;
  const id = randomUUID();
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
    id,
    charId,
    JSON.stringify({
      id,
      templateId,
      name: template.name,
      slot: template.slot,
      kind: template.kind,
      rarity: 'common',
      tier: template.tier,
      power: template.power,
      defense: template.defense,
      upgrade: 0,
      affixes: [],
      minLevel: template.minLevel,
      icon: template.icon,
      desc: template.desc,
    }),
    templateId,
    template.slot,
    NOW,
  );
}

/** The vertex at a corner of the source grid, so two meshes can be compared. */
function vertex(mesh: { cols: number; points: { x: number; y: number }[] }, col: number, row: number) {
  return mesh.points[row * (mesh.cols + 1) + col]!;
}

test('the anchor table covers all twelve bodies and passes the boot check', () => {
  assert.equal(BODY_ANCHORS.length, 12);
  const ids = BODY_ANCHORS.map((body) => body.id).sort();
  assert.deepEqual(ids, [
    'athletic-androgynous',
    'athletic-feminine',
    'athletic-masculine',
    'broad-androgynous',
    'broad-feminine',
    'broad-masculine',
    'slim-androgynous',
    'slim-feminine',
    'slim-masculine',
    'stocky-androgynous',
    'stocky-feminine',
    'stocky-masculine',
  ]);
  for (const body of BODY_ANCHORS) {
    assert.deepEqual(Object.keys(body.points).sort(), [...ANCHOR_IDS].sort(), `${body.id} has every anchor`);
    for (const [anchor, point] of Object.entries(body.points)) {
      assert.ok(point[0] >= 0 && point[0] <= 1, `${body.id} ${anchor} x is on the square`);
      assert.ok(point[1] >= 0 && point[1] <= 1, `${body.id} ${anchor} y is on the square`);
    }
  }
  assert.equal(SOURCE_ANCHORS.id, 'athletic-masculine');
  assert.deepEqual(bodyAnchorErrors(), []);
  assert.deepEqual(validateContent(), [], 'the boot check accepts the table');
  // The slot groups are the contract the client warps with.
  assert.deepEqual(SLOT_ANCHORS.weapon, [], 'a weapon is scaled, never stretched');
  assert.deepEqual(SLOT_ANCHORS.chest, ['shoulderL', 'shoulderR', 'waistL', 'waistR', 'hipL', 'hipR']);
  assert.deepEqual(SLOT_ANCHORS.head, ['crown', 'earL', 'earR', 'chin']);
});

test('the mesh is at least 4 by 6 and covers the square with triangles', () => {
  assert.ok(GRID_COLS >= 4 && GRID_ROWS >= 6, 'the grid is fine enough to bend a shoulder seam');
  const mesh = warpMesh(SOURCE_ANCHORS, SOURCE_ANCHORS, 'chest', SLOT_ANCHORS);
  assert.equal(mesh.cols, GRID_COLS);
  assert.equal(mesh.rows, GRID_ROWS);
  assert.equal(mesh.points.length, (GRID_COLS + 1) * (GRID_ROWS + 1));
  const triangles = meshTriangles(mesh);
  assert.equal(triangles.length, GRID_COLS * GRID_ROWS * 2, 'two triangles per cell');
  const highest = Math.max(...triangles.flat());
  assert.equal(highest, mesh.points.length - 1, 'every corner is used');
});

test('the body the file was drawn on warps to itself exactly', () => {
  const body = anchorBody(null, 'athletic', 'masculine');
  assert.equal(body.id, SOURCE_ANCHORS.id);
  for (const slot of Object.keys(SLOT_ANCHORS)) {
    const mesh = warpMesh(body, body, slot, SLOT_ANCHORS);
    for (let row = 0; row <= mesh.rows; row += 1) {
      for (let col = 0; col <= mesh.cols; col += 1) {
        const point = vertex(mesh, col, row);
        assert.equal(point.x, col / mesh.cols, `${slot} vertex ${col},${row} x is untouched`);
        assert.equal(point.y, row / mesh.rows, `${slot} vertex ${col},${row} y is untouched`);
      }
    }
  }
  assert.equal(needsWarp(SOURCE_ANCHORS.id, SOURCE_ANCHORS.id), false);
  assert.equal(needsWarp(SOURCE_ANCHORS.id, 'broad-feminine'), true);
});

test('a broad build widens at the shoulders and a slim one narrows', () => {
  const slim = anchorBody(null, 'slim', 'masculine');
  const athletic = anchorBody(null, 'athletic', 'masculine');
  const broad = anchorBody(null, 'broad', 'masculine');
  assert.ok(shoulderWidth(broad) > shoulderWidth(athletic));
  assert.ok(shoulderWidth(athletic) > shoulderWidth(slim));

  // A point near the left shoulder moves outward for broad and inward for slim.
  const athleticMesh = warpMesh(SOURCE_ANCHORS, athletic, 'chest', SLOT_ANCHORS);
  const broadMesh = warpMesh(SOURCE_ANCHORS, broad, 'chest', SLOT_ANCHORS);
  const slimMesh = warpMesh(SOURCE_ANCHORS, slim, 'chest', SLOT_ANCHORS);
  const start = vertex(athleticMesh, 1, 2);
  assert.ok(vertex(broadMesh, 1, 2).x < start.x, 'the broad shoulder pulls the chest art outward');
  assert.ok(vertex(slimMesh, 1, 2).x > start.x, 'the slim shoulder lets it fall inward');

  // The same build in a feminine presentation is still narrower at the shoulder.
  const broadFeminine = anchorBody(null, 'broad', 'feminine');
  assert.ok(shoulderWidth(broadFeminine) < shoulderWidth(broad));
  assert.ok(shoulderWidth(broadFeminine) > shoulderWidth(athletic), 'a broad feminine shoulder still beats an athletic one');
});

test('a stocky build widens at the waist and a feminine one narrows it', () => {
  const athletic = anchorBody(null, 'athletic', 'masculine');
  const stocky = anchorBody(null, 'stocky', 'masculine');
  const feminine = anchorBody(null, 'athletic', 'feminine');
  const androgynous = anchorBody(null, 'athletic', 'androgynous');

  assert.ok(waistWidth(stocky) > waistWidth(athletic), 'stocky is the widest waist');
  assert.ok(waistWidth(feminine) < waistWidth(athletic), 'feminine narrows the waist on the same build');
  assert.ok(
    waistWidth(feminine) < waistWidth(androgynous) && waistWidth(androgynous) < waistWidth(athletic),
    'androgynous sits between the two',
  );
  assert.ok(waistWidth(anchorBody(null, 'stocky', 'feminine')) > waistWidth(athletic), 'a stocky feminine waist is still wide');

  // The chest art near the waist moves outward on stocky, inward on feminine.
  const base = warpMesh(SOURCE_ANCHORS, athletic, 'chest', SLOT_ANCHORS);
  const wide = warpMesh(SOURCE_ANCHORS, stocky, 'chest', SLOT_ANCHORS);
  const narrow = warpMesh(SOURCE_ANCHORS, feminine, 'chest', SLOT_ANCHORS);
  const left = vertex(base, 2, 3);
  assert.ok(vertex(wide, 2, 3).x < left.x, 'the stocky waist pulls the art outward');
  assert.ok(vertex(narrow, 2, 3).x > left.x, 'the feminine waist pulls the art inward');

  // The shoulder seam is not the waist: a waist-only change leaves the hem near
  // the feet closer to where it was than the waist did.
  const kneeBase = vertex(base, 2, 6);
  const kneeFeminine = vertex(narrow, 2, 6);
  const waistShift = Math.abs(vertex(narrow, 2, 3).x - left.x);
  const kneeShift = Math.abs(kneeFeminine.x - kneeBase.x);
  assert.ok(kneeShift < waistShift, 'the influence fades away from the anchors it belongs to');
});

test('a weapon is scaled about the centre and never stretched', () => {
  const athletic = anchorBody(null, 'athletic', 'masculine');
  const broad = anchorBody(null, 'broad', 'feminine');
  const slim = anchorBody(null, 'slim', 'masculine');
  assert.ok(broad.scale > athletic.scale && athletic.scale > slim.scale);

  const mesh = warpMesh(athletic, broad, 'weapon', SLOT_ANCHORS);
  const ratio = broad.scale / athletic.scale;
  for (let row = 0; row <= mesh.rows; row += 1) {
    for (let col = 0; col <= mesh.cols; col += 1) {
      const point = vertex(mesh, col, row);
      assert.ok(Math.abs(point.x - (0.5 + (col / mesh.cols - 0.5) * ratio)) < 1e-12);
      assert.ok(Math.abs(point.y - (0.5 + (row / mesh.rows - 0.5) * ratio)) < 1e-12);
    }
  }
  // The chest mesh for the same pair does move: the weapon's stillness is the
  // slot's rule, not a table that never changes.
  const broadBody = anchorBody(null, 'broad', 'masculine');
  const weaponMesh = warpMesh(SOURCE_ANCHORS, broadBody, 'weapon', SLOT_ANCHORS);
  const chestMesh = warpMesh(SOURCE_ANCHORS, broadBody, 'chest', SLOT_ANCHORS);
  assert.notDeepEqual(weaponMesh.points, chestMesh.points);
});

test('the body a file was drawn on is read from its name', () => {
  const bodies = warpBodiesFor(null, 'broad', 'feminine');
  assert.deepEqual(Object.keys(bodies).sort(), [
    'athletic-feminine',
    'athletic-masculine',
    'broad-feminine',
    'broad-masculine',
  ]);
  assert.equal(sourceBodyFor('equipment/chest-frontier-vest-broad-feminine.png', bodies), 'broad-feminine');
  assert.equal(sourceBodyFor('equipment/chest-frontier-vest-feminine.png', bodies), 'athletic-feminine');
  assert.equal(sourceBodyFor('equipment/chest-frontier-vest-broad.png', bodies), 'broad-masculine');
  assert.equal(sourceBodyFor('custom/hair-long-feminine.png', bodies), 'athletic-feminine');
  assert.equal(sourceBodyFor('custom/hair-long.png', bodies), 'athletic-masculine');
  // A name nobody recognises is the plain file, never a guess.
  assert.equal(sourceBodyFor('equipment/chest-something-else.png', bodies), 'athletic-masculine');
});

test('an unknown body falls back to the source body, and a species may override a point', () => {
  const fallback = anchorBody(null, 'gigantic', 'sideways');
  assert.equal(fallback.id, SOURCE_ANCHORS.id, 'an unknown build or presentation draws as the source');
  const creature = anchorBody('demonborn', 'broad', 'feminine');
  assert.equal(creature.id, 'broad-feminine', 'a species with no override uses the shared table');
  assert.deepEqual(creature.points, anchorBody(null, 'broad', 'feminine').points);

  const catalog = customizationCatalog();
  assert.ok(catalog.bodyAnchors, 'the bootstrap carries the table for the Mirror preview');
  assert.equal(Object.keys(catalog.bodyAnchors.bodies).length, 12);
  assert.deepEqual(catalog.bodyAnchors.slots.weapon, []);
  assert.deepEqual(anchorCatalog()['athletic-masculine']!.points, SOURCE_ANCHORS.points);
});

test('the avatar payload carries the warp and leaves every layer as it was', () => {
  const charId = seedCharacter();
  equipItem(charId, 'frontier-vest');
  equipItem(charId, 'scrap-sword');
  equipItem(charId, 'frontier-boots');
  const before = avatarFor(charId)!;
  assert.equal(before.warp.target, 'athletic-masculine', 'a fresh character is athletic and masculine');
  assert.deepEqual(Object.keys(before.warp.bodies).sort(), ['athletic-masculine']);
  assert.deepEqual(before.warp.slots.chest, SLOT_ANCHORS.chest);

  setCustomization(charId, { bodyShape: 'broad', presentation: 'feminine' });
  const after = avatarFor(charId)!;
  assert.equal(after.warp.target, 'broad-feminine');
  assert.deepEqual(Object.keys(after.warp.bodies).sort(), [
    'athletic-feminine',
    'athletic-masculine',
    'broad-feminine',
    'broad-masculine',
  ]);
  // The anchor arrays survive the payload exactly as the table holds them.
  assert.deepEqual(after.warp.bodies['broad-feminine']!.points, anchorBody(null, 'broad', 'feminine').points);
  // The fitted candidate list and every layer field are unchanged by Batch 45.
  assert.equal(after.layers[0]!.slot, 'feet');
  assert.deepEqual(after.layers[0]!.candidates, [
    'equipment/feet-frontier-boots-broad-feminine.png',
    'equipment/feet-frontier-boots-feminine.png',
    'equipment/feet-frontier-boots-broad.png',
    'equipment/feet-frontier-boots.png',
  ]);
  for (const layer of after.layers) {
    // Batch 47 added the paperdoll station. No other field moved, and a false
    // occlusion flag is not sent, so a list payload stays small.
    assert.deepEqual(Object.keys(layer).sort(), ['art', 'candidates', 'itemId', 'itemName', 'layer', 'slot']);
  }
});

test('the warp is a look, not a stat', () => {
  const charId = seedCharacter();
  equipItem(charId, 'frontier-vest');
  const sql = 'SELECT power, gold, xp, level, hp FROM characters WHERE id = ?';
  const before = one<Record<string, number>>(sql, charId);
  setCustomization(charId, { bodyShape: 'stocky', presentation: 'feminine' });
  const avatar = avatarFor(charId)!;
  assert.equal(avatar.warp.target, 'stocky-feminine');
  assert.deepEqual(one<Record<string, number>>(sql, charId), before, 'a body is a look, not a bonus');
});
