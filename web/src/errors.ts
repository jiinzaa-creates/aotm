/**
 * Player-facing words for a failed request.
 *
 * A server refusal has its own message. A timeout is different: the request
 * may already have applied, so the player must check before sending it again.
 * An unreachable server never answered, so the next step is the connection.
 *
 * The checks are structural so this module can be tested without the browser
 * build constants that `api.ts` reads.
 */
export const ACTION_TIMEOUT_COPY =
  'That took too long — it may already have happened. Check before trying again.';
export const ACTION_UNREACHABLE_COPY = 'Could not reach the server. Check your connection and try again.';
export const READ_TIMEOUT_COPY = 'The server took too long to answer. Try again.';

function serverMessage(err: unknown): string | null {
  if (!(err instanceof Error)) return null;
  const candidate = err as { status?: unknown; code?: unknown };
  if (typeof candidate.status === 'number' && typeof candidate.code === 'string') return err.message;
  return null;
}

function connectionFailure(err: unknown): 'timeout' | 'unreachable' | null {
  if (!(err instanceof Error) || err.name !== 'ConnectionError') return null;
  return (err as { kind?: unknown }).kind === 'timeout' ? 'timeout' : 'unreachable';
}

/** Copy for a failed change (spend, create, delete, save). */
export function actionErrorCopy(err: unknown, fallback: string): string {
  const server = serverMessage(err);
  if (server !== null) return server;
  const wire = connectionFailure(err);
  if (wire === 'timeout') return ACTION_TIMEOUT_COPY;
  if (wire === 'unreachable') return ACTION_UNREACHABLE_COPY;
  return fallback;
}

/** Copy for a failed read (load, list, export). */
export function readErrorCopy(err: unknown, fallback: string): string {
  const server = serverMessage(err);
  if (server !== null) return server;
  const wire = connectionFailure(err);
  if (wire === 'timeout') return READ_TIMEOUT_COPY;
  if (wire === 'unreachable') return ACTION_UNREACHABLE_COPY;
  return fallback;
}
