/** Authoritative game server: HTTP API + static build + WebSocket hub. */
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { makeRouter, serveStatic } from './http.ts';
import { routes } from './routes.ts';
import { announce, attachHub, broadcastAll, onlineCount, sweepStalePresence } from './hub.ts';
import { startBus, stopBus } from './bus.ts';
import { ensureWorldBoss } from './game/worldboss.ts';
import { sweepArenas } from './game/arena.ts';
import { sweepSecurityAlerts } from './game/alerts.ts';
import { pruneTelemetry } from './game/telemetry.ts';
import { metricsAuthorized, prometheusText, renderStatusPage, statusReport } from './monitoring.ts';
import { ensureFactionWars, sweepFactionWars } from './game/factionwar.ts';
import { sweepNotices } from './notices.ts';
import { sweepTrades } from './game/trade.ts';
import { WORLD_BOSSES } from './content/enemies.ts';
import { assertContentValid, CONTENT_VERSION } from './content/index.ts';
import { applyContentTuning } from './game/contentadmin.ts';
import {
  activeEventViews,
  ensureRotationEvents,
  eventAnnouncement,
  loadEventCache,
  sweepEvents,
} from './game/events.ts';
import { purgeExpiredSessions } from './auth.ts';
import { closeDb, dbHealth, dbKind, dbPath, metaSet } from './db.ts';
import { config, configWarnings } from './config.ts';
import { logger, metrics, setLogLevel } from './logger.ts';

setLogLevel(config.logLevel);
metaSet('content_version', CONTENT_VERSION);
// Balance overrides must be live before boot validation and before world bosses
// are materialised, so a restart never validates or spawns the authored numbers
// while the database says something else.
const tunedFields = applyContentTuning();
if (tunedFields > 0) logger.info('content_tuning_applied', { fields: tunedFields });
// Reward paths read the live-event cache synchronously; seed it before serving
// so the first kill after a restart sees the events that outlived the process.
const openEvents = loadEventCache();
if (openEvents > 0) logger.info('live_events_loaded', { count: openEvents });
assertContentValid();
// The published rotation is seeded before the first request, so an ordinary day
// is never eventless. The dedupe index makes this safe on every restart.
const rotationBoot = ensureRotationEvents();
if (rotationBoot.inserted.length > 0) {
  logger.info('rotation_events_seeded', { count: rotationBoot.inserted.length });
}
for (const wb of WORLD_BOSSES) ensureWorldBoss(wb);
ensureFactionWars();

const handleApi = makeRouter(routes);

// The page reads the database and the backup record; a ten-second cache stops a
// refresh loop (or a stranger) from turning a status page into load.
let statusCache: { at: number; html: string } | null = null;
function statusPage(at = Date.now()): string {
  if (statusCache && at - statusCache.at < 10_000) return statusCache.html;
  const html = renderStatusPage(statusReport(onlineCount(), at), at);
  statusCache = { at, html };
  return html;
}

const server = createServer(async (req, res) => {
  try {
    const handled = await handleApi(req, res);
    if (handled) return;

    const path = (req.url ?? '/').split('?')[0];

    // Prometheus scrape. Hidden unless METRICS_TOKEN is configured, and then only
    // with the bearer token; the counters are operational detail, not public data.
    if (req.method === 'GET' && path === '/metrics') {
      if (!config.metricsToken) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      if (!metricsAuthorized(req.headers.authorization, config.metricsToken)) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'WWW-Authenticate': 'Bearer' });
        res.end('Unauthorized');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin',
      });
      res.end(prometheusText(onlineCount()));
      return;
    }

    if (req.method === 'GET' && path === '/status') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin',
      });
      res.end(statusPage());
      return;
    }

    if (config.isProduction && (await serveStatic(req, res, config.distDir))) return;

    if (req.url === '/' && !config.isProduction) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Age of the Multiverse API is running. Open the Vite dev server (port 3000) for the client.\n');
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    logger.error('unhandled_request', { path: req.url, message: (err as Error)?.message });
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Internal server error.', code: 'internal' } }));
    }
  }
});

if (config.hubMode === 'remote') {
  const bus = startBus(config.redisUrl!);
  bus.connect().catch((err: Error) => logger.error('bus_connect_failed', { message: err.message }));
  logger.info('hub_remote', { redis: Boolean(config.redisUrl), gatewayPort: config.gatewayPort });
  // A gateway that dies cannot report its clients offline; expire the ghosts.
  const presenceSweeper = setInterval(() => sweepStalePresence(90_000), 30_000);
  presenceSweeper.unref?.();
} else {
  attachHub(server);
}

const sessionSweeper = setInterval(
  () => {
    const purged = purgeExpiredSessions();
    if (purged > 0) logger.info('sessions_purged', { count: purged });
  },
  60 * 60 * 1000,
);
sessionSweeper.unref?.();

