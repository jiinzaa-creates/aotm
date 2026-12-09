/**
 * Beta telemetry and the closed-beta report.
 *
 * These run against the throwaway database supplied by `scripts/test.mjs`. The
 * funnel is checked with hand-written rows so the counts, order and conversion
 * are exact, not a side effect of some other suite's play.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { boundProps, pruneTelemetry, TELEMETRY_EVENTS, track } from '../server/game/telemetry.ts';
import { betaOverview, FUNNEL_STEPS, LEVEL_BANDS, levelBands, onboardingFunnel } from '../server/game/beta.ts';

function clear(): void {
  run('DELETE FROM telemetry_event');
}

function insert(name: string, at: number, userRef: string | null, charRef: string | null = null): void {
  run(
    'INSERT INTO telemetry_event (at, name, char_ref, user_ref, props_json) VALUES (?, ?, ?, ?, ?)',
    at,
    name,
    charRef,
    userRef,
    '{}',
  );
}

test.before(clear);
test.after(clear);

test('track writes a row and bounds the property bag', () => {
  clear();
  const ok = track('character_created', {
    charId: 'char-1',
    userId: 'user-1',
    props: {
      species: 'x'.repeat(200),
      level: 1.239,
      boss: true,
      nested: { leak: 'not stored' },
      'bad key!': 'dropped',
      [String.fromCharCode(97).repeat(40)]: 'dropped for key length',
    },
  });
  assert.equal(ok, true);
  const row = one<{ name: string; char_ref: string; user_ref: string; props_json: string }>(
    'SELECT name, char_ref, user_ref, props_json FROM telemetry_event',
  );
  assert.equal(row?.name, 'character_created');
  assert.equal(row?.char_ref, 'char-1');
  assert.equal(row?.user_ref, 'user-1');
  const props = JSON.parse(row!.props_json) as Record<string, unknown>;
  assert.equal(String(props.species).length, 80);
  assert.equal(props.level, 1.24);
  assert.equal(props.boss, true);
  assert.equal('nested' in props, false);
  assert.equal('bad key!' in props, false);
  assert.ok(row!.props_json.length <= 512);
});

test('boundProps keeps short primitives and drops the rest', () => {
  const props = boundProps({
    species: 's'.repeat(200),
    level: 1.239,
    boss: true,
    nested: { leak: 'no' },
    'bad key!': 'no',
  });
  assert.equal(String(props.species).length, 80);
  assert.equal(props.level, 1.24);
  assert.equal(props.boss, true);
  assert.equal('nested' in props, false);
  assert.equal('bad key!' in props, false);
  assert.ok(JSON.stringify(props).length <= 512);
});

test('an unknown event name writes nothing', () => {
  clear();
  // A name outside the closed set cannot grow the table's vocabulary.
  assert.equal(track('not_a_real_event' as unknown as (typeof TELEMETRY_EVENTS)[number]), false);
  assert.equal(betaOverview(14).telemetry.events, 0);
});

test('the funnel counts distinct accounts in order with conversions', () => {
  clear();
  const at = Date.now();
  for (const user of ['a', 'b', 'c']) insert('account_created', at, user);
  for (const user of ['a', 'b']) insert('character_created', at, user, `${user}-char`);
  insert('encounter_started', at, 'a', 'a-char');
  insert('encounter_started', at, 'a', 'a-second-char');
  const funnel = onboardingFunnel(at - 86_400_000);
  assert.deepEqual(
    funnel.map((step) => [step.step, step.users]),
    [
      ['account_created', 3],
      ['character_created', 2],
      ['encounter_started', 1],
      ['combat_victory', 0],
      ['level_up', 0],
      ['quest_claimed', 0],
      ['world_entered', 0],
    ],
  );
  assert.equal(funnel[0]!.conversion, null);
  assert.equal(funnel[1]!.conversion, 66.7);
  assert.equal(funnel[2]!.conversion, 50);
  assert.equal(funnel[1]!.dropOff, 1);
  assert.equal(funnel[2]!.dropOff, 1);
  assert.equal(funnel[3]!.dropOff, 1);
});

test('rows outside the window are not in the funnel', () => {
  clear();
  const now = Date.now();
  insert('account_created', now - 30 * 86_400_000, 'old');
  insert('account_created', now, 'new');
  assert.equal(onboardingFunnel(now - 7 * 86_400_000)[0]!.users, 1);
  assert.equal(onboardingFunnel(now - 60 * 86_400_000)[0]!.users, 2);
});

test('the report clamps its window and adds the balance blocks', () => {
  clear();
  const now = Date.now();
  insert('account_created', now, 'a');
  insert('encounter_started', now, 'a', 'a-char');
  insert('combat_victory', now, 'a', 'a-char');
  insert('combat_victory', now, 'a', 'a-char');
  insert('combat_defeat', now, 'b', 'b-char');
  const report = betaOverview(0, now);
  assert.equal(report.windowDays, 1, 'a zero-day window clamps to one day');
  assert.equal(betaOverview(365, now).windowDays, 90, 'the window clamps to ninety days');
  assert.equal(report.balance.combat.started, 1);
  assert.equal(report.balance.combat.victories, 2);
  assert.equal(report.balance.combat.defeats, 1);
  assert.equal(report.balance.combat.winRate, 66.7);
  assert.equal(report.balance.levels.reduce((sum, band) => sum + band.count, 0) >= 0, true);
  assert.equal(typeof report.balance.economy.openListings, 'number');
  assert.equal(report.activity.length, 1);
  assert.equal(report.activity[0]!.users, 2);
});

test('level bands cover every level exactly once', () => {
  const bands = levelBands([{ level: 1 }, { level: 4 }, { level: 5 }, { level: 19 }, { level: 40 }, { level: 99 }]);
  assert.deepEqual(
    bands.map((band) => band.count),
    [2, 1, 1, 0, 0, 2],
  );
  assert.deepEqual(
    LEVEL_BANDS.map((band) => band.band),
    ['1–4', '5–9', '10–19', '20–29', '30–39', '40+'],
  );
});

test('pruning deletes only rows older than the retention window', () => {
  clear();
  const now = Date.now();
  insert('account_created', now - 100 * 86_400_000, 'old');
  insert('account_created', now - 10 * 86_400_000, 'young');
  assert.equal(pruneTelemetry(90, now), 1);
  assert.equal(betaOverview(120, now).telemetry.events, 1);
});

test('the funnel steps are all known telemetry events', () => {
  const known = new Set<string>(TELEMETRY_EVENTS);
  for (const step of FUNNEL_STEPS) assert.ok(known.has(step.step), `${step.step} is not a telemetry event`);
  assert.equal(new Set(FUNNEL_STEPS.map((step) => step.step)).size, FUNNEL_STEPS.length);
  assert.equal(FUNNEL_STEPS[0]!.step, 'account_created');
});
