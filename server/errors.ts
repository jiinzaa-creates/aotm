/**
 * Application error framework.
 *
 * `AppError` is the single error type that may cross the HTTP boundary: it
 * carries an HTTP status, a stable machine-readable code and optional details.
 * Anything else that escapes a handler is treated as an internal fault and is
 * reported generically, with the real message going only to the server log.
 */
import type { ApiErrorBody } from '../shared/api.ts';

export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;
  /** Whether the message is safe to show to the caller. */
  expose: boolean;

  constructor(status: number, message: string, code = 'error', details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = status < 500;
  }
}

/** The historical name used across the game modules; kept as the concrete class. */
export class HttpError extends AppError {
  constructor(status: number, message: string, code = 'error', details?: unknown) {
    super(status, message, code, details);
    this.name = 'HttpError';
  }
}

export class BadRequestError extends HttpError {
  constructor(message: string, code = 'bad_input', details?: unknown) {
    super(400, message, code, details);
    this.name = 'BadRequestError';
  }
}

/** The session is expired, revoked or absent; the reload is the way back to sign-in. */
export const SESSION_ENDED_MESSAGE = 'Your session has ended. Reload the page to sign in again.';

export class UnauthorizedError extends HttpError {
  constructor(message = SESSION_ENDED_MESSAGE, code = 'unauthenticated') {
    super(401, message, code);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends HttpError {
  constructor(message = 'Forbidden.', code = 'forbidden') {
    super(403, message, code);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends HttpError {
  constructor(message = 'Not found.', code = 'not_found') {
    super(404, message, code);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends HttpError {
  constructor(message: string, code = 'conflict') {
    super(409, message, code);
    this.name = 'ConflictError';
  }
}

export class RateLimitError extends HttpError {
  retryAfterSec: number;
  constructor(message: string, retryAfterSec: number) {
    super(429, message, 'rate_limited');
    this.name = 'RateLimitError';
    this.retryAfterSec = retryAfterSec;
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export class ValidationError extends HttpError {
  issues: ValidationIssue[];
  constructor(issues: ValidationIssue[]) {
    const summary = issues.length === 1 ? issues[0]!.message : 'Request body is invalid.';
    super(400, summary, 'invalid_input', { issues });
    this.name = 'ValidationError';
    this.issues = issues;
  }
}

/** The only shape an error may take on the wire. */
export function errorPayload(err: unknown, requestId?: string): ApiErrorBody {
  const base = requestId ? { requestId } : {};
  if (isAppError(err)) {
    const error: ApiErrorBody['error'] = {
      message: err.expose ? err.message : 'Internal server error.',
      code: err.code,
      ...base,
    };
    if (err.details !== undefined && err.expose) error.details = err.details;
    return { error };
  }
  return { error: { message: 'Internal server error.', code: 'internal', ...base } };
}
