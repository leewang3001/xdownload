import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow, Notification, dialog, ipcMain, shell } from 'electron';
import { downloadMediaFile } from '../core/download';
import { DownloadEngine } from '../core/engine';
import { errorMessage } from '../core/errors';
import { buildHotkeySubmitNotice } from '../core/hotkey-notice';
import { FileNameAllocator } from '../core/naming';
import { ConcurrencyLimiter } from '../core/queue';
import { applySettingsPatch, formatHotkey, type SettingsPatch } from '../core/settings';
import { TweetResolver } from '../core/sources/resolver';
import type {
  AddResult,
  AppSnapshot,
  BatchSummary,
  LogLevel,
  OperationResult,
  Settings,
  SubmitOrigin,
  SubmitResult,
} from '../core/types';
import type { ExtractedTweet } from '../core/url';
import type { ChooseDirResult, ClearResult, SettingsUpdateResult } from '../shared/api';
import { AutoDownloadScheduler } from './auto-download';
import { ClipboardMonitor } from './clipboard-monitor';
import { HotkeyService } from './hotkey';
import { LoginService } from './login';
import { Logger } from './logger';
import { electronFetch } from './net';
import { Store } from './store';

export interface ServiceOptions {
  dataDir: string;
  homedir: string;
  version: string;
  isPackaged: boolean;
}

const SNAPSHOT_THROTTLE_MS = 100;

/** Wires the pure core engine to Electron: persistence, network, clipboard, hotkey, login and IPC. */
export class XDownloadService {
  private readonly store: Store;
  private readonly logger: Logger;
  private settings: Settings;
  private readonly parseLimiter: ConcurrencyLimiter;
  private readonly downloadLimiter: ConcurrencyLimiter;
  private readonly engine: DownloadEngine;
  private readonly login: LoginService;
  private readonly hotkey: HotkeyService;
  private readonly clipboardMonitor: ClipboardMonitor;
  private readonly autoDownload: AutoDownloadScheduler;
  private window: BrowserWindow | null = null;
  private snapshotTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(private readonly opts: ServiceOptions) {
    this.store = new Store(opts.dataDir);
    this.logger = new Logger(join(opts.dataDir, 'logs', 'xdownload.log'), () => this.scheduleSnapshot());
    this.settings = this.store.loadSettings(opts.homedir);
    this.log('info', `XDownload v${opts.version} 启动（数据目录：${opts.dataDir}）`);

    this.login = new LoginService(this.store, (level, message) => this.log(level, message));
    this.hotkey = new HotkeyService(
      () => {
        this.submitPending('hotkey');
      },
      (level, message) => this.log(level, message),
    );
    this.clipboardMonitor = new ClipboardMonitor(
      (tweets) => this.onClipboardUrls(tweets),
      (level, message) => this.log(level, message),
    );

    const resolver = new TweetResolver({
      fetch: electronFetch,
      getAuth: () => this.login.getAuth(),
      log: (level, message) => this.log(level, message),
    });
    const allocator = new FileNameAllocator((path) => existsSync(path));
    const downloader = {
      download: (
        input: { url: string; ext: string; baseName: string; fileId: string },
        hooks?: Parameters<typeof downloadMediaFile>[2],
      ) =>
        downloadMediaFile(
          { url: input.url, ext: input.ext, directory: this.settings.downloadDir, baseName: input.baseName, fileId: input.fileId },
          { fetch: electronFetch, allocator, log: (level, message) => this.log(level, message) },
          hooks,
        ),
    };

    this.parseLimiter = new ConcurrencyLimiter(this.settings.parseConcurrency);
    this.downloadLimiter = new ConcurrencyLimiter(this.settings.downloadConcurrency);
    this.engine = new DownloadEngine({
      resolver,
      downloader,
      parseLimiter: this.parseLimiter,
      downloadLimiter: this.downloadLimiter,
      initialPending: this.store.loadPending(),
      initialFailures: this.store.loadFailures(),
      log: (level, message) => this.log(level, message),
      onChange: () => this.scheduleSnapshot(),
      onPendingChange: (pending) => {
        this.store.savePending(pending);
        this.scheduleSnapshot();
      },
      onBatchComplete: (summary) => {
        this.store.saveFailures(this.engine.getFailures());
        this.notifyBatch(summary);
        this.scheduleSnapshot();
      },
      onNotice: () => this.scheduleSnapshot(),
    });

    this.autoDownload = new AutoDownloadScheduler({
      hasPending: () => this.engine.pendingCount() > 0,
      submit: () => {
        this.submitPending('auto');
      },
      log: (level, message) => this.log(level, message),
    });

    this.registerIpc();
  }