// Arena turns have deadlines. One short sweep resolves timeouts, pairs queued
// players whose window has widened, and expires abandoned challenges.
const arenaSweeper = setInterval(() => {
  try {
    sweepArenas();
  } catch (err) {
    logger.error('arena_sweep_failed', { message: err instanceof Error ? err.message : String(err) });
  }
}, 5000);
arenaSweeper.unref?.();

// A scheduled operator event goes live on the clock. The sweep announces the
// transition once, so a scheduled event is not silently active until someone
// happens to reload state.
const eventSweeper = setInterval(() => {
  try {
    // Cheap on every tick: two insert-or-ignore slots, usually skipped. At the
    // UTC day change the new rows arrive here and are announced below.
    const rotation = ensureRotationEvents();
    const started = sweepEvents();
    const now = Date.now();
    const fresh = rotation.inserted.filter((view) => view.startsAt <= now);
    if (fresh.length > 0) {
      broadcastAll({ type: 'event', reason: 'started', events: activeEventViews() });
      for (const view of fresh) announce(eventAnnouncement(view, 'started'));
    }
    for (const view of started) {
      broadcastAll({ type: 'event', reason: 'started', events: activeEventViews() });
      announce(eventAnnouncement(view, 'started'));
    }
  } catch (err) {
    logger.error('event_sweep_failed', { message: err instanceof Error ? err.message : String(err) });
  }
}, 15_000);
eventSweeper.unref?.();

// War windows open and close on the clock. A short sweep settles a closed
// window even when nobody is looking at the faction panel.
const warSweeper = setInterval(() => {
  try {
    sweepFactionWars();
  } catch (err) {
    logger.error('faction_war_sweep_failed', { message: err instanceof Error ? err.message : String(err) });
  }
}, 30_000);
warSweeper.unref?.();

// The notice board expires and prunes on the clock, and a world that opened in
// the last day is said once. The sweep is idempotent, so a slow tick costs a
// delete that matches nothing.
const noticeSweeper = setInterval(() => {
  try {
    const result = sweepNotices();
    if (result.expired > 0) logger.info('notices_expired', { rows: result.expired });
  } catch (err) {
    logger.error('notice_sweep_failed', { message: err instanceof Error ? err.message : String(err) });
  }
}, 60_000);
noticeSweeper.unref?.();

// A direct trade that sits still for five minutes expires with nothing moved.
// The sweep also closes a trade whose owner logged out and whose grace ran out.
const tradeSweeper = setInterval(() => {
  try {
    const expired = sweepTrades();
    if (expired > 0) logger.info('trades_expired', { rows: expired });
  } catch (err) {
    logger.error('trade_sweep_failed', { message: err instanceof Error ? err.message : String(err) });
  }
}, 60_000);
tradeSweeper.unref?.();

// A burst in the audit trail is worth one log line per rule per 15 minutes; the
// Admin alerts endpoint reads the same rules on demand.
const alertSweeper = setInterval(() => {
  sweepSecurityAlerts();
}, 60_000);
alertSweeper.unref?.();

// Beta telemetry is a bounded window, not an archive. Old rows leave the table
// on a slow sweep so the report stays cheap and the retention rule is real.
const telemetrySweeper = setInterval(
  () => {
    try {
      const removed = pruneTelemetry(config.telemetryRetentionDays);
      if (removed > 0) logger.info('telemetry_pruned', { rows: removed, days: config.telemetryRetentionDays });
    } catch (err) {
      logger.error('telemetry_sweep_failed', { message: err instanceof Error ? err.message : String(err) });
    }
  },
  6 * 60 * 60 * 1000,
);
telemetrySweeper.unref?.();

server.listen(config.port, config.host, () => {
  for (const warning of configWarnings(config)) logger.warn('config_warning', { message: warning });
  logger.info('server_ready', {
    port: config.port,
    host: config.host,
    env: config.nodeEnv,
    contentVersion: CONTENT_VERSION,
    distPresent: existsSync(config.distDir),
    db: dbHealth() ? 'ok' : 'error',
    dbKind,
    dbPath: dbPath(),
    online: onlineCount(),
    allowedOrigins: config.allowedOrigins,
    node: process.version,
    pid: process.pid,
    startedAt: metrics.startedAt,
  });
});

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutdown', { signal, uptimeMs: Date.now() - metrics.startedAt });
  server.close(() => {
    void stopBus().finally(() => {
      closeDb();
      process.exit(0);
    });
  });
  setTimeout(() => process.exit(0), 3000).unref?.();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('unhandled_rejection', { message: reason instanceof Error ? reason.message : String(reason) });
});

process.on('uncaughtException', (err) => {
  logger.error('uncaught_exception', { message: err.message, stack: err.stack?.split('\n').slice(0, 8).join(' | ') });
  shutdown('uncaughtException');
});
