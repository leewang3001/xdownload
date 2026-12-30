import { randomUUID } from 'node:crypto';
import type { DownloadHooks, DownloadResult } from './download';
import { NoMediaError, errorMessage } from './errors';
import { buildMediaBaseName } from './naming';
import { PendingList } from './pending';
import { ConcurrencyLimiter } from './queue';
import type {
  AddResult,
  BatchRecord,
  BatchSummary,
  DownloadTask,
  FailureEntry,
  FileStatus,
  LogLevel,
  MediaFile,
  Notice,
  OperationResult,
  PendingItem,
  ResolveOutcome,
  SubmitOrigin,
  SubmitResult,
  TaskStatus,
} from './types';
import { extractTweetUrls, type ExtractedTweet } from './url';

export interface EngineResolver {
  resolve(input: { tweetId: string; screenName?: string }): Promise<ResolveOutcome>;
}

export interface EngineDownloader {
  download(
    input: { url: string; ext: string; baseName: string; directory?: string; fileId: string },
    hooks?: DownloadHooks,
  ): Promise<DownloadResult>;
}

export interface EngineDeps {
  resolver: EngineResolver;
  downloader: EngineDownloader;
  parseLimiter: ConcurrencyLimiter;
  downloadLimiter: ConcurrencyLimiter;
  now?: () => number;
  makeId?: (prefix: string) => string;
  onChange?: () => void;
  onPendingChange?: (pending: PendingItem[]) => void;
  onBatchComplete?: (summary: BatchSummary, batch: BatchRecord) => void;
  onNotice?: (notice: Notice) => void;
  log?: (level: LogLevel, message: string) => void;
  initialPending?: PendingItem[];
  initialFailures?: FailureEntry[];
  maxFinishedTasks?: number;
  maxFailures?: number;
  maxBatches?: number;
}

const TERMINAL: ReadonlySet<TaskStatus> = new Set(['done', 'partial', 'failed']);

export function isTerminalTask(status: TaskStatus): boolean {
  return TERMINAL.has(status);
}

/**
 * Owns the pending list, the parse/download pipeline and per-batch bookkeeping.
 * Pure logic: all I/O is injected (resolver, downloader), so it is fully unit-testable.
 */
export class DownloadEngine {
  readonly parseLimiter: ConcurrencyLimiter;
  readonly downloadLimiter: ConcurrencyLimiter;

  private readonly deps: EngineDeps;
  private readonly pending: PendingList;
  private tasks: DownloadTask[] = [];
  private batches: BatchRecord[] = [];
  private failures: FailureEntry[];
  private notice: Notice | null = null;
  private noticeSeq = 0;
  private readonly now: () => number;
  private readonly makeId: (prefix: string) => string;
  private readonly maxFinishedTasks: number;
  private readonly maxFailures: number;
  private readonly maxBatches: number;

  constructor(deps: EngineDeps) {
    this.deps = deps;
    this.parseLimiter = deps.parseLimiter;
    this.downloadLimiter = deps.downloadLimiter;
    this.now = deps.now ?? (() => Date.now());
    this.makeId = deps.makeId ?? ((prefix) => `${prefix}-${randomUUID().slice(0, 8)}`);
    this.pending = new PendingList(deps.initialPending ?? []);
    this.failures = (deps.initialFailures ?? []).slice();
    this.maxFinishedTasks = deps.maxFinishedTasks ?? 300;
    this.maxFailures = deps.maxFailures ?? 500;
    this.maxBatches = deps.maxBatches ?? 50;
  }

  // -------------------------------------------------------------------------
  // Pending list
  // -------------------------------------------------------------------------

  getPending(): PendingItem[] {
    return this.pending.all();
  }

  pendingCount(): number {
    return this.pending.size;
  }

  addFromText(text: string, via: 'manual' | 'clipboard' = 'manual'): AddResult {
    const tweets = extractTweetUrls(text);
    if (tweets.length === 0) {
      return {
        added: 0,
        duplicates: 0,
        tweets: 0,
        message: '未发现有效的 X/Twitter 推文链接（示例：https://x.com/user/status/1234567890123456789）',
      };
    }
    const result = this.addTweets(tweets, via);
    let message: string;
    if (result.added > 0 && result.duplicates > 0) {
      message = `已加入 ${result.added} 条到待下载列表，忽略 ${result.duplicates} 条重复链接。`;
    } else if (result.added > 0) {
      message = `已加入 ${result.added} 条到待下载列表。`;
    } else {
      message = `识别到 ${result.duplicates} 条链接，但都已在待下载列表中，未重复添加。`;
    }
    return { added: result.added, duplicates: result.duplicates, tweets: tweets.length, message };
  }

