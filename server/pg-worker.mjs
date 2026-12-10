/**
 * Postgres worker.
 *
 * The game services are synchronous. This worker owns the async `pg` pools and
 * answers one request at a time; `server/pg.ts` blocks the caller until the
 * shared flag is signalled. A transaction is pinned to one primary client, so
 * every statement in the callback sees the same connection.
 */
import { parentPort } from 'node:worker_threads';
import pg from 'pg';

const { Pool, types } = pg;

// SQLite's INTEGER is 64-bit. Postgres returns BIGINT/NUMERIC as strings by
// default; the rest of the application expects numbers (epoch milliseconds,
// counts, sums and ratings).
types.setTypeParser(20, (value) => Number(value));
types.setTypeParser(1700, (value) => Number(value));

let primary = null;
let replica = null;
let txClient = null;
let port = null;
let signal = null;
const stats = freshStats();

function freshStats() {
  return {
    primaryQueries: 0,
    replicaQueries: 0,
    replicaFallbacks: 0,
    transactions: 0,
    poolErrors: 0,
  };
}

function send(message) {
  port.postMessage(message);
  if (signal) {
    Atomics.store(signal, 0, 1);
    Atomics.notify(signal, 0);
  }
}

function errorPayload(err) {
  if (err && typeof err === 'object') {
    return {
      message: err.message ?? String(err),
      code: err.code ?? null,
      detail: err.detail ?? null,
      constraint: err.constraint ?? null,
      severity: err.severity ?? null,
    };
  }
  return { message: String(err), code: null, detail: null, constraint: null, severity: null };
}

function poolOptions(url, max, statementTimeoutMs, applicationName) {
  let connectionString = url;
  let ssl;
  try {
    const parsed = new URL(url);
    const sslmode = parsed.searchParams.get('sslmode');
    if (sslmode && sslmode !== 'disable') {
      // Hosted Postgres (Supabase's pooler) presents a certificate chain that
      // is not in the system CA store, so `sslmode=require` fails with
      // SELF_SIGNED_CERT_IN_CHAIN before authentication is even attempted.
      // Keep the connection encrypted, but do not verify the chain against
      // system CAs. The sslmode parameter is removed so pg's connection-string
      // parsing cannot override this ssl config.
      parsed.searchParams.delete('sslmode');
      connectionString = parsed.toString();
      ssl = { rejectUnauthorized: false };
    }
  } catch {
    // Not a parseable URL: hand it to pg unchanged and let it surface the error.
  }
  return {
    connectionString,
    ...(ssl ? { ssl } : {}),
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: applicationName,
    options: `-c statement_timeout=${Math.max(1, statementTimeoutMs)}`,
  };
}

function attachPoolLogger(pool, _label) {
  pool.on('error', () => {
    // An idle client can fail without an active query. Do not crash the worker
    // and do not inject an unsolicited message into the synchronous bridge;
    // the next query will surface a useful error to the caller.
    stats.poolErrors += 1;
  });
}

function resultRowCount(result) {
  return typeof result.rowCount === 'number' ? result.rowCount : 0;
}

async function runQuery(text, params, read) {
  if (txClient) {
    stats.primaryQueries += 1;
    return txClient.query(text, params);
  }
  if (read && replica) {
    try {
      const result = await replica.query(text, params);
      stats.replicaQueries += 1;
      return result;
    } catch {
      stats.replicaFallbacks += 1;
      stats.primaryQueries += 1;
      return primary.query(text, params);
    }
  }
  stats.primaryQueries += 1;
  return primary.query(text, params);
}

async function handle(message) {
  switch (message.op) {
    case 'query': {
      const result = await runQuery(message.sql, message.params, message.read === true);
      return { rows: result.rows ?? [], rowCount: resultRowCount(result) };
    }
    case 'begin': {
      if (txClient) throw new Error('Postgres transaction already open.');
      txClient = await primary.connect();
      try {
        await txClient.query('BEGIN');
      } catch (err) {
        txClient.release();
        txClient = null;
        throw err;
      }
      stats.transactions += 1;
      return { changes: 0 };
    }
    case 'commit': {
      if (!txClient) throw new Error('Postgres transaction is not open.');
      const client = txClient;
      txClient = null;
      try {
        await client.query('COMMIT');
        return { changes: 0 };
      } finally {
        client.release();
      }
    }
    case 'rollback': {
      if (!txClient) return { changes: 0 };
      const client = txClient;
      txClient = null;
      try {
        await client.query('ROLLBACK');
        return { changes: 0 };
      } finally {
        client.release();
      }
    }
    case 'exec': {
      // Migrations run inside `tx`; keep exec on the pinned primary client so
      // DDL and its ledger row commit or roll back together.
      if (txClient) await txClient.query(message.sql);
      else await primary.query(message.sql);
      return { changes: 0 };
    }
    case 'health': {
      stats.primaryQueries += 1;
      const result = await primary.query('SELECT 1 AS ok');
      return { ok: result.rows[0]?.ok === 1 };
    }
    case 'size': {
      stats.primaryQueries += 1;
      const result = await primary.query('SELECT pg_database_size(current_database()) AS bytes');
      return { bytes: Number(result.rows[0]?.bytes ?? 0) };
    }
    case 'tableCount': {
      stats.primaryQueries += 1;
      const result = await primary.query(
        "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
      );
      return { n: Number(result.rows[0]?.n ?? 0) };
    }
    case 'stats':
      return {
        kind: 'postgres',
        primary: poolStats(primary),
        replica: poolStats(replica),
        ...stats,
      };
    case 'close': {
      if (txClient) {
        try {
          await txClient.query('ROLLBACK');
        } catch {
          /* closing anyway */
        }
        txClient.release();
        txClient = null;
      }
      await Promise.allSettled([primary?.end(), replica?.end()]);
      return { closed: true };
    }
    default:
      throw new Error(`Unknown Postgres bridge operation: ${message.op}`);
  }
}

function poolStats(pool) {
  if (!pool) return null;
  return {
    max: pool.options.max ?? null,
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  };
}

parentPort.once('message', async (init) => {
  port = init.port;
  signal = new Int32Array(init.signal);
  port.start();
  try {
    primary = new Pool(poolOptions(init.primaryUrl, init.poolMax, init.statementTimeoutMs, 'aotm-primary'));
    attachPoolLogger(primary, 'primary');
    if (init.replicaUrl) {
      replica = new Pool(poolOptions(init.replicaUrl, init.poolMax, init.statementTimeoutMs, 'aotm-replica'));
      attachPoolLogger(replica, 'replica');
    }
    // The primary is required, so fail fast with a real connection. A replica
    // is optional: an unreachable replica must not stop the game from booting;
    // the first replica read will fail over to the primary instead.
    await primary.query('SELECT 1');
    if (replica) {
      try {
        await replica.query('SELECT 1');
      } catch {
        // Reads fall back to the primary; the pool stays available for recovery.
      }
    }
    send({ type: 'ready' });
  } catch (err) {
    send({ type: 'init_error', error: errorPayload(err) });
  }

  port.on('message', async (message) => {
    if (message?.op === 'close') {
      try {
        const result = await handle(message);
        send({ id: message.id, ok: true, result });
      } catch (err) {
        send({ id: message.id, ok: false, error: errorPayload(err) });
      }
      setTimeout(() => process.exit(0), 20);
      return;
    }
    try {
      const result = await handle(message);
      send({ id: message.id, ok: true, result });
    } catch (err) {
      send({ id: message.id, ok: false, error: errorPayload(err) });
    }
  });
});
