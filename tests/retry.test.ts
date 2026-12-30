import { describe, expect, it } from 'vitest';
import {
  AppError,
  NoMediaError,
  PermanentError,
  RetryableError,
  classifyHttpStatus,
  errorMessage,
  httpError,
  isRetryableError,
  toAppError,
} from '../src/core/errors';
import { computeBackoffDelay, withRetry } from '../src/core/retry';

describe('classifyHttpStatus', () => {
  it('treats 404/400/401/403 as permanent and 408/429/5xx as retryable', () => {
    expect(classifyHttpStatus(404)).toBe('permanent');
    expect(classifyHttpStatus(400)).toBe('permanent');
    expect(classifyHttpStatus(401)).toBe('permanent');
    expect(classifyHttpStatus(403)).toBe('permanent');
    expect(classifyHttpStatus(410)).toBe('permanent');
    expect(classifyHttpStatus(408)).toBe('retryable');
    expect(classifyHttpStatus(425)).toBe('retryable');
    expect(classifyHttpStatus(429)).toBe('retryable');
    expect(classifyHttpStatus(500)).toBe('retryable');
    expect(classifyHttpStatus(502)).toBe('retryable');
    expect(classifyHttpStatus(503)).toBe('retryable');
    expect(classifyHttpStatus(504)).toBe('retryable');
  });

  it('httpError produces an AppError with the right retryability and message', () => {
    const e404 = httpError(404, 'Not Found');
    expect(e404).toBeInstanceOf(AppError);
    expect(e404.retryable).toBe(false);
    expect(e404.status).toBe(404);
    expect(e404.message).toContain('404');
    expect(httpError(503, 'Service Unavailable').retryable).toBe(true);
    expect(httpError(429).message).toContain('429');
  });
});

describe('isRetryableError', () => {
  it('honours explicit AppError flags and classes', () => {
    expect(isRetryableError(new RetryableError('boom'))).toBe(true);
    expect(isRetryableError(new PermanentError('nope'))).toBe(false);
    expect(isRetryableError(new NoMediaError('none'))).toBe(false);
    expect(isRetryableError(new AppError('x', { retryable: true }))).toBe(true);
  });

  it('treats 404/invalid-argument/permission errors as permanent', () => {
    expect(isRetryableError(httpError(404, 'Not Found'))).toBe(false);
    expect(isRetryableError(Object.assign(new Error('bad url'), { code: 'ERR_INVALID_URL' }))).toBe(false);
    expect(isRetryableError(Object.assign(new Error('denied'), { code: 'EACCES' }))).toBe(false);
    expect(isRetryableError(Object.assign(new Error('disk full'), { code: 'ENOSPC' }))).toBe(false);
  });

  it('treats transient network errors as retryable', () => {
    expect(isRetryableError(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isRetryableError(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))).toBe(true);
    expect(isRetryableError(Object.assign(new Error('dns'), { code: 'EAI_AGAIN' }))).toBe(true);
    expect(isRetryableError(Object.assign(new Error('undici'), { code: 'UND_ERR_SOCKET' }))).toBe(true);
    expect(isRetryableError(new TypeError('fetch failed'))).toBe(true);
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(isRetryableError(abort)).toBe(true);
    const timeout = new Error('timed out');
    timeout.name = 'TimeoutError';
    expect(isRetryableError(timeout)).toBe(true);
  });

  it('unknown errors are not retried', () => {
    expect(isRetryableError(new Error('something weird'))).toBe(false);
    expect(isRetryableError('a string')).toBe(false);
    expect(isRetryableError(null)).toBe(false);
  });
});

describe('toAppError / errorMessage', () => {
  it('wraps plain errors and keeps AppErrors', () => {
    const app = new PermanentError('keep me');
    expect(toAppError(app)).toBe(app);
    const wrapped = toAppError(Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    expect(wrapped.retryable).toBe(true);
    expect(wrapped.message).toContain('网络');
    expect(errorMessage(app)).toBe('keep me');
    expect(errorMessage('oops')).toBe('oops');
  });
});

describe('computeBackoffDelay', () => {
  it('doubles the base delay with jitter', () => {
    const noJitter = { random: () => 0 };
    expect(computeBackoffDelay(1, noJitter)).toBe(1000);
    expect(computeBackoffDelay(2, noJitter)).toBe(2000);
    expect(computeBackoffDelay(3, noJitter)).toBe(4000);
    expect(computeBackoffDelay(4, noJitter)).toBe(8000);
  });

  it('adds up to jitterRatio of the base as jitter', () => {
    expect(computeBackoffDelay(1, { random: () => 1 })).toBe(1250);
    expect(computeBackoffDelay(2, { random: () => 1 })).toBe(2500);
    expect(computeBackoffDelay(1, { baseDelayMs: 500, jitterRatio: 0.5, random: () => 0.5 })).toBe(625);
  });

  it('caps at maxDelayMs', () => {
    expect(computeBackoffDelay(10, { random: () => 0, maxDelayMs: 5000 })).toBe(5000);
  });
});

describe('withRetry', () => {
  const fast = { sleep: async () => {}, random: () => 0 };

  it('returns on first success', async () => {
    let calls = 0;
    const result = await withRetry(async () => {
      calls += 1;
      return 'ok';
    }, fast);
    expect(result).toBe('ok');
    expect(calls).toBe(1);
  });

  it('retries retryable errors 3 times with 1s/2s/4s (+jitter) and then fails', async () => {
    const delays: number[] = [];
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls += 1;
          throw new RetryableError(`fail ${calls}`);
        },
        {
          ...fast,
          onRetry: (info) => delays.push(info.delayMs),
        },
      ),
    ).rejects.toThrowError('fail 4');
    expect(calls).toBe(4); // 1 initial + 3 retries
    expect(delays).toEqual([1000, 2000, 4000]);
  });

  it('succeeds after transient failures', async () => {
    let calls = 0;
    const value = await withRetry(async () => {
      calls += 1;
      if (calls < 3) throw new RetryableError('transient');
      return 42;
    }, fast);
    expect(value).toBe(42);
    expect(calls).toBe(3);
  });

  it('does not retry permanent errors (404 / invalid)', async () => {
    let calls = 0;
    await expect(
      withRetry(async () => {
        calls += 1;
        throw httpError(404, 'Not Found');
      }, fast),
    ).rejects.toThrowError(/404/);
    expect(calls).toBe(1);

    let calls2 = 0;
    await expect(
      withRetry(async () => {
        calls2 += 1;
        throw new PermanentError('invalid url');
      }, fast),
    ).rejects.toThrowError('invalid url');
    expect(calls2).toBe(1);
  });

  it('uses jittered delays', async () => {
    const delays: number[] = [];
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls += 1;
          throw new RetryableError('x');
        },
        { ...fast, random: () => 1, onRetry: (info) => delays.push(info.delayMs) },
      ),
    ).rejects.toThrow();
    expect(calls).toBe(4);
    expect(delays).toEqual([1250, 2500, 5000]);
  });

  it('respects a custom retries count', async () => {
    let calls = 0;
    await expect(
      withRetry(async () => {
        calls += 1;
        throw new RetryableError('x');
      }, { ...fast, retries: 1 }),
    ).rejects.toThrow();
    expect(calls).toBe(2);
  });
});