  addTweets(tweets: ExtractedTweet[], via: 'manual' | 'clipboard' = 'manual'): { added: number; duplicates: number } {
    const { added, duplicates } = this.pending.addTweets(tweets, via, this.now());
    if (added.length > 0) {
      this.deps.log?.(
        via === 'clipboard' ? 'info' : 'info',
        `${via === 'clipboard' ? '剪贴板' : '手动'}加入待下载列表 ${added.length} 条${duplicates > 0 ? `，忽略重复 ${duplicates} 条` : ''}`,
      );
      this.emitPending();
      this.emitChange();
    }
    return { added: added.length, duplicates };
  }

  removePending(tweetId: string): OperationResult {
    const removed = this.pending.remove(tweetId);
    if (removed) {
      this.deps.log?.('info', `从待下载列表移除 ${tweetId}`);
      this.emitPending();
      this.emitChange();
      return { ok: true, message: '已移除' };
    }
    return { ok: false, message: '待下载列表中不存在该链接' };
  }

  clearPending(): number {
    const count = this.pending.size;
    if (count === 0) return 0;
    this.pending.clear();
    this.deps.log?.('info', `清空待下载列表（${count} 条）`);
    this.emitPending();
    this.emitChange();
    return count;
  }

  // -------------------------------------------------------------------------
  // Submit / batches
  // -------------------------------------------------------------------------

  /**
   * Snapshot the pending list, clear it, and start downloading everything in the background.
   * The pending list is cleared even if another batch is still running; in that case a warning
   * is surfaced (both in the notice and in the batch summary) so the user knows the queue grew.
   */
  submitPending(origin: SubmitOrigin): SubmitResult {
    const pending = this.pending.all();
    if (pending.length === 0) {
      const message = '待下载列表为空，未提交下载。';
      if (origin !== 'auto') this.announce('warn', message);
      return { ok: false, submitted: 0, message, busy: false };
    }

    const activeBefore = this.activeTasks().length;
    const startedAt = this.now();
    const batchId = this.makeId('b');
    const batch: BatchRecord = { batchId, startedAt, taskIds: [], warnings: [] };
    const tasks: DownloadTask[] = pending.map((item) => ({
      id: `${batchId}-${item.tweetId}`,
      batchId,
      tweetId: item.tweetId,
      url: item.url,
      screenName: item.screenName,
      status: 'queued',
      warnings: [],
      files: [],
      createdAt: startedAt,
    }));
    batch.taskIds = tasks.map((t) => t.id);

    this.pending.clear();
    this.emitPending();
    this.batches.push(batch);
    this.tasks.push(...tasks);

    let busy = false;
    let message = `已提交 ${tasks.length} 条到后台下载队列。`;
    if (activeBefore > 0) {
      busy = true;
      message = `上一批仍在下载（${activeBefore} 个任务未完成）；本次 ${tasks.length} 条已加入同一队列继续下载。`;
      batch.warnings.push(message);
    }
    if (origin === 'auto') {
      // The auto scanner runs on a timer; don't pop a notice every time it fetches a batch.
      // Batch completion still announces normally and still triggers the system notification.
      this.deps.log?.(busy ? 'warn' : 'info', `自动下载（扫货）：${message}`);
    } else {
      const label = origin === 'hotkey' ? '全局快捷键' : '按钮';
      this.announce(busy ? 'warn' : 'info', message, `提交批量下载（${label}）：${tasks.length} 条`);
    }

    for (const task of tasks) {
      void this.processTask(task, batch);
    }
    this.emitChange();
    return { ok: true, submitted: tasks.length, batchId, message, busy };
  }

  private async processTask(task: DownloadTask, batch: BatchRecord): Promise<void> {
    try {
      const outcome = await this.parseLimiter.run(async () => {
        task.status = 'parsing';
        this.emitChange();
        return this.deps.resolver.resolve({ tweetId: task.tweetId, screenName: task.screenName });
      });

      if (!outcome || !Array.isArray(outcome.items) || outcome.items.length === 0) {
        throw new NoMediaError('推文不含可下载的视频或图片');
      }

      task.screenName = outcome.screenName || task.screenName;
      task.source = outcome.source;
      for (const warning of outcome.warnings) {
        if (warning && !task.warnings.includes(warning)) task.warnings.push(warning);
      }
      if (outcome.skippedGif > 0) {
        task.warnings.push(`已跳过 ${outcome.skippedGif} 个 GIF（GIF/MP3 暂不支持）`);
      }
      task.files = outcome.items.map<MediaFile>((item) => ({
        id: `${task.id}:${item.index}:${item.kind}`,
        index: item.index,
        kind: item.kind,
        url: item.url,
        ext: item.ext,
        width: item.width,
        height: item.height,
        bitrate: item.bitrate,
        status: 'pending',
        receivedBytes: 0,
      }));
      task.status = 'downloading';
      this.emitChange();

      await Promise.all(
        task.files.map((file) => this.downloadLimiter.run(() => this.downloadOne(task, file))),
      );

      const failed = task.files.filter((f) => f.status === 'failed');
      if (failed.length === 0) {
        task.status = 'done';
      } else if (failed.length === task.files.length) {
        task.status = 'failed';
        task.error = failed[0]?.error ?? '下载失败';
      } else {
        task.status = 'partial';
        task.error = `${failed.length}/${task.files.length} 个文件失败：${failed[0]?.error ?? '未知错误'}`;
      }
    } catch (err) {
      task.status = 'failed';
      task.error = errorMessage(err);
      this.deps.log?.('error', `解析/处理失败：${task.url}：${task.error}`);
    } finally {
      task.finishedAt = this.now();
      this.emitChange();
      this.afterTaskDone(task, batch);
    }
  }

