#!/usr/bin/env node
/**
 * Prints the closed-beta report as text, without the admin UI.
 *
 *   npm run beta:report            last 14 days
 *   npm run beta:report -- 30      last 30 days
 *
 * Reads the same aggregates as `GET /api/admin/beta`, so the terminal and the
 * Control room cannot disagree. This is an operator tool: it reads counts, never
 * account details.
 */
import { closeDb, dbPath } from '../server/db.ts';
import { betaOverview } from '../server/game/beta.ts';

const days = Number(process.argv[2] ?? 14);
const report = betaOverview(Number.isFinite(days) ? days : 14);

console.log(`database: ${dbPath()}`);
console.log(`window:   ${report.windowDays} days (since ${new Date(report.since).toISOString()})`);
console.log(
  `events:   ${report.telemetry.events} rows${report.telemetry.lastAt ? `, last ${new Date(report.telemetry.lastAt).toISOString()}` : ''}`,
);

console.log('\nOnboarding funnel (distinct accounts)');
for (const step of report.funnel) {
  const share = step.conversion === null ? '   —' : `${step.conversion.toFixed(1)}%`;
  console.log(
    `  ${step.label.padEnd(26)} ${String(step.users).padStart(6)}  ${share.padStart(7)}  drop ${step.dropOff}`,
  );
}

console.log('\nBalance sweep');
for (const band of report.balance.levels)
  console.log(`  level ${band.band.padEnd(6)} ${String(band.count).padStart(6)} characters`);
const combat = report.balance.combat;
console.log(
  `  fights ${combat.started}  wins ${combat.victories}  losses ${combat.defeats}  win rate ${combat.winRate === null ? '—' : `${combat.winRate}%`}`,
);
const economy = report.balance.economy;
console.log(
  `  characters ${economy.characters}  gold ${economy.gold}  average ${economy.avgGold}  open listings ${economy.openListings}`,
);

console.log('\nActive accounts per day');
if (report.activity.length === 0) console.log('  no telemetry in this window');
for (const day of report.activity) console.log(`  ${day.day}  ${String(day.users).padStart(5)}`);

closeDb();
