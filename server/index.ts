/** Authoritative game server: HTTP API + static build + WebSocket hub. */
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { makeRouter, serveStatic } from './http.ts';
import { routes } from './routes.ts';
import { attachHub, onlineCount } from './hub.ts';
import { ensureWorldBoss } from './game/worldboss.ts';
import { sweepArenas } from './game/arena.ts';
import { ensureFactionWars, sweepFactionWars } from './game/factionwar.ts';
import { WORLD_BOSSES } from './content/enemies.ts';
import { CONTENT_VERSION } from './content/index.ts';
import { purgeExpiredSessions } from './auth.ts';
import { closeDb, dbHealth, metaSet } from './db.ts';
import { config, configWarnings } from './config.ts';
import { logger, metrics, setLogLevel } from './logger.ts';

setLogLevel(config.logLevel);
metaSet('content_version', CONTENT_VERSION);
for (const wb of WORLD_BOSSES) ensureWorldBoss(wb);
ensureFactionWars();

const handleApi = makeRouter(routes);

const server = createServer(async (req, res) => {
  try {
    const handled = await handleApi(req, res);
    if (handled) return;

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

attachHub(server);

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

server.listen(config.port, config.host, () => {
  for (const warning of configWarnings(config)) logger.warn('config_warning', { message: warning });
  logger.info('server_ready', {
    port: config.port,
    host: config.host,
    env: config.nodeEnv,
    contentVersion: CONTENT_VERSION,
    distPresent: existsSync(config.distDir),
    db: dbHealth() ? 'ok' : 'error',
    dbPath: config.dbPath,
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
    closeDb();
    process.exit(0);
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
