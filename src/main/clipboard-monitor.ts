import { clipboard } from 'electron';
import { CLIPBOARD_MAX_BYTES, ClipboardWatcher } from '../core/clipboard';
import { errorMessage } from '../core/errors';
import type { LogLevel } from '../core/types';
import type { ExtractedTweet } from '../core/url';

/**
 * Polls the Windows clipboard on a timer. Only *new* clipboard contents are considered:
 * enabling the monitor takes the current clipboard as baseline, so whatever was copied before
 * switching it on is not downloaded by accident.
 *
 * Note: since Electron 45 the main-process `clipboard` module exposes the asynchronous
 * (web-style) Clipboard API — `readText()` returns a Promise, so every read is awaited.
 */
export class ClipboardMonitor {
  private readonly watcher = new ClipboardWatcher();
  private timer: NodeJS.Timeout | null = null;
  private enabled = false;
  private intervalMs = 100;
  private lastReadError: string | null = null;
  private ticking = false;

  constructor(
    private readonly onUrls: (tweets: ExtractedTweet[]) => void,
    private readonly log: (level: LogLevel, message: string) => void,
  ) {}

  getState(): { enabled: boolean; intervalMs: number } {
    return { enabled: this.enabled, intervalMs: this.intervalMs };
  }

  configure(enabled: boolean, intervalMs: number): void {
    const prevEnabled = this.enabled;
    const prevInterval = this.intervalMs;
    this.intervalMs = intervalMs;
    if (!enabled) {
      if (prevEnabled) this.disable();
      return;
    }
    if (!prevEnabled) {
      void this.enable();
      return;
    }
    if (prevInterval !== intervalMs) {
      // Restart only the timer; keep the watcher's last-seen text so nothing is re-added.
      this.startTimer();
      this.log('info', `剪贴板监听轮询间隔已调整为 ${intervalMs}ms`);
    }
  }

  private async readClipboard(): Promise<string> {
    try {
      const text = await clipboard.readText();
      this.lastReadError = null;
      return typeof text === 'string' ? text : '';
    } catch (err) {
      const message = errorMessage(err);
      if (message !== this.lastReadError) {
        this.lastReadError = message;
        this.log('warn', `读取剪贴板失败：${message}`);
      }
      return '';
    }
  }

  private async enable(): Promise<void> {
    this.enabled = true;
    // Take whatever is on the clipboard *now* as the baseline (async in Electron 45).
    const baseline = await this.readClipboard();
    if (!this.enabled) return; // switched off while the baseline was being read
    this.watcher.start(baseline);
    if (!this.enabled) return;
    this.startTimer();
    this.log('info', `剪贴板自动监听已开启（每 ${this.intervalMs}ms 轮询，超过 ${CLIPBOARD_MAX_BYTES / 1024}KB 的文本会被跳过）`);
  }

  private disable(): void {
    this.enabled = false;
    this.stopTimer();
    this.watcher.stop();
    this.log('info', '剪贴板自动监听已关闭');
  }

  private startTimer(): void {
    this.stopTimer();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    if (!this.enabled || this.ticking) return;
    this.ticking = true;
    try {
      const text = await this.readClipboard();
      if (!this.enabled || !text) return;
      const update = this.watcher.process(text);
      if (!update) return;
      if (update.skippedOversize) {
        this.log('warn', `剪贴板文本超过 ${CLIPBOARD_MAX_BYTES / 1024}KB（${update.byteLength} 字节），已跳过`);
        return;
      }
      if (update.urls.length > 0) {
        this.onUrls(update.urls);
      }
    } finally {
      this.ticking = false;
    }
  }

  dispose(): void {
    this.stopTimer();
    this.watcher.stop();
    this.enabled = false;
  }
}
