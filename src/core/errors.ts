// Error helpers. Every network/download failure should be normalised into one of these
// so retry logic can distinguish transient problems from permanent ones.

export interface AppErrorOptions {
  retryable?: boolean;
  status?: number;
  code?: string;
  cause?: unknown;
}

export class AppError extends Error {
  readonly retryable: boolean;
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, options: AppErrorOptions = {}) {
    super(message);
    this.name = new.target.name;
    this.retryable = options.retryable ?? false;
    this.status = options.status;
    this.code = options.code;
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export class PermanentError extends AppError {
  constructor(message: string, status?: number, cause?: unknown) {
    super(message, { retryable: false, status, cause });
  }
}

export class RetryableError extends AppError {
  constructor(message: string, status?: number, cause?: unknown) {
    super(message, { retryable: true, status, cause });
  }
}

/** Raised when a tweet contains no downloadable media (or only GIFs). */
export class NoMediaError extends PermanentError {}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

// ---------------------------------------------------------------------------
// HTTP classification
// ---------------------------------------------------------------------------

const RETRYABLE_HTTP = new Set([408, 425, 429]);

/** 408/425/429 and all 5xx are considered transient; other 4xx are permanent. */
export function classifyHttpStatus(status: number): 'retryable' | 'permanent' {
  if (RETRYABLE_HTTP.has(status)) return 'retryable';
  if (status >= 500 && status <= 599) return 'retryable';
  return 'permanent';
}

export function httpError(status: number, statusText?: string): AppError {
  const label = statusText && statusText.trim() ? `${status} ${statusText.trim()}` : String(status);
  const message = `HTTP ${label}`;
  if (classifyHttpStatus(status) === 'retryable') {
    return new RetryableError(message, status);
  }
  return new PermanentError(message, status);
}

// ---------------------------------------------------------------------------
// Low level error classification (fetch, streams, fs)
// ---------------------------------------------------------------------------

const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EADDRNOTAVAIL',
  'ESOCKETTIMEDOUT',
  'ERR_STREAM_PREMATURE_CLOSE',
]);

const PERMANENT_CODES = new Set([
  'EACCES',
  'EPERM',
  'ENOSPC',
  'EROFS',
  'ENOENT',
  'EISDIR',
  'ENOTDIR',
  'EINVAL',
  'ENAMETOOLONG',
  'ERR_INVALID_URL',
  'ERR_FS_FILE_TOO_LARGE',
  'ERR_INVALID_ARG_TYPE',
  'ERR_INVALID_ARG_VALUE',
]);

interface ErrorLike {
  name?: unknown;
  code?: unknown;
  message?: unknown;
  cause?: unknown;
}

function readCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const code = (err as ErrorLike).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Decide whether an arbitrary thrown value is worth retrying.
 * - Our own AppError carries an explicit flag.
 * - Abort/Timeout -> retryable.
 * - Node network error codes / undici UND_ERR_* -> retryable.
 * - Filesystem/permission/URL errors -> permanent.
 * - TypeError("fetch failed") (and its `cause`) -> retryable.
 * - Anything unknown -> permanent (never loop forever on a logic bug).
 */
export function isRetryableError(err: unknown): boolean {
  if (err instanceof AppError) return err.retryable;
  if (!err || typeof err !== 'object') return false;
  const e = err as ErrorLike;
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return true;

  const code = readCode(err);
  if (code) {
    if (PERMANENT_CODES.has(code)) return false;
    if (RETRYABLE_CODES.has(code) || code.startsWith('UND_ERR_')) return true;
  }

  if (e.cause && e.cause !== err) {
    if (isRetryableError(e.cause)) return true;
    const causeCode = readCode(e.cause);
    if (causeCode && (PERMANENT_CODES.has(causeCode))) return false;
  }

  const name = typeof e.name === 'string' ? e.name : '';
  const message = typeof e.message === 'string' ? e.message : '';
  if (name === 'TypeError' && /fetch failed|network|socket|timeout|terminated/i.test(message)) return true;
  if (name === 'FetchError') return true;
  if (/socket hang up|ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|network error|timed? ?out|connection (reset|closed|aborted)/i.test(message)) {
    return true;
  }
  return false;
}

/** Human friendly description for common network error shapes. */
function describeNetworkError(err: unknown): string {
  if (err instanceof Error) {
    const e = err as Error & { code?: string; cause?: { code?: string; message?: string } };
    const code = e.code ?? e.cause?.code;
    if (e.name === 'AbortError' || e.name === 'TimeoutError') return '请求超时或已中止';
    if (code) return `网络错误（${code}）`;
    if (/fetch failed/i.test(e.message)) {
      const causeMsg = e.cause?.message;
      return causeMsg ? `网络错误（${causeMsg}）` : '网络错误（fetch failed）';
    }
    return e.message || e.name;
  }
  return errorMessage(err);
}

/**
 * Convert any thrown value into an AppError preserving retry semantics and
 * producing a readable message (Chinese for network failures).
 */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (isRetryableError(err)) {
    return new RetryableError(describeNetworkError(err), undefined, err);
  }
  if (err instanceof Error) return new PermanentError(err.message || err.name, undefined, err);
  return new PermanentError(errorMessage(err), undefined, err);
}
