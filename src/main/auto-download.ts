import type { LogLevel } from '../core/types';

export interface AutoDownloadDeps {
  /** Whether the pending list currently has anything to download. */
  hasPending(): boolean;
  /** Consume the current pending list and start a background batch. */
  submit(): void;
  log(level: LogLevel, message: string): void;
}

function formatInterval(ms: number): string {
  const seconds = ms / 1000;
  return Number.isInteger(seconds) ? `${seconds} 秒` : `${Number(seconds.toFixed(2))} 秒`;
}

/**
 * Timed "扫货" scanner. Once enabled it scans the pending list at a fixed interval:
 * non-empty → submit everything and clear it; empty → skip. The next scan is always
 * scheduled from the moment the current scan finishes, so an empty scan restarts the
 * full interval rather than triggering right after a new link arrives.
 */
export class AutoDownloadScheduler {
  private enabled = false;
  private intervalMs = 5000;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: AutoDownloadDeps) {}

  configure(enabled: boolean, intervalMs: number): void {
    const safeInterval = Number.isFinite(intervalMs)
      ? Math.min(300000, Math.max(1000, Math.round(intervalMs)))
      : 5000;
    const wasEnabled = this.enabled;
    const previousInterval = this.intervalMs;
    this.enabled = enabled;
    this.intervalMs = safeInterval;

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!enabled) {
      if (wasEnabled) this.deps.log('info', '自动下载（扫货）已关闭。');
      return;
    }
    if (!wasEnabled) {
      this.deps.log('info', `自动下载（扫货）已开启（每 ${formatInterval(safeInterval)}扫货一次）。`);
    } else if (previousInterval !== safeInterval) {
      this.deps.log('info', `自动下载轮询间隔已调整为 ${formatInterval(safeInterval)}（从当前时刻重新计时）。`);
    }
    this.schedule();
  }

  getState(): { enabled: boolean; intervalMs: number } {
    return { enabled: this.enabled, intervalMs: this.intervalMs };
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.enabled = false;
  }

  private schedule(): void {
    this.timer = setTimeout(() => this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  private tick(): void {
    this.timer = null;
    if (!this.enabled) return;
    try {
      if (this.deps.hasPending()) this.deps.submit();
    } catch (err) {
      this.deps.log('warn', `自动下载（扫货）失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // Always count the next full interval from this scan, including empty scans.
      if (this.enabled && this.timer === null) this.schedule();
    }
  }
}
