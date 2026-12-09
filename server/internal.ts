/**
 * Internal API authentication.
 *
 * The gateway process calls back into the game process to register presence and
 * forward client frames. Those endpoints skip the browser session (the gateway
 * has none) and require a shared secret instead. The secret never travels to a
 * browser, and a missing secret disables the endpoints rather than opening them.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';
import { HttpError, type Ctx } from './http.ts';

function sameSecret(expected: string, supplied: string): boolean {
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(supplied).digest();
  return timingSafeEqual(a, b);
}

export function requireInternal(ctx: Ctx): void {
  const token = config.internalToken;
  if (!token) throw new HttpError(503, 'The internal API is not configured.', 'internal_disabled');
  const header = String(ctx.req.headers.authorization ?? '');
  const supplied = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  if (!sameSecret(token, supplied)) {
    throw new HttpError(401, 'Invalid internal token.', 'internal_unauthorized');
  }
}
