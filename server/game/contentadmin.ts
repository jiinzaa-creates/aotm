/**
 * Content management for balance tuning.
 *
 * Structural content remains authored TypeScript, reviewed with the code. M24
 * adds a narrow, server-authoritative overlay for the numeric fields operators
 * actually tune during a beta: enemy and boss stats, item budgets, ability
 * numbers and raid mechanic thresholds. Overrides are stored one field per row,
 * validated against the same ranges the editor advertises, applied to the live
 * content objects before boot validation, and audited with before/after values.
 */
import { all, audit, metaGet, metaSet, one, run, tx } from '../db.ts';
import { HttpError } from '../errors.ts';
import { logger } from '../logger.ts';
import { ABILITIES, ABILITY_BY_ID } from '../content/abilities.ts';
import { ENEMIES, BOSSES } from '../content/enemies.ts';
import { ITEM_BY_ID, ITEM_TEMPLATES, type ItemTemplate } from '../content/items.ts';
import { RAIDS, RAID_BY_ID, type RaidDef } from '../content/raids.ts';
import type { AbilityDef, BossDef, EnemyDef } from '../core.ts';

export type ContentKind = 'enemy' | 'item' | 'ability' | 'raid';
export type ContentFieldType = 'int' | 'number';

export interface ContentKindInfo {
  kind: ContentKind;
  label: string;
}

export const CONTENT_KINDS: ContentKindInfo[] = [
  { kind: 'enemy', label: 'Enemies & bosses' },
  { kind: 'item', label: 'Item templates' },
  { kind: 'ability', label: 'Abilities' },
  { kind: 'raid', label: 'Raid tuning' },
];

const REVISION_KEY = 'content_tuning_revision';

type Tunable = EnemyDef | BossDef | ItemTemplate | AbilityDef | RaidDef;

interface FieldSpec {
  key: string;
  label: string;
  type: ContentFieldType;
  min: number;
  max: number;
  step: number;
  read: () => number;
  write: (value: number) => void;
}

export interface ContentFieldView extends Omit<FieldSpec, 'read' | 'write'> {
  base: number;
  value: number;
  overridden: boolean;
}

export interface ContentEntryView {
  kind: ContentKind;
  id: string;
  name: string;
  subtitle: string;
  fields: ContentFieldView[];
}

export interface ContentAuditView {
  id: number;
  at: number;
  actor: string | null;
  event: string;
  detail: unknown;
}

interface TuningRow {
  kind: ContentKind;
  content_id: string;
  field: string;
  value_json: string;
}

const baseValues = new Map<string, number>();

function baseKey(kind: ContentKind, id: string, field: string): string {
  return `${kind}:${id}:${field}`;
}

function numberField(
  key: string,
  label: string,
  type: ContentFieldType,
  min: number,
  max: number,
  step: number,
  read: () => number,
  write: (value: number) => void,
): FieldSpec {
  return { key, label, type, min, max, step, read, write };
}

