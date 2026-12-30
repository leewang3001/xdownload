import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoDownloadScheduler } from '../src/main/auto-download';
import type { LogLevel } from '../src/core/types';

interface MockDeps {
  pending: boolean;
  submits: number;
  logs: Array<{ level: LogLevel; message: string }>;
}

function makeHarness() {
  const deps: MockDeps = { pending: false, submits: 0, logs: [] };
  const scheduler = new AutoDownloadScheduler({
    hasPending: () => deps.pending,
    submit: () => {
      deps.submits += 1;
    },
    log: (level, message) => {
      deps.logs.push({ level, message });
    },
  });
  return { deps, scheduler };
}

describe('AutoDownloadScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing while disabled', () => {
    const { deps, scheduler } = makeHarness();
    deps.pending = true;
    scheduler.configure(false, 5000);
    vi.advanceTimersByTime(30000);
    expect(deps.submits).toBe(0);
    expect(deps.logs).toEqual([]);
    scheduler.dispose();
  });

  it('submits after the configured interval once enabled', () => {
    const { deps, scheduler } = makeHarness();
    deps.pending = true;
    scheduler.configure(true, 5000);
    expect(scheduler.getState()).toEqual({ enabled: true, intervalMs: 5000 });
    expect(deps.logs.map((l) => l.message)).toContain('自动下载（扫货）已开启（每 5 秒扫货一次）。');
    vi.advanceTimersByTime(4999);
    expect(deps.submits).toBe(0);
    vi.advanceTimersByTime(1);
    expect(deps.submits).toBe(1);
    scheduler.dispose();
  });

  it('is silent on an empty sweep and restarts the full interval from that scan', () => {
    const { deps, scheduler } = makeHarness();
    deps.pending = false;
    scheduler.configure(true, 5000);

    vi.advanceTimersByTime(5000); // empty sweep → skip, no log, full interval restarts
    expect(deps.submits).toBe(0);
    expect(deps.logs.filter((l) => l.level === 'warn')).toEqual([]);

    deps.pending = true; // new link arrives right after the empty sweep
    vi.advanceTimersByTime(4999);
    expect(deps.submits).toBe(0);
    vi.advanceTimersByTime(1);
    expect(deps.submits).toBe(1);
    scheduler.dispose();
  });

  it('keeps sweeping every interval after a submit', () => {
    const { deps, scheduler } = makeHarness();
    deps.pending = true;
    scheduler.configure(true, 1000);
    vi.advanceTimersByTime(3000);
    expect(deps.submits).toBe(3);
    scheduler.dispose();
  });

  it('restarts the timer from now when the interval changes', () => {
    const { deps, scheduler } = makeHarness();
    deps.pending = true;
    scheduler.configure(true, 5000);
    vi.advanceTimersByTime(3000);

    scheduler.configure(true, 12000);
    expect(deps.logs.map((l) => l.message)).toContain('自动下载轮询间隔已调整为 12 秒（从当前时刻重新计时）。');
    vi.advanceTimersByTime(2000); // the old 5s timer must have been cancelled
    expect(deps.submits).toBe(0);
    vi.advanceTimersByTime(9999);
    expect(deps.submits).toBe(0);
    vi.advanceTimersByTime(1);
    expect(deps.submits).toBe(1);
    scheduler.dispose();
  });

  it('stops when disabled and restarts from a fresh interval when re-enabled', () => {
    const { deps, scheduler } = makeHarness();
    deps.pending = true;
    scheduler.configure(true, 5000);
    vi.advanceTimersByTime(2000);

    scheduler.configure(false, 5000);
    expect(deps.logs.map((l) => l.message)).toContain('自动下载（扫货）已关闭。');
    vi.advanceTimersByTime(20000);
    expect(deps.submits).toBe(0);

    scheduler.configure(true, 5000);
    vi.advanceTimersByTime(4999);
    expect(deps.submits).toBe(0);
    vi.advanceTimersByTime(1);
    expect(deps.submits).toBe(1);
    scheduler.dispose();
  });

  it('clamps the interval to 1000–300000 ms and falls back to 5000 ms for non-finite input', () => {
    const { deps, scheduler } = makeHarness();
    deps.pending = true;
    scheduler.configure(true, 10);
    expect(scheduler.getState().intervalMs).toBe(1000);
    vi.advanceTimersByTime(999);
    expect(deps.submits).toBe(0);
    vi.advanceTimersByTime(1);
    expect(deps.submits).toBe(1);

    scheduler.configure(true, 9999999);
    expect(scheduler.getState().intervalMs).toBe(300000);
    scheduler.configure(true, Number.NaN);
    expect(scheduler.getState().intervalMs).toBe(5000);
    scheduler.dispose();
  });

  it('stops scanning after dispose', () => {
    const { deps, scheduler } = makeHarness();
    deps.pending = true;
    scheduler.configure(true, 1000);
    vi.advanceTimersByTime(500);
    scheduler.dispose();
    expect(scheduler.getState().enabled).toBe(false);
    vi.advanceTimersByTime(10000);
    expect(deps.submits).toBe(0);
  });

  it('logs an error and keeps polling when a sweep throws', () => {
    const logs: Array<{ level: LogLevel; message: string }> = [];
    let shouldThrow = true;
    let submits = 0;
    const scheduler = new AutoDownloadScheduler({
      hasPending: () => {
        if (shouldThrow) throw new Error('boom');
        return true;
      },
      submit: () => {
        submits += 1;
      },
      log: (level, message) => logs.push({ level, message }),
    });
    scheduler.configure(true, 1000);
    vi.advanceTimersByTime(1000);
    expect(logs.map((l) => l.message)).toContain('自动下载（扫货）失败：boom');
    shouldThrow = false;
    expect(scheduler.getState().enabled).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(submits).toBe(1);
    scheduler.dispose();
  });
});
