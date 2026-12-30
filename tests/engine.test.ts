import { describe, expect, it } from 'vitest';
import { DownloadEngine } from '../src/core/engine';
import { NoMediaError, PermanentError, RetryableError } from '../src/core/errors';
import { ConcurrencyLimiter } from '../src/core/queue';
import type { BatchSummary, ResolveOutcome } from '../src/core/types';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function waitFor(cond: () => boolean, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (!cond()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await sleep(2);
  }
}

const VIDEO_URL = (i: number) => `https://video.twimg.com/ext/${i}/1080.mp4?tag=1`;
const PHOTO_URL = (i: number) => `https://pbs.twimg.com/media/P${i}.jpg?name=orig`;
const TW = (n: number) => String(1000000000000000000n + BigInt(n));

interface HarnessOptions {
  parseConcurrency?: number;
  downloadConcurrency?: number;
  parseDelayMs?: number;
  downloadDelayMs?: number;
  resolve?: (tweetId: string) => Promise<ResolveOutcome>;
  download?: (input: { url: string; ext: string; baseName: string; fileId: string }, hooks?: unknown) => Promise<unknown>;
}

function makeOutcome(tweetId: string, files: Array<'video' | 'photo'>): ResolveOutcome {
  const items = files.map((kind, i) => ({
    index: i + 1,
    kind,
    url: kind === 'video' ? VIDEO_URL(i + 1) : PHOTO_URL(i + 1),
    ext: kind === 'video' ? 'mp4' : 'jpg',
    width: 1920,
    height: 1080,
    bitrate: kind === 'video' ? 4000000 : undefined,
  }));
  return { tweetId, screenName: 'tester', items, skippedGif: 0, warnings: [], source: 'fxtwitter' };
}

function createHarness(options: HarnessOptions = {}) {
  const parseLimiter = new ConcurrencyLimiter(options.parseConcurrency ?? 2);
  const downloadLimiter = new ConcurrencyLimiter(options.downloadConcurrency ?? 3);
  const state = {
    parseActive: 0,
    parseMax: 0,
    downloadActive: 0,
    downloadMax: 0,
    parsed: [] as string[],
    downloads: [] as Array<{ url: string; baseName: string; ext: string }>,
  };
  const summaries: BatchSummary[] = [];
  const pendingChanges: number[] = [];
  let noticeCount = 0;

  const resolver = {
    async resolve(input: { tweetId: string; screenName?: string }): Promise<ResolveOutcome> {
      state.parseActive += 1;
      state.parseMax = Math.max(state.parseMax, state.parseActive);
      state.parsed.push(input.tweetId);
      try {
        if (options.parseDelayMs) await sleep(options.parseDelayMs);
        if (options.resolve) return await options.resolve(input.tweetId);
        // default: odd → photo, even → two files (video + photo)
        const n = Number(input.tweetId.slice(-1));
        return makeOutcome(input.tweetId, n % 2 === 0 ? ['video', 'photo'] : ['photo']);
      } finally {
        state.parseActive -= 1;
      }
    },
  };
  const downloader = {
    async download(
      input: { url: string; ext: string; baseName: string; fileId: string },
      hooks?: { onProgress?: (p: { receivedBytes: number; totalBytes?: number }) => void },
    ) {
      state.downloadActive += 1;
      state.downloadMax = Math.max(state.downloadMax, state.downloadActive);
      state.downloads.push({ url: input.url, baseName: input.baseName, ext: input.ext });
      try {
        if (options.downloadDelayMs) await sleep(options.downloadDelayMs);
        if (options.download) {
          return (await options.download(input, hooks)) as never;
        }
        hooks?.onProgress?.({ receivedBytes: 50, totalBytes: 100 });
        hooks?.onProgress?.({ receivedBytes: 100, totalBytes: 100 });
        return {
          filePath: `C:\\dl\\${input.baseName}.${input.ext}`,
          fileName: `${input.baseName}.${input.ext}`,
          bytes: 100,
          attempts: 1,
        };
      } finally {
        state.downloadActive -= 1;
      }
    },
  };

  const engine = new DownloadEngine({
    resolver,
    downloader,
    parseLimiter,
    downloadLimiter,
    onPendingChange: (pending) => pendingChanges.push(pending.length),
    onBatchComplete: (summary) => summaries.push(summary),
    onNotice: () => {
      noticeCount += 1;
    },
  });

  return { engine, state, summaries, pendingChanges, getNoticeCount: () => noticeCount };
}