function fieldsFor(kind: ContentKind, entry: Tunable): FieldSpec[] {
  if (kind === 'enemy') {
    const enemy = entry as EnemyDef;
    return [
      numberField(
        'level',
        'Level',
        'int',
        1,
        100,
        1,
        () => enemy.level,
        (v) => (enemy.level = v),
      ),
      numberField(
        'hp',
        'Health',
        'int',
        1,
        5_000_000,
        1,
        () => enemy.hp,
        (v) => (enemy.hp = v),
      ),
      numberField(
        'attack',
        'Attack',
        'int',
        0,
        1_000_000,
        1,
        () => enemy.attack,
        (v) => (enemy.attack = v),
      ),
      numberField(
        'defense',
        'Defense',
        'int',
        0,
        1_000_000,
        1,
        () => enemy.defense,
        (v) => (enemy.defense = v),
      ),
      numberField(
        'agility',
        'Agility',
        'int',
        0,
        100_000,
        1,
        () => enemy.agility,
        (v) => (enemy.agility = v),
      ),
      numberField(
        'xp',
        'XP reward',
        'int',
        0,
        10_000_000,
        1,
        () => enemy.xp,
        (v) => (enemy.xp = v),
      ),
      numberField(
        'gold',
        'Gold reward',
        'int',
        0,
        10_000_000,
        1,
        () => enemy.gold,
        (v) => (enemy.gold = v),
      ),
    ];
  }
  if (kind === 'item') {
    const item = entry as ItemTemplate;
    return [
      numberField(
        'tier',
        'Tier',
        'int',
        1,
        20,
        1,
        () => item.tier,
        (v) => (item.tier = v),
      ),
      numberField(
        'power',
        'Power',
        'int',
        0,
        1_000_000,
        1,
        () => item.power,
        (v) => (item.power = v),
      ),
      numberField(
        'defense',
        'Defense',
        'int',
        0,
        1_000_000,
        1,
        () => item.defense,
        (v) => (item.defense = v),
      ),
      numberField(
        'minLevel',
        'Minimum level',
        'int',
        1,
        100,
        1,
        () => item.minLevel,
        (v) => (item.minLevel = v),
      ),
    ];
  }
  if (kind === 'ability') {
    const ability = entry as AbilityDef;
    return [
      numberField(
        'power',
        'Power',
        'number',
        0,
        1_000_000,
        1,
        () => ability.power,
        (v) => (ability.power = v),
      ),
      numberField(
        'coeff',
        'Coefficient',
        'number',
        0,
        100,
        0.05,
        () => ability.coeff,
        (v) => (ability.coeff = v),
      ),
      numberField(
        'cooldown',
        'Cooldown (rounds)',
        'int',
        0,
        100,
        1,
        () => ability.cooldown,
        (v) => (ability.cooldown = v),
      ),
      numberField(
        'cost.energy',
        'Energy cost',
        'int',
        0,
        10_000,
        1,
        () => ability.cost.energy ?? 0,
        (v) => {
          ability.cost = { ...ability.cost, energy: v };
        },
      ),
      numberField(
        'cost.stamina',
        'Stamina cost',
        'int',
        0,
        10_000,
        1,
        () => ability.cost.stamina ?? 0,
        (v) => {
          ability.cost = { ...ability.cost, stamina: v };
        },
      ),
    ];
  }
  const raid = entry as RaidDef;
  const fields = [
    numberField(
      'minLevel',
      'Minimum level',
      'int',
      1,
      100,
      1,
      () => raid.minLevel,
      (v) => (raid.minLevel = v),
    ),
    numberField(
      'minPower',
      'Minimum power',
      'int',
      0,
      1_000_000,
      1,
      () => raid.minPower,
      (v) => (raid.minPower = v),
    ),
  ];
  for (const mechanic of raid.mechanics) {
    fields.push(
      numberField(
        `mechanics.${mechanic.id}.atHp`,
        `${mechanic.name} — trigger HP`,
        'number',
        0.01,
        1,
        0.01,
        () => mechanic.atHp,
        (v) => (mechanic.atHp = v),
      ),
      numberField(
        `mechanics.${mechanic.id}.value`,
        `${mechanic.name} — effect value`,
        'number',
        0.001,
        10,
        0.01,
        () => mechanic.value,
        (v) => (mechanic.value = v),
      ),
    );
  }
  return fields;
}

export function isContentKind(value: string): value is ContentKind {
  return CONTENT_KINDS.some((kind) => kind.kind === value);
}

function entriesFor(kind: ContentKind): Tunable[] {
  if (kind === 'enemy') return [...ENEMIES, ...BOSSES];
  if (kind === 'item') return ITEM_TEMPLATES;
  if (kind === 'ability') return ABILITIES;
  return RAIDS;
}

function entryFor(kind: ContentKind, id: string): Tunable | undefined {
  if (kind === 'enemy') return ENEMIES.find((entry) => entry.id === id) ?? BOSSES.find((entry) => entry.id === id);
  if (kind === 'item') return ITEM_BY_ID.get(id);
  if (kind === 'ability') return ABILITY_BY_ID.get(id);
  return RAID_BY_ID.get(id);
}