  private async downloadOne(task: DownloadTask, file: MediaFile): Promise<void> {
    file.status = 'downloading';
    file.receivedBytes = 0;
    file.error = undefined;
    file.totalBytes = undefined;
    const baseName = buildMediaBaseName({
      screenName: task.screenName,
      tweetId: task.tweetId,
      mediaIndex: file.index,
    });
    this.emitChange();
    try {
      const result = await this.deps.downloader.download(
        { url: file.url, ext: file.ext, baseName, fileId: file.id },
        {
          onProgress: (progress) => {
            file.receivedBytes = progress.receivedBytes;
            if (progress.totalBytes !== undefined) file.totalBytes = progress.totalBytes;
            this.emitChange();
          },
          onRetry: (info) => {
            file.attempts = info.attempt;
            this.deps.log?.(
              'warn',
              `下载重试：${baseName}.${file.ext} 第 ${info.attempt} 次失败（${info.reason}），${info.delayMs}ms 后重试`,
            );
          },
        },
      );
      file.status = 'done';
      file.savedPath = result.filePath;
      file.fileName = result.fileName;
      file.receivedBytes = result.bytes;
      file.totalBytes = result.bytes;
      file.attempts = result.attempts;
      file.error = undefined;
      this.deps.log?.('success', `已保存：${result.filePath}`);
    } catch (err) {
      file.status = 'failed';
      file.attempts = file.attempts ?? 0;
      file.error = errorMessage(err);
      this.deps.log?.('error', `下载失败：${task.url} 第 ${file.index} 个媒体：${file.error}`);
    }
    this.emitChange();
  }

  private afterTaskDone(task: DownloadTask, batch: BatchRecord): void {
    const batchTasks = this.collectBatchTasks(batch);
    if (batchTasks.length > 0 && batchTasks.every((t) => isTerminalTask(t.status))) {
      this.finalizeBatch(batch, batchTasks);
    }
    this.prune();
    this.emitChange();
  }

  private collectBatchTasks(batch: BatchRecord): DownloadTask[] {
    const ids = new Set(batch.taskIds);
    return this.tasks.filter((t) => ids.has(t.id));
  }