async function waitIdle(engine: DownloadEngine): Promise<void> {
  await waitFor(() => engine.activeTasks().length === 0);
  await sleep(5);
}

describe('DownloadEngine — pending list', () => {
  it('adds extracted links, dedupes, removes and clears', () => {
    const { engine } = createHarness();
    const r = engine.addFromText(`a https://x.com/a/status/${TW(1)} b https://twitter.com/b/status/${TW(2)}`);
    expect(r).toMatchObject({ added: 2, duplicates: 0, tweets: 2 });
    expect(r.message).toContain('已加入 2 条');
    const again = engine.addFromText(`https://x.com/c/status/${TW(1)} https://x.com/c/status/${TW(3)}`);
    expect(again).toMatchObject({ added: 1, duplicates: 1 });
    expect(again.message).toContain('忽略 1 条重复');
    expect(engine.pendingCount()).toBe(3);
    expect(engine.getPending().map((p) => p.tweetId)).toEqual([TW(1), TW(2), TW(3)]);
    expect(engine.getPending()[0]).toMatchObject({ screenName: 'a', via: 'manual', url: `https://x.com/a/status/${TW(1)}` });

    expect(engine.removePending(TW(2))).toEqual({ ok: true, message: '已移除' });
    expect(engine.removePending(TW(2)).ok).toBe(false);
    expect(engine.clearPending()).toBe(2);
    expect(engine.clearPending()).toBe(0);
    expect(engine.pendingCount()).toBe(0);
  });

  it('reports invalid input clearly and does not crash', () => {
    const { engine } = createHarness();
    for (const bad of ['', 'hello', 'https://example.com/status/123', 'https://x.com/user/status/12']) {
      const r = engine.addFromText(bad);
      expect(r.added).toBe(0);
      expect(r.message).toContain('未发现有效的 X/Twitter 推文链接');
    }
    expect(engine.pendingCount()).toBe(0);
  });

  it('tags clipboard additions and dedupes 600 consecutive additions', () => {
    const { engine } = createHarness();
    let added = 0;
    let duplicates = 0;
    for (let i = 0; i < 600; i += 1) {
      const r = engine.addFromText(`https://x.com/u${i % 3}/status/${TW(i)}`, 'clipboard');
      added += r.added;
      duplicates += r.duplicates;
    }
    // every 10th re-adds the first link
    const extra = engine.addFromText(`https://x.com/u0/status/${TW(0)}`, 'clipboard');
    expect(added).toBe(600);
    expect(duplicates).toBe(0);
    expect(extra.duplicates).toBe(1);
    expect(extra.added).toBe(0);
    expect(engine.pendingCount()).toBe(600);
    expect(engine.getPending().every((p) => p.via === 'clipboard')).toBe(true);
  });
});