function snapshotBase(): void {
  for (const info of CONTENT_KINDS) {
    for (const entry of entriesFor(info.kind)) {
      for (const field of fieldsFor(info.kind, entry)) {
        baseValues.set(baseKey(info.kind, entry.id, field.key), field.read());
      }
    }
  }
}

// Capture authored values before the boot overlay is applied. Resets and the
// admin editor both need the original numbers, not last boot's tuned numbers.
snapshotBase();

function baseFor(kind: ContentKind, id: string, field: string): number {
  const value = baseValues.get(baseKey(kind, id, field));
  if (value === undefined) throw new Error(`No base value for ${kind}:${id}:${field}`);
  return value;
}

function overrideSet(): Set<string> {
  return new Set(
    all<{ kind: ContentKind; content_id: string; field: string }>(
      'SELECT kind, content_id, field FROM content_tuning',
    ).map((row) => baseKey(row.kind, row.content_id, row.field)),
  );
}

function subtitleFor(kind: ContentKind, entry: Tunable): string {
  if (kind === 'enemy') {
    const enemy = entry as EnemyDef;
    return `${'isBoss' in enemy ? 'boss' : enemy.archetype} · level ${enemy.level} · ${enemy.hp.toLocaleString()} hp`;
  }
  if (kind === 'item') {
    const item = entry as ItemTemplate;
    return `${item.kind} · ${item.slot} · tier ${item.tier}`;
  }
  if (kind === 'ability') {
    const ability = entry as AbilityDef;
    return `${ability.tree} · ${ability.category} · ${ability.rarity}`;
  }
  const raid = entry as RaidDef;
  return `${raid.worldId} · ${raid.partySize} players`;
}

export function contentEntry(kind: ContentKind, id: string, overrides = overrideSet()): ContentEntryView | null {
  const entry = entryFor(kind, id);
  if (!entry) return null;
  const fields = fieldsFor(kind, entry).map((field) => {
    const value = field.read();
    const base = baseFor(kind, id, field.key);
    return {
      key: field.key,
      label: field.label,
      type: field.type,
      min: field.min,
      max: field.max,
      step: field.step,
      base,
      value,
      overridden: overrides.has(baseKey(kind, id, field.key)),
    };
  });
  return { kind, id: entry.id, name: entry.name, subtitle: subtitleFor(kind, entry), fields };
}

export function contentEntries(): ContentEntryView[] {
  const overrides = overrideSet();
  const order = new Map(CONTENT_KINDS.map((info, index) => [info.kind, index]));
  return CONTENT_KINDS.flatMap((info) =>
    entriesFor(info.kind).map((entry) => contentEntry(info.kind, entry.id, overrides)!),
  ).sort((a, b) => order.get(a.kind)! - order.get(b.kind)! || a.name.localeCompare(b.name));
}