  private finalizeBatch(batch: BatchRecord, batchTasks: DownloadTask[]): void {
    if (batch.summary) return;
    const finishedAt = this.now();
    const batchFailures: FailureEntry[] = [];
    const warnings: string[] = [...batch.warnings];
    let totalFiles = 0;
    let succeededFiles = 0;
    let failedFiles = 0;
    let succeededTasks = 0;
    let parseFailedTasks = 0;

    for (const task of batchTasks) {
      if (task.status === 'done') succeededTasks += 1;
      for (const w of task.warnings) {
        const note = `@${task.screenName ?? task.tweetId}：${w}`;
        if (!warnings.includes(note)) warnings.push(note);
      }
      if (task.files.length === 0) {
        parseFailedTasks += 1;
        batchFailures.push({
          id: `${task.id}:parse`,
          batchId: batch.batchId,
          tweetId: task.tweetId,
          tweetUrl: task.url,
          screenName: task.screenName,
          reason: task.error ?? '解析失败',
          at: task.finishedAt ?? finishedAt,
        });
        continue;
      }
      for (const file of task.files) {
        totalFiles += 1;
        if (file.status === 'done') {
          succeededFiles += 1;
        } else {
          failedFiles += 1;
          if (file.status === 'failed') {
            batchFailures.push({
              id: file.id,
              batchId: batch.batchId,
              tweetId: task.tweetId,
              tweetUrl: task.url,
              screenName: task.screenName,
              mediaUrl: file.url,
              mediaIndex: file.index,
              reason: file.error ?? '下载失败',
              at: task.finishedAt ?? finishedAt,
            });
          }
        }
      }
    }

    const failedTasks = batchTasks.length - succeededTasks;
    const summary: BatchSummary = {
      batchId: batch.batchId,
      startedAt: batch.startedAt,
      finishedAt,
      totalTasks: batchTasks.length,
      totalFiles,
      succeededTasks,
      failedTasks,
      succeededFiles,
      failedFiles,
      failures: batchFailures,
      warnings,
    };
    batch.summary = summary;

    if (batchFailures.length > 0) {
      this.failures.push(...batchFailures);
      if (this.failures.length > this.maxFailures) {
        this.failures = this.failures.slice(this.failures.length - this.maxFailures);
      }
    }

    const parts: string[] = [];
    if (totalFiles > 0) parts.push(`成功 ${succeededFiles} 个文件，失败 ${failedFiles} 个文件`);
    if (parseFailedTasks > 0) parts.push(`解析失败 ${parseFailedTasks} 条推文`);
    const level: LogLevel =
      batchFailures.length === 0 ? 'success' : succeededFiles > 0 || succeededTasks > 0 ? 'warn' : 'error';
    const text = `本批 ${batchTasks.length} 条下载完成：${parts.join('，') || '没有可下载的媒体'}${batchFailures.length > 0 ? `（失败 ${batchFailures.length} 项，详见失败列表）` : ''}。`;
    this.announce(level, text, `批次 ${batch.batchId} 完成`);
    this.deps.onBatchComplete?.(summary, batch);
    this.emitChange();
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  activeTasks(): DownloadTask[] {
    return this.tasks.filter((t) => !isTerminalTask(t.status));
  }

  /** Most recently finished tasks first. */
  finishedTasks(limit = 50): DownloadTask[] {
    const finished = this.tasks.filter((t) => isTerminalTask(t.status));
    return finished.slice(-Math.max(0, limit)).reverse();
  }

  allTasks(): DownloadTask[] {
    return this.tasks.slice();
  }

  /** Most recent batches first. */
  getBatches(limit = 20): BatchRecord[] {
    return this.batches.slice(-Math.max(0, limit)).reverse();
  }

  getFailures(): FailureEntry[] {
    return this.failures.slice();
  }

  getNotice(): Notice | null {
    return this.notice;
  }

  getLastSummary(): BatchSummary | null {
    for (let i = this.batches.length - 1; i >= 0; i -= 1) {
      const summary = this.batches[i]?.summary;
      if (summary) return summary;
    }
    return null;
  }

  clearFailures(): number {
    const count = this.failures.length;
    if (count === 0) return 0;
    this.failures = [];
    this.deps.log?.('info', `清空失败列表（${count} 项）`);
    this.emitChange();
    return count;
  }

  clearFinishedTasks(): number {
    const before = this.tasks.length;
    const active = this.tasks.filter((t) => !isTerminalTask(t.status));
    // Keep finished tasks that belong to batches without a summary yet (should not happen,
    // but keeping them makes finalisation robust).
    const unfinishedBatches = new Set(this.batches.filter((b) => !b.summary).map((b) => b.batchId));
    const finishedNeeded = this.tasks.filter((t) => isTerminalTask(t.status) && unfinishedBatches.has(t.batchId));
    const keep = new Set([...active, ...finishedNeeded].map((t) => t.id));
    this.tasks = this.tasks.filter((t) => keep.has(t.id));
    const removed = before - this.tasks.length;
    if (removed > 0) {
      this.deps.log?.('info', `清理已完成的队列记录（${removed} 条）`);
      this.emitChange();
    }
    return removed;
  }

  /** Set a user visible notice (also logged). Used by the app for non-batch events. */
  announce(level: LogLevel, text: string, logMessage?: string): void {
    const at = this.now();
    this.notice = { id: ++this.noticeSeq, at, level, text };
    this.deps.log?.(level, logMessage ?? text);
    this.deps.onNotice?.(this.notice);
    this.emitChange();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private emitChange(): void {
    this.deps.onChange?.();
  }

  private emitPending(): void {
    this.deps.onPendingChange?.(this.pending.all());
  }

  private prune(): void {
    const finished = this.tasks.filter((t) => isTerminalTask(t.status));
    const excess = finished.length - this.maxFinishedTasks;
    if (excess > 0) {
      const summarized = new Set(
        this.batches.filter((b) => Boolean(b.summary) && b.taskIds.length > 0).map((b) => b.batchId),
      );
      const removable = finished.filter((t) => summarized.has(t.batchId)).slice(0, excess);
      if (removable.length > 0) {
        const ids = new Set(removable.map((t) => t.id));
        this.tasks = this.tasks.filter((t) => !ids.has(t.id));
      }
    }
    if (this.batches.length > this.maxBatches) {
      const summarized = this.batches.filter((b) => b.summary);
      const removable = summarized.slice(0, this.batches.length - this.maxBatches);
      if (removable.length > 0) {
        const ids = new Set(removable.map((b) => b.batchId));
        this.batches = this.batches.filter((b) => !ids.has(b.batchId));
      }
    }
  }
}
