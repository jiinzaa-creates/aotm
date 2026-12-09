/**
 * Closed-beta reports: the onboarding funnel, a balance sweep and daily activity.
 *
 * The funnel counts distinct accounts that reached each milestone, in order, so
 * an operator can see where a new player stops. The balance sweep is a small set
 * of plain aggregates over characters, the market and the telemetry counters;
 * every number is a count or an average an operator can reproduce with one query.
 * Nothing here is modelled or predicted.
 */
import { all } from '../db.ts';
import type { TelemetryEvent } from './telemetry.ts';

export interface FunnelStepView {
  step: TelemetryEvent;
  label: string;
  users: number;
  /** Share of the previous step, 0–100. Null for the first step. */
  conversion: number | null;
  dropOff: number;
}

export interface LevelBand {
  band: string;
  count: number;
}

export interface BetaOverview {
  generatedAt: number;
  windowDays: number;
  since: number;
  funnel: FunnelStepView[];
  balance: {
    levels: LevelBand[];
    combat: { started: number; victories: number; defeats: number; winRate: number | null };
    economy: { characters: number; gold: number; avgGold: number; openListings: number };
  };
  activity: { day: string; users: number }[];
  telemetry: { events: number; lastAt: number | null };
}

export const FUNNEL_STEPS: { step: TelemetryEvent; label: string }[] = [
  { step: 'account_created', label: 'Account created' },
  { step: 'character_created', label: 'Character created' },
  { step: 'encounter_started', label: 'First fight' },
  { step: 'combat_victory', label: 'First win' },
  { step: 'level_up', label: 'Level 2 reached' },
  { step: 'quest_claimed', label: 'First quest turned in' },
  { step: 'world_entered', label: 'Second world reached' },
];

export const LEVEL_BANDS: { band: string; min: number; max: number }[] = [
  { band: '1–4', min: 1, max: 4 },
  { band: '5–9', min: 5, max: 9 },
  { band: '10–19', min: 10, max: 19 },
  { band: '20–29', min: 20, max: 29 },
  { band: '30–39', min: 30, max: 39 },
  { band: '40+', min: 40, max: Number.POSITIVE_INFINITY },
];

export function clampBetaDays(days: number): number {
  if (!Number.isFinite(days)) return 14;
  return Math.min(90, Math.max(1, Math.round(days)));
}

function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

/** Buckets a level distribution into fixed bands; every character lands once. */
export function levelBands(rows: { level: number }[]): LevelBand[] {
  return LEVEL_BANDS.map((band) => ({
    band: band.band,
    count: rows.filter((row) => Number(row.level) >= band.min && Number(row.level) <= band.max).length,
  }));
}

/** Distinct accounts that reached each step since `since`, in funnel order. */
export function onboardingFunnel(since: number): FunnelStepView[] {
  const placeholders = FUNNEL_STEPS.map(() => '?').join(', ');
  const rows = all<{ name: string; users: number }>(
    `SELECT name, COUNT(DISTINCT user_ref) AS users
       FROM telemetry_event
      WHERE at >= ? AND user_ref IS NOT NULL AND name IN (${placeholders})
      GROUP BY name`,
    since,
    ...FUNNEL_STEPS.map((entry) => entry.step),
  );
  const byEvent = new Map(rows.map((row) => [row.name, Number(row.users)]));
  let previous: number | null = null;
  return FUNNEL_STEPS.map((entry) => {
    const users = byEvent.get(entry.step) ?? 0;
    const conversion = previous === null ? null : percent(users, previous);
    const dropOff = previous === null ? 0 : Math.max(0, previous - users);
    previous = users;
    return { step: entry.step, label: entry.label, users, conversion, dropOff };
  });
}

export function betaOverview(windowDays = 14, at = Date.now()): BetaOverview {
  const days = clampBetaDays(windowDays);
  const since = at - days * 86_400_000;

  const levelRows = all<{ level: number }>('SELECT level FROM characters');
  const combatRows = all<{ name: string; n: number }>(
    `SELECT name, COUNT(*) AS n
       FROM telemetry_event
      WHERE at >= ? AND name IN ('encounter_started', 'combat_victory', 'combat_defeat')
      GROUP BY name`,
    since,
  );
  const combat = new Map(combatRows.map((row) => [row.name, Number(row.n)]));
  const victories = combat.get('combat_victory') ?? 0;
  const defeats = combat.get('combat_defeat') ?? 0;

  const economy = all<{ characters: number; gold: number; avgGold: number }>(
    'SELECT COUNT(*) AS characters, COALESCE(SUM(gold), 0) AS gold, COALESCE(AVG(gold), 0) AS avgGold FROM characters',
  )[0];
  const listings = all<{ n: number }>("SELECT COUNT(*) AS n FROM market WHERE status = 'open'")[0];
  const telemetry = all<{ events: number; lastAt: number | null }>(
    'SELECT COUNT(*) AS events, MAX(at) AS lastAt FROM telemetry_event',
  )[0];

  const activity = all<{ day: number; users: number }>(
    `SELECT at / 86400000 AS day, COUNT(DISTINCT user_ref) AS users
       FROM telemetry_event
      WHERE at >= ? AND user_ref IS NOT NULL
      GROUP BY day
      ORDER BY day`,
    since,
  ).map((row) => ({
    day: new Date(Number(row.day) * 86_400_000).toISOString().slice(0, 10),
    users: Number(row.users),
  }));

  return {
    generatedAt: at,
    windowDays: days,
    since,
    funnel: onboardingFunnel(since),
    balance: {
      levels: levelBands(levelRows),
      combat: {
        started: combat.get('encounter_started') ?? 0,
        victories,
        defeats,
        winRate: victories + defeats > 0 ? percent(victories, victories + defeats) : null,
      },
      economy: {
        characters: Number(economy?.characters ?? 0),
        gold: Number(economy?.gold ?? 0),
        avgGold: Math.round(Number(economy?.avgGold ?? 0)),
        openListings: Number(listings?.n ?? 0),
      },
    },
    activity,
    telemetry: { events: Number(telemetry?.events ?? 0), lastAt: telemetry?.lastAt ? Number(telemetry.lastAt) : null },
  };
}