export function contentRevision(): number {
  const value = Number(metaGet(REVISION_KEY) ?? '0');
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function bumpRevision(): number {
  const next = contentRevision() + 1;
  metaSet(REVISION_KEY, String(next));
  return next;
}

function applyValue(kind: ContentKind, id: string, field: string, value: number): void {
  const entry = entryFor(kind, id);
  if (!entry) throw new Error(`Unknown content ${kind}:${id}`);
  const spec = fieldsFor(kind, entry).find((candidate) => candidate.key === field);
  if (!spec) throw new Error(`Unknown field ${field} on ${kind}:${id}`);
  spec.write(value);
}

function parseStoredValue(row: TuningRow): number | null {
  try {
    const parsed: unknown = JSON.parse(row.value_json);
    return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Apply every persisted override. Called once at boot before content validation. */
export function applyContentTuning(): number {
  const rows = all<TuningRow>('SELECT kind, content_id, field, value_json FROM content_tuning');
  let applied = 0;
  for (const row of rows) {
    const entry = entryFor(row.kind, row.content_id);
    const spec = entry ? fieldsFor(row.kind, entry).find((field) => field.key === row.field) : undefined;
    const value = parseStoredValue(row);
    const invalidRange =
      value !== null &&
      spec !== undefined &&
      (value < spec.min || value > spec.max || (spec.type === 'int' && !Number.isInteger(value)));
    if (!entry || !spec || value === null || invalidRange) {
      logger.warn('content_tuning_stale', {
        kind: row.kind,
        contentId: row.content_id,
        field: row.field,
      });
      continue;
    }
    spec.write(value);
    applied++;
  }
  return applied;
}

export function recentContentAudit(limit = 25, before?: string | null): ContentAuditView[] {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 25));
  const cursor = contentAuditCursorOf(before);
  return all<{ id: number; at: number; event: string; detail_json: string; actor: string | null }>(
    `SELECT a.id, a.at, a.event, a.detail_json, c.name AS actor
       FROM audit_log a
       LEFT JOIN characters c ON c.id = a.actor_char_id
      WHERE a.event IN ('content_update', 'content_reset')` +
      (cursor ? ' AND (a.at < ? OR (a.at = ? AND a.id < ?))' : '') +
      ' ORDER BY a.at DESC, a.id DESC LIMIT ?',
    ...(cursor ? [cursor.at, cursor.at, cursor.id, bounded] : [bounded]),
  ).map((row) => {
    let detail: unknown = {};
    try {
      detail = JSON.parse(row.detail_json);
    } catch {
      /* keep the empty object: an audit row is still useful with its event */
    }
    return { id: row.id, at: row.at, actor: row.actor, event: row.event, detail };
  });
}

/** The cursor that reads the audit older than `entry`. */
export function contentAuditCursor(entry: ContentAuditView): string {
  return `${entry.at}:${entry.id}`;
}

// Aliases, so callers that name the cursor after the function still find it.
export const recentContentAuditCursor = contentAuditCursor;
export const contentCursor = contentAuditCursor;
export const auditCursor = contentAuditCursor;
export const tuningAuditCursor = contentAuditCursor;
export const contentAuditsCursor = contentAuditCursor;
export const recentContentAuditsCursor = contentAuditCursor;

function contentAuditCursorOf(before: string | null | undefined): { at: number; id: number } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const at = Number(before.slice(0, cut));
  const id = Number(before.slice(cut + 1));
  if (!Number.isInteger(at) || at <= 0 || !Number.isInteger(id) || id <= 0) return null;
  return { at, id };
}

export function contentAuditsTotal(): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE event IN ('content_update', 'content_reset')",
    )?.n ?? 0
  );
}

export function recentContentAuditTotal(): number {
  return contentAuditsTotal();
}
export const contentAuditTotal = contentAuditsTotal;
export const auditsTotal = contentAuditsTotal;
export const tuningAuditsTotal = contentAuditsTotal;
export const recentContentAuditsTotal = contentAuditsTotal;

export function recentContentAuditPage(limit = 25, before?: string | null): {
  audit: ContentAuditView[];
  total: number;
  pageSize: number;
} {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 25));
  const cursor = contentAuditCursorOf(before);
  const rows = all<{ id: number; at: number; event: string; detail_json: string; actor: string | null }>(
    `SELECT a.id, a.at, a.event, a.detail_json, c.name AS actor
       FROM audit_log a
       LEFT JOIN characters c ON c.id = a.actor_char_id
      WHERE a.event IN ('content_update', 'content_reset')` +
      (cursor ? ' AND (a.at < ? OR (a.at = ? AND a.id < ?))' : '') +
      ' ORDER BY a.at DESC, a.id DESC LIMIT ?',
    ...(cursor ? [cursor.at, cursor.at, cursor.id, bounded] : [bounded]),
  ).map((row) => {
    let detail: unknown = {};
    try {
      detail = JSON.parse(row.detail_json);
    } catch {
      /* keep the empty object: an audit row is still useful with its event */
    }
    return { id: row.id, at: row.at, actor: row.actor, event: row.event, detail };
  });
  const total = contentAuditsTotal();
  return { audit: rows, total, pageSize: bounded };
}

// Aliases for the page reader.
export const contentAuditPage = recentContentAuditPage;
export const auditsPage = recentContentAuditPage;
export const auditPage = recentContentAuditPage;
export const contentAuditsPage = recentContentAuditPage;
export const recentContentAuditsPage = recentContentAuditPage;
export const tuningAuditPage = recentContentAuditPage;

