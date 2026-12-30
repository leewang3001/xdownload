import { describe, expect, it } from 'vitest';
import { ConcurrencyLimiter } from '../src/core/queue';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function drain(limiter: ConcurrencyLimiter, expected: number): Promise<void> {
  const started = Date.now();
  while (limiter.activeCount > 0 || limiter.pendingCount > 0) {
    if (Date.now() - started > 5000) throw new Error(`limiter did not drain (active=${limiter.activeCount}, pending=${limiter.pendingCount}, expected=${expected})`);
    await sleep(5);
  }
}

describe('ConcurrencyLimiter', () => {
  it('never exceeds the configured limit and runs everything', async () => {
    const limiter = new ConcurrencyLimiter(3);
    let active = 0;
    let maxActive = 0;
    const order: number[] = [];
    const tasks = Array.from({ length: 20 }, (_, i) =>
      limiter.run(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        order.push(i);
        await sleep(5);
        active -= 1;
        return i;
      }),
    );
    const results = await Promise.all(tasks);
    expect(results).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(maxActive).toBe(3);
    expect(order).toEqual(Array.from({ length: 20 }, (_, i) => i)); // FIFO
    expect(limiter.activeCount).toBe(0);
    expect(limiter.pendingCount).toBe(0);
  });

  it('starts tasks synchronously up to the limit', async () => {
    const limiter = new ConcurrencyLimiter(2);
    let started = 0;
    const releases: Array<() => void> = [];
    const make = () =>
      limiter.run(
        () =>
          new Promise<void>((resolve) => {
            started += 1;
            releases.push(resolve);
          }),
      );
    const p = [make(), make(), make(), make()];
    expect(started).toBe(2);
    expect(limiter.activeCount).toBe(2);
    expect(limiter.pendingCount).toBe(2);
    releases.shift()!();
    await sleep(0);
    expect(started).toBe(3);
    expect(limiter.pendingCount).toBe(1);
    while (releases.length) {
      releases.shift()!();
      await sleep(0);
    }
    await Promise.all(p);
    expect(limiter.activeCount).toBe(0);
  });

  it('propagates rejections without stalling the queue', async () => {
    const limiter = new ConcurrencyLimiter(1);
    const results: string[] = [];
    const p1 = limiter.run(async () => {
      throw new Error('boom');
    });
    const p2 = limiter.run(async () => 'next');
    await expect(p1).rejects.toThrow('boom');
    await expect(p2).resolves.toBe('next');
    expect(results).toEqual([]);
    expect(limiter.activeCount).toBe(0);
  });

  it('handles synchronous throws inside a task', async () => {
    const limiter = new ConcurrencyLimiter(1);
    const p = limiter.run(() => {
      throw new Error('sync boom');
    });
    await expect(p).rejects.toThrow('sync boom');
    await expect(limiter.run(async () => 7)).resolves.toBe(7);
  });

  it('setLimit raises capacity and drains pending work', async () => {
    const limiter = new ConcurrencyLimiter(1);
    let active = 0;
    let maxActive = 0;
    const tasks = Array.from({ length: 8 }, () =>
      limiter.run(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await sleep(10);
        active -= 1;
      }),
    );
    await sleep(1);
    expect(limiter.activeCount).toBe(1);
    limiter.setLimit(4);
    await Promise.all(tasks);
    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(limiter.currentLimit).toBe(4);
  });

  it('setLimit lowers the cap: running tasks finish, pending wait until below the new cap', async () => {
    const limiter = new ConcurrencyLimiter(3);
    let active = 0;
    let maxActiveAfterLowering = 0;
    let lowered = false;
    const tasks = Array.from({ length: 9 }, () =>
      limiter.run(async () => {
        active += 1;
        if (lowered) maxActiveAfterLowering = Math.max(maxActiveAfterLowering, active);
        await sleep(15);
        active -= 1;
        if (!lowered) {
          lowered = true;
          limiter.setLimit(1);
        }
      }),
    );
    await Promise.all(tasks);
    expect(maxActiveAfterLowering).toBeLessThanOrEqual(2);
    expect(limiter.currentLimit).toBe(1);
    await drain(limiter, 9);
  });

  it('clamps invalid limits to at least 1', () => {
    const a = new ConcurrencyLimiter(0);
    expect(a.currentLimit).toBe(1);
    const b = new ConcurrencyLimiter(Number.NaN);
    expect(b.currentLimit).toBe(1);
    b.setLimit(-5);
    expect(b.currentLimit).toBe(1);
  });
});
