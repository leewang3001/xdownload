import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { redactSecrets } from '../core/redact';
import type { LogEntry, LogLevel } from '../core/types';

const MAX_ENTRIES = 300;

/**
 * In-memory + file logger. Every message passes through redactSecrets before being stored
 * or written, so cookies / tokens never reach the UI, the log file or stdout.
 */
export class Logger {
  private entries: LogEntry[] = [];
  private seq = 0;
  private ready: Promise<void>;

  constructor(
    private readonly logPath: string,
    private readonly onChange?: () => void,
  ) {
    this.ready = mkdir(dirname(logPath), { recursive: true })
      .then(() => undefined)
      .catch(() => undefined);
  }

  getLogPath(): string {
    return this.logPath;
  }

  getEntries(): LogEntry[] {
    return this.entries.slice();
  }

  log(level: LogLevel, message: string): void {
    const safe = redactSecrets(String(message ?? ''));
    const entry: LogEntry = { id: ++this.seq, at: Date.now(), level, message: safe };
    this.entries.push(entry);
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(this.entries.length - MAX_ENTRIES);
    }
    this.onChange?.();
    const line = `[${new Date(entry.at).toISOString()}] [${level.toUpperCase()}] ${safe.replace(/\r?\n/g, ' ')}\n`;
    void this.ready.then(() => appendFile(this.logPath, line, 'utf8')).catch(() => undefined);
  }
}