describe('DownloadEngine — submit & batch pipeline', () => {
  it('refuses an empty submit with a clear message', () => {
    const { engine } = createHarness();
    const r = engine.submitPending('button');
    expect(r).toMatchObject({ ok: false, submitted: 0, busy: false, message: '待下载列表为空，未提交下载。' });
    expect(engine.getNotice()?.level).toBe('warn');
  });

  it('auto submit skips an empty sweep without any notice', () => {
    const { engine, getNoticeCount } = createHarness();
    const before = getNoticeCount();
    const r = engine.submitPending('auto');
    expect(r).toMatchObject({ ok: false, submitted: 0, busy: false, message: '待下载列表为空，未提交下载。' });
    expect(engine.getNotice()).toBeNull();
    expect(getNoticeCount()).toBe(before);
  });

  it('auto submit is silent while sweeping but still announces batch completion', async () => {
    const { engine, summaries, getNoticeCount } = createHarness({ downloadDelayMs: 5 });
    engine.addFromText(`https://x.com/a/status/${TW(1)}`);
    const before = getNoticeCount();

    const r = engine.submitPending('auto');
    expect(r).toMatchObject({ ok: true, submitted: 1, busy: false });
    expect(engine.pendingCount()).toBe(0);
    expect(engine.getNotice()).toBeNull();
    expect(getNoticeCount()).toBe(before);

    await waitFor(() => summaries.length === 1);
    expect(getNoticeCount()).toBe(before + 1);
    expect(engine.getNotice()?.level).toBe('success');
    expect(engine.getNotice()?.text).toContain('本批 1 条下载完成');
  });

  it('clears the pending list immediately on submit and downloads everything in the background', async () => {
    const { engine, summaries, pendingChanges, state } = createHarness({ downloadDelayMs: 10 });
    engine.addFromText(`https://x.com/a/status/${TW(1)}\nhttps://x.com/a/status/${TW(2)}\nhttps://x.com/a/status/${TW(4)}`);
    const r = engine.submitPending('hotkey');
    expect(r).toMatchObject({ ok: true, submitted: 3, busy: false });
    expect(r.batchId).toBeTruthy();
    expect(engine.pendingCount()).toBe(0); // cleared right away
    expect(pendingChanges.at(-1)).toBe(0);

    await waitFor(() => summaries.length === 1);
    const s = summaries[0];
    // TW(1): 1 photo; TW(2): video+photo; TW(4): video+photo → 5 files, 3 tasks
    expect(s).toMatchObject({
      totalTasks: 3,
      totalFiles: 5,
      succeededTasks: 3,
      failedTasks: 0,
      succeededFiles: 5,
      failedFiles: 0,
    });
    expect(s.failures).toEqual([]);
    expect(engine.getLastSummary()).toEqual(s);
    expect(engine.getFailures()).toEqual([]);
    expect(engine.getNotice()?.level).toBe('success');
    expect(engine.getNotice()?.text).toContain('本批 3 条下载完成：成功 5 个文件，失败 0 个文件');

    const tasks = engine.finishedTasks();
    expect(tasks).toHaveLength(3);
    expect(tasks.every((t) => t.status === 'done')).toBe(true);
    for (const t of tasks) {
      for (const f of t.files) {
        expect(f.status).toBe('done');
        expect(f.savedPath).toContain(`tester_${t.tweetId}_${f.index}.${f.ext}`);
        expect(f.receivedBytes).toBe(100);
      }
    }
    // base name follows {screen}_{tweetId}_{index}
    const names = state.downloads.map((d) => `${d.baseName}.${d.ext}`).sort();
    expect(names).toContain(`tester_${TW(2)}_1.mp4`);
    expect(names).toContain(`tester_${TW(2)}_2.jpg`);
    expect(names).toContain(`tester_${TW(4)}_1.mp4`);
  });

  it('a parse failure is reported with its reason and does not block other tasks', async () => {
    const { engine, summaries } = createHarness({
      resolve: async (tweetId) => {
        if (tweetId === TW(2)) throw new PermanentError('解析失败（fxtwitter: 推文不存在；vxtwitter: HTTP 404）');
        if (tweetId === TW(3)) throw new NoMediaError('推文只包含 GIF（GIF/MP3 暂不支持）');
        return makeOutcome(tweetId, ['photo']);
      },
    });
    engine.addFromText([TW(1), TW(2), TW(3), TW(4)].map((id) => `https://x.com/u/status/${id}`).join('\n'));
    engine.submitPending('button');
    await waitFor(() => summaries.length === 1);
    const s = summaries[0];
    expect(s.totalTasks).toBe(4);
    expect(s.succeededTasks).toBe(2);
    expect(s.failedTasks).toBe(2);
    expect(s.succeededFiles).toBe(2);
    expect(s.failedFiles).toBe(0);
    expect(s.failures).toHaveLength(2);
    expect(s.failures.map((f) => f.tweetId).sort()).toEqual([TW(2), TW(3)]);
    const f2 = s.failures.find((f) => f.tweetId === TW(2))!;
    expect(f2.reason).toContain('推文不存在');
    expect(f2.tweetUrl).toBe(`https://x.com/u/status/${TW(2)}`);
    expect(s.failures.find((f) => f.tweetId === TW(3))!.reason).toContain('GIF');
    expect(s.failures.every((f) => f.batchId === s.batchId)).toBe(true);

    const failedTask = engine.finishedTasks().find((t) => t.tweetId === TW(2))!;
    expect(failedTask.status).toBe('failed');
    expect(failedTask.error).toContain('推文不存在');
    expect(engine.getFailures()).toHaveLength(2);
    expect(engine.getNotice()?.level).toBe('warn');
    expect(engine.getNotice()?.text).toContain('解析失败 2 条推文');
  });

  it('one failed file inside a multi-media tweet yields partial status + a failure entry with media index', async () => {
    const { engine, summaries, state } = createHarness({
      download: async (input) => {
        if (input.url === VIDEO_URL(1)) throw new RetryableError('HTTP 503 Service Unavailable');
        return { filePath: `C:\\dl\\${input.baseName}.${input.ext}`, fileName: `${input.baseName}.${input.ext}`, bytes: 10, attempts: 1 };
      },
    });
    engine.addFromText(`https://x.com/u/status/${TW(2)}`);
    engine.submitPending('button');
    await waitFor(() => summaries.length === 1);
    const s = summaries[0];
    expect(s).toMatchObject({ totalTasks: 1, totalFiles: 2, succeededTasks: 0, failedTasks: 1, succeededFiles: 1, failedFiles: 1 });
    expect(s.failures).toHaveLength(1);
    expect(s.failures[0]).toMatchObject({ tweetId: TW(2), mediaIndex: 1, mediaUrl: VIDEO_URL(1), reason: 'HTTP 503 Service Unavailable' });
    const task = engine.finishedTasks()[0];
    expect(task.status).toBe('partial');
    expect(task.files[0].status).toBe('failed');
    expect(task.files[0].error).toBe('HTTP 503 Service Unavailable');
    expect(task.files[1].status).toBe('done');
    expect(state.downloads.length).toBe(2);
    expect(engine.getNotice()?.level).toBe('warn');
  });

  it('records warnings (skipped GIF, fallback notes) on the task and batch summary', async () => {
    const { engine, summaries } = createHarness({
      resolve: async (tweetId) => ({
        ...makeOutcome(tweetId, ['photo']),
        skippedGif: 1,
        warnings: ['解析源 fxtwitter 失败（HTTP 503），已回退到 X GraphQL(游客)。'],
        source: 'x-graphql-guest',
      }),
    });
    engine.addFromText(`https://x.com/u/status/${TW(1)}`);
    engine.submitPending('button');
    await waitFor(() => summaries.length === 1);
    const task = engine.finishedTasks()[0];
    expect(task.source).toBe('x-graphql-guest');
    expect(task.warnings).toContain('解析源 fxtwitter 失败（HTTP 503），已回退到 X GraphQL(游客)。');
    expect(task.warnings.join('\n')).toContain('已跳过 1 个 GIF');
    expect(summaries[0].warnings.join('\n')).toContain('已回退到 X GraphQL(游客)');
    expect(summaries[0].warnings.join('\n')).toContain('GIF');
  });

  it('warns explicitly when submitting while a previous batch is still downloading', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { engine, summaries } = createHarness({
      resolve: async (tweetId) => {
        if (tweetId === TW(1)) await gate;
        return makeOutcome(tweetId, ['photo']);
      },
    });
    engine.addFromText(`https://x.com/u/status/${TW(1)}`);
    const first = engine.submitPending('button');
    expect(first.busy).toBe(false);
    await waitFor(() => engine.activeTasks().length === 1);

    engine.addFromText(`https://x.com/u/status/${TW(2)}`);
    const second = engine.submitPending('hotkey');
    expect(second).toMatchObject({ ok: true, submitted: 1, busy: true });
    expect(second.message).toContain('上一批仍在下载（1 个任务未完成）');
    expect(engine.getNotice()?.level).toBe('warn');
    expect(engine.getNotice()?.text).toContain('上一批仍在下载');
    expect(engine.pendingCount()).toBe(0);

    release();
    await waitFor(() => summaries.length === 2);
    const secondSummary = summaries.find((s) => s.batchId === second.batchId)!;
    expect(secondSummary.warnings.join('\n')).toContain('上一批仍在下载');
    expect(secondSummary.succeededFiles).toBe(1);
    expect(engine.activeTasks()).toHaveLength(0);
  });

  it('a new copy after submit goes into a fresh pending list', async () => {
    const { engine, summaries } = createHarness();
    engine.addFromText(`https://x.com/u/status/${TW(1)}`);
    engine.submitPending('button');
    await waitFor(() => summaries.length === 1);
    engine.addFromText(`https://x.com/u/status/${TW(1)}`); // same URL can be added again after submit
    expect(engine.pendingCount()).toBe(1);
    engine.submitPending('hotkey');
    await waitFor(() => summaries.length === 2);
    expect(engine.pendingCount()).toBe(0);
    expect(engine.allTasks()).toHaveLength(2);
  });
});

