/**
 * Self-test scenarios for `--xdownload-e2e=<scenario>` runs.
 *
 * These are only used for automated verification of the packaged app (clipboard polling,
 * manual add, submit, real network parse/download, real global-hotkey press). They are
 * never reachable from the renderer and have no effect unless the CLI flag is passed.
 */
import { BrowserWindow, app, clipboard } from 'electron';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppSnapshot, BatchSummary, BatchRecord } from '../core/types';
import type { XDownloadService } from './service';

export interface E2EOptions {
  scenario: string;
  downloadDir?: string;
  holdMs: number;
  timeoutMs: number;
  reportPath: string;
  screenshotPath?: string;
  screenshotBeforePath?: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const VIDEO_URL = 'https://x.com/NASAArtemis/status/2137973761336905920';
const PHOTO_URL = 'https://twitter.com/NASA/status/2138009661886365950';
const MOBILE_VIDEO_URL = 'https://mobile.twitter.com/NASAArtemis/status/2138003953522716814?s=20';

async function capture(win: BrowserWindow, path: string): Promise<{ path: string; bytes: number } | { error: string }> {
  try {
    const image = await win.webContents.capturePage();
    const png = image.toPNG();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, png);
    return { path, bytes: png.length };
  } catch (err) {
    return { error: String(err) };
  }
}

function listFiles(dir: string): Array<{ name: string; size: number; isFile: boolean }> {
  try {
    return readdirSync(dir).map((name) => {
      try {
        const s = statSync(join(dir, name));
        return { name, size: s.size, isFile: s.isFile() };
      } catch {
        return { name, size: -1, isFile: false };
      }
    });
  } catch {
    return [];
  }
}

function summarizeBatch(summary: BatchSummary | null | undefined): Record<string, unknown> | null {
  if (!summary) return null;
  return {
    batchId: summary.batchId,
    startedAt: summary.startedAt,
    finishedAt: summary.finishedAt,
    totalTasks: summary.totalTasks,
    totalFiles: summary.totalFiles,
    succeededTasks: summary.succeededTasks,
    failedTasks: summary.failedTasks,
    succeededFiles: summary.succeededFiles,
    failedFiles: summary.failedFiles,
    failures: summary.failures,
    warnings: summary.warnings,
  };
}

async function pendingView(service: XDownloadService): Promise<Record<string, unknown>> {
  const snap = await service.getSnapshot();
  return {
    pendingCount: snap.pending.length,
    pending: snap.pending.map((p) => ({ tweetId: p.tweetId, screenName: p.screenName ?? null, via: p.via })),
    activeTaskCount: snap.activeTasks.length,
    clipboard: snap.clipboard,
    notice: snap.notice?.text ?? null,
  };
}

async function fullView(service: XDownloadService): Promise<Record<string, unknown>> {
  const snap: AppSnapshot = await service.getSnapshot();
  return {
    pendingCount: snap.pending.length,
    activeTaskCount: snap.activeTasks.length,
    tasks: snap.finishedTasks.map((t) => ({
      tweetId: t.tweetId,
      url: t.url,
      screenName: t.screenName ?? null,
      status: t.status,
      source: t.source ?? null,
      error: t.error ?? null,
      warnings: t.warnings,
      files: t.files.map((f) => ({
        index: f.index,
        kind: f.kind,
        ext: f.ext,
        url: f.url,
        bitrate: f.bitrate ?? null,
        status: f.status,
        fileName: f.fileName ?? null,
        savedPath: f.savedPath ?? null,
        receivedBytes: f.receivedBytes,
        totalBytes: f.totalBytes ?? null,
        error: f.error ?? null,
        attempts: f.attempts ?? null,
      })),
    })),
    batches: snap.batches.map((b: BatchRecord) => ({ batchId: b.batchId, summary: summarizeBatch(b.summary), warnings: b.warnings })),
    lastSummary: summarizeBatch(snap.lastSummary),
    failures: snap.failures,
    notice: snap.notice ? { level: snap.notice.level, text: snap.notice.text } : null,
    hotkey: snap.hotkey,
    clipboard: snap.clipboard,
    settings: snap.settings,
    login: snap.login,
    recentLogs: snap.logs.slice(-30).map((l) => `[${l.level}] ${l.message}`),
  };
}

