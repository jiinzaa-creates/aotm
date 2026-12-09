/**
 * Small, quote-aware SQL compatibility layer for the Postgres driver.
 *
 * The game services use SQLite's positional `?` placeholders and a handful of
 * SQLite spellings. This module changes only those spellings; it never
 * interpolates values. Parameters stay bound and are numbered in the order the
 * driver supplies them.
 */

export interface TranslatedSql {
  text: string;
  params: number;
}

/**
 * Converts `?` placeholders to `$1`, `$2`, ... while ignoring question marks in
 * single-quoted strings, double-quoted identifiers and SQL comments.
 */
export function translatePlaceholders(sql: string): TranslatedSql {
  let out = '';
  let index = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (ch === "'") {
      out += ch;
      i++;
      while (i < sql.length) {
        const c = sql[i]!;
        out += c;
        i++;
        if (c === "'") {
          if (sql[i] === "'") {
            out += sql[i]!;
            i++;
            continue;
          }
          break;
        }
      }
      continue;
    }

    if (ch === '"') {
      out += ch;
      i++;
      while (i < sql.length) {
        const c = sql[i]!;
        out += c;
        i++;
        if (c === '"') {
          if (sql[i] === '"') {
            out += sql[i]!;
            i++;
            continue;
          }
          break;
        }
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') out += sql[i++];
      continue;
    }

    if (ch === '/' && next === '*') {
      out += '/*';
      i += 2;
      while (i < sql.length) {
        if (sql[i] === '*' && sql[i + 1] === '/') {
          out += '*/';
          i += 2;
          break;
        }
        out += sql[i++]!;
      }
      continue;
    }

    if (ch === '?') {
      index += 1;
      out += `$${index}`;
      i++;
      continue;
    }

    out += ch;
    i++;
  }
  return { text: out, params: index };
}

/**
 * SQLite's scalar `max(a, b)` / `min(a, b)` are `greatest` / `least` in
 * Postgres. The runtime queries use the scalar forms only; aggregate MAX/MIN is
 * not used by the game services.
 */
function translateScalarFunctions(sql: string): string {
  return sql.replace(/\bMAX\s*\(/gi, 'GREATEST(').replace(/\bMIN\s*\(/gi, 'LEAST(');
}

/** Full runtime translation. Values are still supplied as bound parameters. */
export function translateSql(sql: string): TranslatedSql {
  let text = sql.trimEnd();
  const ignore = /^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(text);
  if (ignore) {
    text = text.replace(/^(\s*)INSERT\s+OR\s+IGNORE\s+INTO/i, '$1INSERT INTO');
    if (!/\bON\s+CONFLICT\b/i.test(text)) {
      text = text.replace(/;\s*$/, '');
      text += ' ON CONFLICT DO NOTHING';
    }
  }
  text = translateScalarFunctions(text);
  return translatePlaceholders(text);
}
