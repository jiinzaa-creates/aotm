/** Per-character encounter ledger: what has been faced and felled. */
import { all, one, run } from '../db.ts';
import { BESTIARY, BESTIARY_BOSSES } from '../content/enemies.ts';

export interface EncounterLedgerRow {
  charId: string;
  enemyId: string;
  faced: number;
  felled: number;
  firstFacedAt: number;
  lastFacedAt: number;
  firstFelledAt: number | null;
}

export function recordFaced(charId: string, enemyId: string, at = Date.now()): void {
  run(
    `INSERT INTO encounter_ledger
       (char_id, enemy_id, faced, felled, first_faced_at, last_faced_at, first_felled_at)
     VALUES (?, ?, 1, 0, ?, ?, NULL)
     ON CONFLICT(char_id, enemy_id) DO UPDATE SET
       faced = encounter_ledger.faced + 1,
       last_faced_at = ?`,
    charId,
    enemyId,
    at,
    at,
    at,
  );
}

export function recordFelled(
  charId: string,
  enemyId: string,
  at = Date.now(),
): { firstFelled: boolean; milestones: string[] } {
  const existing = one<{ first_felled_at: number | null }>(
    'SELECT first_felled_at FROM encounter_ledger WHERE char_id = ? AND enemy_id = ?',
    charId,
    enemyId,
  );
  const wasFirst = !existing || existing.first_felled_at == null;

  run(
    `INSERT INTO encounter_ledger
       (char_id, enemy_id, faced, felled, first_faced_at, last_faced_at, first_felled_at)
     VALUES (?, ?, 1, 1, ?, ?, ?)
     ON CONFLICT(char_id, enemy_id) DO UPDATE SET
       felled = encounter_ledger.felled + 1,
       first_felled_at = COALESCE(encounter_ledger.first_felled_at, ?)`,
    charId,
    enemyId,
    at,
    at,
    at,
    at,
  );

  const milestones: string[] = [];
  if (wasFirst) {
    const bestiaryIds = BESTIARY.map((entry) => entry.id);
    const bestiaryPlaceholders = bestiaryIds.map(() => '?').join(', ');
    const distinctFelled =
      bestiaryIds.length > 0
        ? (one<{ n: number }>(
            `SELECT COUNT(*) AS n FROM encounter_ledger WHERE char_id = ? AND felled > 0 AND enemy_id IN (${bestiaryPlaceholders})`,
            charId,
            ...bestiaryIds,
          )?.n ?? 0)
        : 0;
    const total = BESTIARY.length;
    const bossIds = BESTIARY_BOSSES.map((b) => b.id);
    const placeholders = bossIds.map(() => '?').join(', ');
    const distinctBossesFelled =
      bossIds.length > 0
        ? (one<{ n: number }>(
            `SELECT COUNT(*) AS n FROM encounter_ledger WHERE char_id = ? AND felled > 0 AND enemy_id IN (${placeholders})`,
            charId,
            ...bossIds,
          )?.n ?? 0)
        : 0;

    const isBoss = bossIds.includes(enemyId);
    const previousDistinct = distinctFelled - 1;
    const previousBosses = distinctBossesFelled - (isBoss ? 1 : 0);

    const fractionTitles = [
      { frac: 0.25, title: 'A Quarter of the Host' },
      { frac: 0.5, title: 'Half the Host' },
      { frac: 0.75, title: 'Three Quarters of the Host' },
      { frac: 1.0, title: 'The Whole Host' },
    ];
    for (const ft of fractionTitles) {
      const threshold = ft.frac === 1.0 ? total : Math.ceil(total * ft.frac);
      if (previousDistinct < threshold && distinctFelled >= threshold) milestones.push(ft.title);
    }
    const bossTotal = bossIds.length;
    if (bossTotal > 0 && previousBosses < bossTotal && distinctBossesFelled === bossTotal) {
      milestones.push('Breaker of Crowns');
    }
  }
  return { firstFelled: wasFirst, milestones };
}

export function ledgerMap(charId: string): Map<string, EncounterLedgerRow> {
  const rows = all<{
    enemy_id: string;
    faced: number;
    felled: number;
    first_faced_at: number;
    last_faced_at: number;
    first_felled_at: number | null;
  }>('SELECT enemy_id, faced, felled, first_faced_at, last_faced_at, first_felled_at FROM encounter_ledger WHERE char_id = ?', charId);
  const map = new Map<string, EncounterLedgerRow>();
  for (const r of rows) {
    map.set(r.enemy_id, {
      charId,
      enemyId: r.enemy_id,
      faced: r.faced,
      felled: r.felled,
      firstFacedAt: r.first_faced_at,
      lastFacedAt: r.last_faced_at,
      firstFelledAt: r.first_felled_at,
    });
  }
  return map;
}