async function waitForBatch(service: XDownloadService, batchId: string, timeoutMs: number): Promise<{ done: boolean; waitedMs: number }> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const snap = await service.getSnapshot();
    const batch = snap.batches.find((b) => b.batchId === batchId);
    if (batch?.summary && snap.activeTasks.length === 0) return { done: true, waitedMs: Date.now() - started };
    await sleep(250);
  }
  return { done: false, waitedMs: Date.now() - started };
}

export async function runE2E(win: BrowserWindow, service: XDownloadService, opts: E2EOptions): Promise<void> {
  const report: Record<string, unknown> = { scenario: opts.scenario, at: new Date().toISOString() };
  const originalClipboard = await clipboard.readText();
  try {
    const dlDir = opts.downloadDir || join(app.getPath('userData'), 'e2e-downloads');
    report.downloadDir = dlDir;

    if (opts.scenario === 'clipboard-download') {
      // 1. Turn the clipboard monitor on and point downloads at an isolated directory.
      report.settingsUpdate = await service.diagnosticsUpdateSettings({
        downloadDir: dlDir,
        clipboardEnabled: true,
        clipboardIntervalMs: 100,
      });
      report.settingsAfter = (await service.getSnapshot()).settings;
      await sleep(300);
      report.beforeCopy = await pendingView(service);

      // 2. Each new copy containing tweet URLs is appended automatically (no click needed).
      await clipboard.writeText(`看这个视频 ${VIDEO_URL} 很棒`);
      await sleep(900);
      report.afterCopy1 = await pendingView(service);

      // 3. A second copy with one new photo URL and a duplicate of the video URL (deduped).
      await clipboard.writeText(`${PHOTO_URL} 还有重复的 ${VIDEO_URL}?s=20`);
      await sleep(900);
      report.afterCopy2 = await pendingView(service);

      // 4. Oversize text (>100KB) is skipped even though it contains a URL.
      await clipboard.writeText(`${'A'.repeat(110 * 1024)} https://x.com/user/status/1111111111111111111`);
      await sleep(900);
      report.afterOversize = await pendingView(service);

      // 5. Manual add: invalid text is rejected with a message; duplicate + new URL are handled.
      report.invalidAdd = service.diagnosticsAddText('这不是链接 https://example.com/status/123', 'manual');
      report.manualAdd = service.diagnosticsAddText(`手动 ${PHOTO_URL} 再加入 ${MOBILE_VIDEO_URL}`, 'manual');
      await sleep(200);
      report.afterManual = await pendingView(service);

      if (opts.screenshotBeforePath) report.screenshotBefore = await capture(win, opts.screenshotBeforePath);

      // 6. Submit: pending list clears immediately and the batch runs in the background.
      const submit = service.diagnosticsSubmit('button');
      report.submit = submit;
      await sleep(150);
      report.afterSubmit = await pendingView(service);
      if (submit.batchId) report.wait = await waitForBatch(service, submit.batchId, opts.timeoutMs);
      await sleep(500);
      report.final = await fullView(service);
      report.filesOnDisk = listFiles(dlDir);
    } else if (opts.scenario === 'hotkey') {
      // Prepare one pending tweet, then hold while the external test presses Ctrl+Alt+D.
      report.settingsUpdate = await service.diagnosticsUpdateSettings({ downloadDir: dlDir, clipboardEnabled: false });
      report.hotkey = (await service.getSnapshot()).hotkey;
      report.add = service.diagnosticsAddText(PHOTO_URL, 'manual');
      report.beforeTrigger = await pendingView(service);
      await sleep(opts.holdMs);
      report.afterHold = await pendingView(service);
      const snap = await service.getSnapshot();
      report.hotkeyAfterHold = snap.hotkey;
      const latest = snap.batches[0];
      if (latest && (latest.summary || snap.activeTasks.length > 0)) {
        report.triggerDetected = true;
        report.wait = latest.summary ? { done: true, waitedMs: 0 } : await waitForBatch(service, latest.batchId, opts.timeoutMs);
      } else {
        report.triggerDetected = false;
      }
      await sleep(500);
      report.final = await fullView(service);
      report.filesOnDisk = listFiles(dlDir);
    } else if (opts.scenario === 'auto-download') {
      // Timed sweep: an empty pending list is skipped silently; a populated list is
      // consumed by the scheduler without a start notice, and completion still notifies.
      report.settingsUpdate = await service.diagnosticsUpdateSettings({
        downloadDir: dlDir,
        clipboardEnabled: false,
        autoDownloadEnabled: false,
        autoDownloadIntervalMs: 1000,
      });
      report.add = service.diagnosticsAddText(PHOTO_URL, 'manual');
      await sleep(200);
      report.beforeEnable = await pendingView(service);

      report.enable = await service.diagnosticsUpdateSettings({ autoDownloadEnabled: true });
      const armed = await service.getSnapshot();
      const armedNoticeId = armed.notice?.id ?? null;
      report.armed = {
        noticeId: armedNoticeId,
        notice: armed.notice?.text ?? null,
        pendingCount: armed.pending.length,
      };

      const triggerStarted = Date.now();
      let trigger: AppSnapshot | null = null;
      while (Date.now() - triggerStarted < opts.timeoutMs) {
        const snap = await service.getSnapshot();
        if (snap.pending.length === 0 && snap.batches.length > 0) {
          trigger = snap;
          break;
        }
        await sleep(20);
      }
      report.triggerDetected = trigger !== null;
      report.triggerWaitMs = Date.now() - triggerStarted;
      if (trigger) {
        const latest = trigger.batches[0];
        report.atTrigger = {
          noticeId: trigger.notice?.id ?? null,
          notice: trigger.notice?.text ?? null,
          pendingCount: trigger.pending.length,
          batchId: latest?.batchId ?? null,
        };
        report.noStartNotice = (trigger.notice?.id ?? null) === armedNoticeId;
        if (latest) report.wait = await waitForBatch(service, latest.batchId, opts.timeoutMs);
        await sleep(500);
        report.afterComplete = await fullView(service);
        const afterCompleteView = report.afterComplete as { notice?: { text?: string }; recentLogs?: string[] };
        report.completionNoticeShown = (afterCompleteView.notice?.text ?? '').includes('本批 1 条下载完成');
        report.completionLogPresent = (afterCompleteView.recentLogs ?? []).some((line) => line.includes('系统通知：本批 1 条完成'));

        // Let at least two empty sweeps pass: they must not create batches or notices.
        const beforeIdle = await service.getSnapshot();
        const batchCountBefore = beforeIdle.batches.length;
        const noticeIdBefore = beforeIdle.notice?.id ?? null;
        await sleep(2400);
        const idle = await service.getSnapshot();
        report.emptySweep = {
          batchCountBefore,
          batchCountAfter: idle.batches.length,
          noticeIdBefore,
          noticeIdAfter: idle.notice?.id ?? null,
          pendingCountAfter: idle.pending.length,
        };
        report.emptySweepNoNewBatch = idle.batches.length === batchCountBefore;
        report.emptySweepNoNotice = (idle.notice?.id ?? null) === noticeIdBefore;
      }

      report.disable = await service.diagnosticsUpdateSettings({ autoDownloadEnabled: false });
      await sleep(200);
      report.final = await fullView(service);
      report.filesOnDisk = listFiles(dlDir);
    } else if (opts.scenario === 'invalid-and-empty') {
      report.settingsUpdate = await service.diagnosticsUpdateSettings({ downloadDir: dlDir, clipboardEnabled: false });
      report.invalid = service.diagnosticsAddText('这是一段没有任何推文链接的文字 https://example.com/status/123', 'manual');
      report.beforeSubmit = await pendingView(service);
      report.emptySubmit = service.diagnosticsSubmit('button');
      await sleep(150);
      report.after = await fullView(service);
    } else {
      report.error = `unknown scenario: ${opts.scenario}`;
    }
  } catch (err) {
    report.error = err instanceof Error ? err.stack ?? err.message : String(err);
  } finally {
    try {
      await clipboard.writeText(originalClipboard);
    } catch {
      /* ignore */
    }
  }
  if (opts.screenshotPath) report.finalScreenshot = await capture(win, opts.screenshotPath);
  try {
    mkdirSync(dirname(opts.reportPath), { recursive: true });
    writeFileSync(opts.reportPath, JSON.stringify(report, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
  service.dispose();
  app.quit();
}