describe('DownloadEngine — concurrency limits', () => {
  it('caps parse concurrency at the limiter setting', async () => {
    const { engine, state, summaries } = createHarness({ parseConcurrency: 2, parseDelayMs: 8 });
    engine.addFromText(Array.from({ length: 8 }, (_, i) => `https://x.com/u/status/${TW(i)}`).join('\n'));
    engine.submitPending('button');
    await waitFor(() => summaries.length === 1);
    expect(state.parseMax).toBe(2);
    expect(state.parsed).toHaveLength(8);
    expect(summaries[0].totalTasks).toBe(8);
    expect(summaries[0].succeededTasks).toBe(8);
  });

  it('caps download concurrency at the limiter setting', async () => {
    const { engine, state, summaries } = createHarness({ parseConcurrency: 4, downloadConcurrency: 3, downloadDelayMs: 12 });
    // 5 tweets × 2 files = 10 downloads, cap 3
    engine.addFromText(Array.from({ length: 5 }, (_, i) => `https://x.com/u/status/${TW(i * 2)}`).join('\n'));
    engine.submitPending('button');
    await waitFor(() => summaries.length === 1);
    expect(state.downloads).toHaveLength(10);
    expect(state.downloadMax).toBe(3);
    expect(summaries[0].succeededFiles).toBe(10);
    expect(summaries[0].succeededTasks).toBe(5);
  });

  it('respects a custom (1,1) configuration', async () => {
    const { engine, state, summaries } = createHarness({ parseConcurrency: 1, downloadConcurrency: 1, parseDelayMs: 3, downloadDelayMs: 3 });
    engine.addFromText(Array.from({ length: 3 }, (_, i) => `https://x.com/u/status/${TW(i)}`).join('\n'));
    engine.submitPending('button');
    await waitFor(() => summaries.length === 1);
    expect(state.parseMax).toBe(1);
    expect(state.downloadMax).toBe(1);
  });
});

