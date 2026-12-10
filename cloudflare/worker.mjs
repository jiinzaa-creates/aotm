/**
 * Cloudflare Worker that fronts the game server, which runs as a Container.
 *
 * The Worker is only a doorman: every request and every WebSocket upgrade goes to
 * one named Durable Object, `world`, which owns exactly one container. A single
 * instance is what a persistent world needs — the in-memory hub, the timers and
 * the sockets must all be the same process.
 *
 * Everything the container needs arrives through `envVars`, because a container
 * has no access to the Worker's environment by itself. `DATABASE_URL` is a secret
 * (`wrangler secret put DATABASE_URL`); the rest are plain `vars` in
 * `wrangler.jsonc`.
 */
import { Container } from '@cloudflare/containers';

export class GameServer extends Container {
  /** The server listens here (`PORT` in the image's Dockerfile is 8787). */
  defaultPort = 8787;
  /**
   * Keep the world alive between sessions. A shorter value saves money and stops
   * the in-process timers (world bosses, arenas, events) so the world freezes
   * until the next request. Thirty minutes is a compromise for one small world.
   */
  sleepAfter = '30m';
  /** The server must reach Postgres, so outbound traffic is allowed. */
  enableInternet = true;

  constructor(ctx, env) {
    super(ctx, env);
    this.envVars = {
      NODE_ENV: 'production',
      LOG_LEVEL: env.LOG_LEVEL ?? 'info',
      DATABASE_URL: env.DATABASE_URL ?? '',
      GIT_COMMIT: env.GIT_COMMIT ?? '',
      // A client on another site (GitHub Pages) with a cross-site session cookie.
      CROSS_SITE_ORIGINS: env.CROSS_SITE_ORIGINS ?? '',
      SESSION_COOKIE_SAMESITE: env.SESSION_COOKIE_SAMESITE ?? 'lax',
      // The Worker's own host name, so a same-origin POST behind the proxy is allowed.
      ALLOWED_ORIGINS: env.ALLOWED_ORIGINS ?? '',
      METRICS_TOKEN: env.METRICS_TOKEN ?? '',
    };
  }
}

export default {
  async fetch(request, env) {
    const id = env.GAME_SERVER.idFromName('world');
    return env.GAME_SERVER.get(id).fetch(request);
  },
};