  async start(): Promise<void> {
    try {
      await mkdir(this.settings.downloadDir, { recursive: true });
    } catch (err) {
      this.log('warn', `无法创建下载目录 ${this.settings.downloadDir}：${errorMessage(err)}`);
    }
    if (this.settings.hotkey) this.hotkey.apply(this.settings.hotkey);
    else this.log('info', '全局快捷键设置为禁用。');
    this.clipboardMonitor.configure(this.settings.clipboardEnabled, this.settings.clipboardIntervalMs);
    this.autoDownload.configure(this.settings.autoDownloadEnabled, this.settings.autoDownloadIntervalMs);
    this.log(
      'info',
      `保存目录：${this.settings.downloadDir}；解析并发 ${this.settings.parseConcurrency}；下载并发 ${this.settings.downloadConcurrency}；快捷键 ${this.settings.hotkey ? formatHotkey(this.settings.hotkey) : '已禁用'}`,
    );
  }

  setWindow(win: BrowserWindow | null): void {
    this.window = win;
  }

  log(level: LogLevel, message: string): void {
    this.logger.log(level, message);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.snapshotTimer) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    try {
      this.autoDownload.dispose();
      this.hotkey.dispose();
      this.clipboardMonitor.dispose();
      this.login.dispose();
      this.store.savePending(this.engine.getPending());
      this.store.saveFailures(this.engine.getFailures());
      this.store.saveSettings(this.settings);
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------------
  // Snapshot / broadcast
  // -------------------------------------------------------------------------

  async getSnapshot(): Promise<AppSnapshot> {
    const login = await this.login.getState();
    return {
      version: this.opts.version,
      settings: { ...this.settings },
      pending: this.engine.getPending(),
      activeTasks: this.engine.activeTasks(),
      finishedTasks: this.engine.finishedTasks(30),
      batches: this.engine.getBatches(15),
      failures: this.engine.getFailures(),
      login,
      hotkey: this.hotkey.getState(),
      clipboard: this.clipboardMonitor.getState(),
      logs: this.logger.getEntries(),
      notice: this.engine.getNotice(),
      downloadDir: this.settings.downloadDir,
      lastSummary: this.engine.getLastSummary(),
      isPackaged: this.opts.isPackaged,
      dataDir: this.opts.dataDir,
    };
  }

  private scheduleSnapshot(): void {
    if (this.disposed || this.snapshotTimer) return;
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null;
      void this.broadcastSnapshot();
    }, SNAPSHOT_THROTTLE_MS);
  }

  private async broadcastSnapshot(): Promise<void> {
    const win = this.window;
    if (!win || win.isDestroyed()) return;
    try {
      const snapshot = await this.getSnapshot();
      if (!win.isDestroyed()) win.webContents.send('app:snapshot', snapshot);
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------------
  // Diagnostics helpers (used only by `--xdownload-e2e` self-test runs; not exposed over IPC)
  // -------------------------------------------------------------------------

  diagnosticsAddText(text: string, via: 'manual' | 'clipboard' = 'manual'): AddResult {
    return this.engine.addFromText(text, via);
  }

  diagnosticsSubmit(origin: SubmitOrigin = 'button'): SubmitResult {
    return this.engine.submitPending(origin);
  }

  diagnosticsUpdateSettings(patch: SettingsPatch): Promise<SettingsUpdateResult> {
    return this.updateSettings(patch);
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  private submitPending(origin: SubmitOrigin): SubmitResult {
    const result = this.engine.submitPending(origin);
    if (origin === 'hotkey') this.notifyHotkeySubmit(result);
    return result;
  }

  private notifyHotkeySubmit(result: SubmitResult): void {
    const notice = buildHotkeySubmitNotice(result);
    this.log(notice.level, `系统通知：${notice.body}`);
    try {
      if (!Notification.isSupported()) {
        this.log('info', '当前系统不支持桌面通知，已在应用内提示。');
        return;
      }
      const notification = new Notification({ title: notice.title, body: notice.body });
      notification.on('click', () => {
        const win = this.window;
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        }
      });
      notification.show();
    } catch (err) {
      this.log('warn', `系统通知发送失败：${errorMessage(err)}`);
    }
  }

  private onClipboardUrls(tweets: ExtractedTweet[]): void {
    this.engine.addTweets(tweets, 'clipboard');
  }

  private async updateSettings(patch: SettingsPatch | null | undefined): Promise<SettingsUpdateResult> {
    const prev = this.settings;
    const result = applySettingsPatch(prev, patch);
    const next = result.settings;
    const errors = [...result.errors];
    this.settings = next;

    if (next.parseConcurrency !== prev.parseConcurrency) {
      this.parseLimiter.setLimit(next.parseConcurrency);
      this.log('info', `解析并发已调整为 ${next.parseConcurrency}`);
    }
    if (next.downloadConcurrency !== prev.downloadConcurrency) {
      this.downloadLimiter.setLimit(next.downloadConcurrency);
      this.log('info', `下载并发已调整为 ${next.downloadConcurrency}`);
    }
    if (next.hotkey !== prev.hotkey) {
      const prevState = this.hotkey.getState();
      const state = this.hotkey.apply(next.hotkey);
      if (state.error && prevState.registered && prevState.accelerator) {
        // The new shortcut could not be registered: restore the previously working one.
        this.hotkey.apply(prevState.accelerator);
        this.settings.hotkey = prevState.accelerator;
        const restoreError = `${state.error}，已恢复原快捷键 ${formatHotkey(prevState.accelerator)}。`;
        errors.push(restoreError);
      } else if (state.error) {
        errors.push(state.error);
      }
    }
    if (next.clipboardEnabled !== prev.clipboardEnabled || next.clipboardIntervalMs !== prev.clipboardIntervalMs) {
      this.clipboardMonitor.configure(next.clipboardEnabled, next.clipboardIntervalMs);
    }
    if (next.autoDownloadEnabled !== prev.autoDownloadEnabled || next.autoDownloadIntervalMs !== prev.autoDownloadIntervalMs) {
      this.autoDownload.configure(next.autoDownloadEnabled, next.autoDownloadIntervalMs);
    }
    if (next.downloadDir !== prev.downloadDir) {
      try {
        await mkdir(next.downloadDir, { recursive: true });
        this.log('info', `保存目录已更改为：${next.downloadDir}`);
      } catch (err) {
        errors.push(`无法创建下载目录：${errorMessage(err)}`);
      }
    }

    try {
      this.store.saveSettings(this.settings);
    } catch (err) {
      errors.push(`保存设置失败：${errorMessage(err)}`);
    }

    const ok = errors.length === 0;
    const message = ok ? '设置已保存。' : errors.join('；');
    this.engine.announce(ok ? 'success' : 'warn', message);
    return { ok, errors, message, settings: { ...this.settings } };
  }

  private async chooseDirectory(): Promise<ChooseDirResult> {
    const options: Electron.OpenDialogOptions = {
      title: '选择下载保存目录',
      defaultPath: this.settings.downloadDir,
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = this.window && !this.window.isDestroyed() ? await dialog.showOpenDialog(this.window, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return { ok: false, message: '已取消选择目录。' };
    const dir = res.filePaths[0];
    const upd = await this.updateSettings({ downloadDir: dir });
    return upd.ok
      ? { ok: true, message: `保存目录已设置为：${dir}`, dir }
      : { ok: false, message: upd.message, dir: undefined };
  }

  private async openDownloadDir(): Promise<OperationResult> {
    try {
      await mkdir(this.settings.downloadDir, { recursive: true });
    } catch {
      /* ignore */
    }
    try {
      const err = await shell.openPath(this.settings.downloadDir);
      if (err) return { ok: false, message: `无法打开下载目录：${err}` };
      return { ok: true, message: '已打开下载目录。' };
    } catch (err) {
      return { ok: false, message: `无法打开下载目录：${errorMessage(err)}` };
    }
  }

  private async openLogFile(): Promise<OperationResult> {
    try {
      const err = await shell.openPath(this.logger.getLogPath());
      if (err) return { ok: false, message: `无法打开日志文件：${err}` };
      return { ok: true, message: '已打开日志文件。' };
    } catch (err) {
      return { ok: false, message: `无法打开日志文件：${errorMessage(err)}` };
    }
  }

  // -------------------------------------------------------------------------
  // System notification
  // -------------------------------------------------------------------------

  private notifyBatch(summary: BatchSummary): void {
    const lines: string[] = [];
    lines.push(
      `本批 ${summary.totalTasks} 条：成功 ${summary.succeededFiles} 个文件，失败 ${summary.failedFiles} 个文件（成功 ${summary.succeededTasks} 条 / 失败 ${summary.failedTasks} 条）。`,
    );
    const failures = summary.failures;
    for (const f of failures.slice(0, 3)) {
      const media = f.mediaIndex !== undefined ? ` [媒体 ${f.mediaIndex}]` : '';
      lines.push(`✗ ${f.tweetUrl}${media}：${f.reason}`);
    }
    if (failures.length > 3) lines.push(`…另有 ${failures.length - 3} 项失败，详见应用内失败列表。`);
    let body = lines.join('\n');
    if (body.length > 700) body = `${body.slice(0, 697)}…`;

    this.log(failures.length === 0 ? 'success' : 'warn', `系统通知：本批 ${summary.totalTasks} 条完成，成功 ${summary.succeededFiles} 个文件，失败 ${summary.failedFiles} 个文件，失败项 ${failures.length} 个。`);
    try {
      if (!Notification.isSupported()) {
        this.log('info', '当前系统不支持桌面通知，已在应用内汇总结果。');
        return;
      }
      const notification = new Notification({ title: 'XDownload 批量下载完成', body });
      notification.on('click', () => {
        const win = this.window;
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        }
      });
      notification.show();
    } catch (err) {
      this.log('warn', `系统通知发送失败：${errorMessage(err)}`);
    }
  }

  // -------------------------------------------------------------------------
  // IPC
  // -------------------------------------------------------------------------

  private registerIpc(): void {
    ipcMain.handle('app:snapshot', () => this.getSnapshot());

    ipcMain.handle('pending:add', (_event, text: unknown): AddResult => {
      const result = this.engine.addFromText(String(text ?? ''), 'manual');
      if (result.added > 0 || result.tweets === 0) {
        this.engine.announce(result.added > 0 ? 'success' : 'warn', result.message);
      } else if (result.duplicates > 0) {
        this.engine.announce('info', result.message);
      }
      return result;
    });

    ipcMain.handle('pending:remove', (_event, tweetId: unknown): OperationResult => {
      return this.engine.removePending(String(tweetId ?? ''));
    });

    ipcMain.handle('pending:clear', (): ClearResult => {
      const removed = this.engine.clearPending();
      if (removed > 0) this.engine.announce('info', `已清空待下载列表（${removed} 条）。`);
      return { removed };
    });

    ipcMain.handle('pending:submit', (): SubmitResult => this.submitPending('button'));

    ipcMain.handle('settings:update', (_event, patch: unknown): Promise<SettingsUpdateResult> => {
      const safe = patch && typeof patch === 'object' ? (patch as SettingsPatch) : {};
      return this.updateSettings(safe);
    });

    ipcMain.handle('settings:chooseDir', (): Promise<ChooseDirResult> => this.chooseDirectory());
    ipcMain.handle('app:openDownloadDir', (): Promise<OperationResult> => this.openDownloadDir());
    ipcMain.handle('app:openLogFile', (): Promise<OperationResult> => this.openLogFile());

    ipcMain.handle('login:open', async (): Promise<OperationResult> => {
      const result = await this.login.openLogin(this.window);
      this.engine.announce(result.ok ? 'success' : 'info', result.message);
      return result;
    });

    ipcMain.handle('login:import', async (_event, text: unknown): Promise<OperationResult> => {
      const result = await this.login.importCookies(String(text ?? ''));
      this.engine.announce(result.ok ? 'success' : 'warn', result.message);
      return result;
    });

    ipcMain.handle('login:logout', async (): Promise<OperationResult> => {
      const result = await this.login.logout();
      this.engine.announce('info', result.message);
      return result;
    });

    ipcMain.handle('failures:clear', (): ClearResult => ({ removed: this.engine.clearFailures() }));
    ipcMain.handle('tasks:clearFinished', (): ClearResult => ({ removed: this.engine.clearFinishedTasks() }));
  }
}