describe('DownloadEngine — housekeeping', () => {
  it('clears failures and finished tasks without touching active work', async () => {
    const { engine, summaries } = createHarness({
      resolve: async (tweetId) => {
        if (tweetId.endsWith('2')) throw new PermanentError('boom');
        return makeOutcome(tweetId, ['photo']);
      },
    });
    engine.addFromText([TW(1), TW(2)].map((id) => `https://x.com/u/status/${id}`).join('\n'));
    engine.submitPending('button');
    await waitFor(() => summaries.length === 1);
    expect(engine.getFailures()).toHaveLength(1);
    expect(engine.finishedTasks()).toHaveLength(2);
    expect(engine.clearFailures()).toBe(1);
    expect(engine.getFailures()).toEqual([]);
    expect(engine.clearFinishedTasks()).toBe(2);
    expect(engine.finishedTasks()).toHaveLength(0);
    expect(engine.allTasks()).toHaveLength(0);
    // last summary remains queryable
    expect(engine.getLastSummary()?.failedTasks).toBe(1);
  });

  it('restores initial pending items and failures from persistence', () => {
    const parseLimiter = new ConcurrencyLimiter(2);
    const downloadLimiter = new ConcurrencyLimiter(3);
    const engine = new DownloadEngine({
      resolver: { resolve: async () => makeOutcome(TW(1), ['photo']) },
      downloader: { download: async () => ({ filePath: 'x', fileName: 'x', bytes: 1, attempts: 1 }) },
      parseLimiter,
      downloadLimiter,
      initialPending: [{ tweetId: TW(9), url: `https://x.com/u/status/${TW(9)}`, addedAt: 5, via: 'clipboard' }],
      initialFailures: [
        { id: 'old', batchId: 'b-old', tweetId: TW(8), tweetUrl: `https://x.com/u/status/${TW(8)}`, reason: 'old failure', at: 1 },
      ],
    });
    expect(engine.getPending()).toEqual([{ tweetId: TW(9), url: `https://x.com/u/status/${TW(9)}`, screenName: undefined, addedAt: 5, via: 'clipboard' }]);
    expect(engine.getFailures()).toHaveLength(1);
    expect(engine.getFailures()[0].reason).toBe('old failure');
  });
});