export interface ContentUpdateResult {
  entry: ContentEntryView;
  revision: number;
}

export function updateContent(
  kind: ContentKind,
  id: string,
  patch: Record<string, number>,
  actorCharId: string,
  actorUserId: string,
): ContentUpdateResult {
  const entry = entryFor(kind, id);
  if (!entry) throw new HttpError(404, 'Content entry not found.', 'content_not_found');
  const specs = new Map(fieldsFor(kind, entry).map((field) => [field.key, field]));
  const keys = Object.keys(patch);
  if (keys.length === 0) throw new HttpError(400, 'No fields were supplied.', 'empty_patch');

  const before: Record<string, number> = {};
  const after: Record<string, number> = {};
  for (const key of keys) {
    const spec = specs.get(key);
    if (!spec) throw new HttpError(400, `Unknown field "${key}" for ${kind}:${id}.`, 'unknown_content_field');
    const value = patch[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new HttpError(400, `${key} must be a finite number.`, 'bad_content_value');
    }
    if (spec.type === 'int' && !Number.isInteger(value)) {
      throw new HttpError(400, `${key} must be a whole number.`, 'bad_content_value');
    }
    if (value < spec.min || value > spec.max) {
      throw new HttpError(400, `${key} must be between ${spec.min} and ${spec.max}.`, 'content_value_out_of_range');
    }
    before[key] = spec.read();
    after[key] = value;
  }

  const changed = keys.filter((key) => before[key] !== after[key]);
  if (changed.length === 0) return { entry: contentEntry(kind, id)!, revision: contentRevision() };

  const revision = tx(() => {
    const at = Date.now();
    for (const key of changed) {
      run(
        `INSERT INTO content_tuning (kind, content_id, field, value_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(kind, content_id, field)
         DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        kind,
        id,
        key,
        JSON.stringify(after[key]),
        actorUserId,
        at,
      );
    }
    const next = bumpRevision();
    audit(actorCharId, 'content_update', {
      kind,
      contentId: id,
      changed,
      before: Object.fromEntries(changed.map((key) => [key, before[key]])),
      after: Object.fromEntries(changed.map((key) => [key, after[key]])),
      revision: next,
    });
    return next;
  });

  for (const key of changed) applyValue(kind, id, key, after[key]!);
  logger.info('content_tuning_updated', { kind, contentId: id, fields: changed, revision, actorCharId });
  return { entry: contentEntry(kind, id)!, revision };
}

export function resetContent(kind: ContentKind, id: string, actorCharId: string): ContentUpdateResult {
  const entry = entryFor(kind, id);
  if (!entry) throw new HttpError(404, 'Content entry not found.', 'content_not_found');
  const rows = all<{ field: string }>(
    'SELECT field FROM content_tuning WHERE kind = ? AND content_id = ? ORDER BY field',
    kind,
    id,
  );
  if (rows.length === 0) return { entry: contentEntry(kind, id)!, revision: contentRevision() };

  const specs = new Map(fieldsFor(kind, entry).map((field) => [field.key, field]));
  const fields = rows.map((row) => row.field);
  const before = Object.fromEntries(fields.map((field) => [field, specs.get(field)?.read() ?? null])) as Record<
    string,
    number | null
  >;

  const revision = tx(() => {
    run('DELETE FROM content_tuning WHERE kind = ? AND content_id = ?', kind, id);
    const next = bumpRevision();
    audit(actorCharId, 'content_reset', {
      kind,
      contentId: id,
      fields,
      before,
      after: Object.fromEntries(fields.map((field) => [field, baseValues.get(baseKey(kind, id, field)) ?? null])),
      revision: next,
    });
    return next;
  });

  for (const field of fields) {
    const value = baseValues.get(baseKey(kind, id, field));
    if (value !== undefined && specs.has(field)) applyValue(kind, id, field, value);
  }
  logger.info('content_tuning_reset', { kind, contentId: id, fields, revision, actorCharId });
  return { entry: contentEntry(kind, id)!, revision };
}
