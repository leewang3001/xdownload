import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { FailureEntry, PendingItem, Settings } from '../core/types';
import { isPendingItem } from '../core/pending';
import { defaultSettings, sanitizeSettings } from '../core/settings';

/** Persists settings, pending list, failure list and login source in the app data directory. */
export class Store {
  readonly dataDir: string;
  private readonly settingsPath: string;
  private readonly pendingPath: string;
  private readonly failuresPath: string;
  private readonly loginPath: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.settingsPath = join(dataDir, 'settings.json');
    this.pendingPath = join(dataDir, 'pending.json');
    this.failuresPath = join(dataDir, 'failures.json');
    this.loginPath = join(dataDir, 'login.json');
  }

  private readJson(path: string): unknown {
    try {
      if (!existsSync(path)) return undefined;
      const text = readFileSync(path, 'utf8');
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  private writeJsonAtomic(path: string, value: unknown): void {
    try {
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
      renameSync(tmp, path);
    } catch (err) {
      try {
        rmSync(`${path}.tmp`, { force: true });
      } catch {
        /* ignore */
      }
      throw err;
    }
  }

  loadSettings(homedir: string): Settings {
    const base = defaultSettings(homedir);
    const raw = this.readJson(this.settingsPath);
    return sanitizeSettings(raw, base);
  }

  saveSettings(settings: Settings): void {
    this.writeJsonAtomic(this.settingsPath, settings);
  }

  loadPending(): PendingItem[] {
    const raw = this.readJson(this.pendingPath);
    if (!Array.isArray(raw)) return [];
    return raw.filter(isPendingItem);
  }

  savePending(pending: PendingItem[]): void {
    try {
      this.writeJsonAtomic(this.pendingPath, pending);
    } catch {
      /* persistence must never crash the app */
    }
  }

  loadFailures(): FailureEntry[] {
    const raw = this.readJson(this.failuresPath);
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (f): f is FailureEntry =>
        Boolean(f) && typeof f === 'object' && typeof (f as FailureEntry).id === 'string' && typeof (f as FailureEntry).reason === 'string',
    );
  }

  saveFailures(failures: FailureEntry[]): void {
    try {
      this.writeJsonAtomic(this.failuresPath, failures);
    } catch {
      /* ignore */
    }
  }

  loadLoginSource(): 'session' | 'imported' | null {
    const raw = this.readJson(this.loginPath);
    if (raw && typeof raw === 'object' && ((raw as { source?: unknown }).source === 'session' || (raw as { source?: unknown }).source === 'imported')) {
      return (raw as { source: 'session' | 'imported' }).source;
    }
    return null;
  }

  saveLoginSource(source: 'session' | 'imported' | null): void {
    try {
      this.writeJsonAtomic(this.loginPath, { source });
    } catch {
      /* ignore */
    }
  }
}
