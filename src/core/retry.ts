import { isRetryableError } from './errors';

export interface RetryOptions {
  /** Number of retries after the first attempt. Default 3. */
  retries?: number;
  /** First backoff delay in ms. Default 1000 (then 2000, 4000 ...). */
  baseDelayMs?: number;
  /** Cap for a single backoff delay. Default 30000. */
  maxDelayMs?: number;
  /** Added jitter as a fraction of the base delay: delay * jitterRatio * random(). Default 0.25. */
  jitterRatio?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  onRetry?: (info: { attempt: number; retry: number; delayMs: number; error: unknown }) => void;
}

export interface DelayOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  random?: () => number;
}

/** Exponential backoff with jitter. retryIndex is 1-based (1 => baseDelayMs). */
export function computeBackoffDelay(retryIndex: number, options: DelayOptions = {}): number {
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 30000;
  const jitterRatio = options.jitterRatio ?? 0.25;
  const random = options.random ?? Math.random;
  const base = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, retryIndex - 1));
  const jitter = Math.round(base * jitterRatio * Math.max(0, Math.min(1, random())));
  return base + jitter;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Run `fn` with retries. `fn` receives the 1-based attempt number.
 * Permanent errors (404, invalid URL, permission denied, ...) are thrown immediately.
 */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const retries = Math.max(0, options.retries ?? 3);
  const sleep = options.sleep ?? defaultSleep;
  const shouldRetry = options.shouldRetry ?? ((err: unknown) => isRetryableError(err));

  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      return await fn(attempt);
    } catch (err) {
      const canRetry = attempt <= retries && shouldRetry(err, attempt);
      if (!canRetry) throw err;
      const delayMs = computeBackoffDelay(attempt, {
        baseDelayMs: options.baseDelayMs,
        maxDelayMs: options.maxDelayMs,
        jitterRatio: options.jitterRatio,
        random: options.random,
      });
      options.onRetry?.({ attempt, retry: attempt, delayMs, error: err });
      await sleep(delayMs);
    }
  }
}
