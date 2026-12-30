import { createWriteStream, promises as fsp } from 'node:fs';
import { basename } from 'node:path';
import { once } from 'node:events';
import { PermanentError, RetryableError, errorMessage, httpError, toAppError } from './errors';
import type { FileNameAllocator } from './naming';
import { withRetry } from './retry';
import type { FetchLike } from './sources/types';
import type { LogLevel } from './types';
import { DEFAULT_USER_AGENT } from './sources/resolver';

export interface DownloadInput {
  url: string;
  ext: string;
  directory: string;
  baseName: string;
  fileId: string;
  headers?: Record<string, string>;
}

export interface DownloadProgress {
  receivedBytes: number;
  totalBytes?: number;
}

export interface DownloadHooks {
  onProgress?: (progress: DownloadProgress) => void;
  onRetry?: (info: { attempt: number; delayMs: number; reason: string }) => void;
}

export interface DownloadDeps {
  fetch: FetchLike;
  allocator: FileNameAllocator;
  retries?: number;
  baseDelayMs?: number;
  jitterRatio?: number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Whole-request timeout (connect + body). Default 30 minutes. */
  timeoutMs?: number;
  log?: (level: LogLevel, message: string) => void;
}

export interface DownloadResult {
  filePath: string;
  fileName: string;
  bytes: number;
  attempts: number;
}

const ACCEPTABLE_CONTENT_TYPES = new Set([
  'application/octet-stream',
  'binary/octet-stream',
  'application/mp4',
  'application/x-mp4',
]);

/** video/*, image/* and generic binary types are accepted; HTML/JSON/text are rejected. */
export function isAcceptableMediaContentType(contentType: string): boolean {
  const ct = contentType.split(';')[0].trim().toLowerCase();
  if (!ct) return true;
  if (ct.startsWith('video/') || ct.startsWith('image/')) return true;
  if (ACCEPTABLE_CONTENT_TYPES.has(ct)) return true;
  return false;
}

export function parseContentLength(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  if (!/^\d+$/.test(value.trim())) return undefined;
  const n = Number(value.trim());
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

async function removeFile(path: string): Promise<void> {
  try {
    await fsp.rm(path, { force: true });
  } catch {
    /* best effort */
  }
}

interface StreamBody {
  getReader(): ReadableStreamDefaultReader<Uint8Array>;
}

async function writeBodyToFile(
  body: StreamBody | null | undefined,
  partPath: string,
  onBytes: (received: number) => void,
): Promise<number> {
  if (!body || typeof body.getReader !== 'function') {
    throw new PermanentError('下载响应没有可读取的内容流');
  }
  const out = createWriteStream(partPath, { flags: 'w' });
  const streamState: { error: Error | null } = { error: null };
  out.on('error', (err: Error) => {
    streamState.error = err;
  });
  let received = 0;
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        if (streamState.error) throw streamState.error;
        received += value.byteLength;
        const chunk = Buffer.from(value.buffer as ArrayBuffer, value.byteOffset, value.byteLength);
        const ok = out.write(chunk);
        if (!ok) {
          await once(out, 'drain');
        }
        if (streamState.error) throw streamState.error;
        onBytes(received);
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
    return received;
  } catch (err) {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    out.destroy();
    await Promise.race([
      once(out, 'close').catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 500)),
    ]);
    throw toAppError(err);
  }
}

/**
 * Download one media URL:
 *  - allocate a non-clashing file name in `directory`
 *  - stream into `<file>.part`
 *  - verify content type / non-empty / content-length
 *  - retry transient failures with exponential backoff + jitter (3 retries by default)
 *  - rename .part -> final only after success; always clean up .part on failure
 */
export async function downloadMediaFile(
  input: DownloadInput,
  deps: DownloadDeps,
  hooks: DownloadHooks = {},
): Promise<DownloadResult> {
  await fsp.mkdir(input.directory, { recursive: true });
  const filePath = deps.allocator.allocate(input.directory, input.baseName, input.ext);
  const partPath = `${filePath}.part`;
  const timeoutMs = deps.timeoutMs ?? 30 * 60 * 1000;
  let bytes = 0;
  let attempts = 0;

  try {
    await withRetry(
      async (attempt) => {
        attempts = attempt;
        await removeFile(partPath);
        hooks.onProgress?.({ receivedBytes: 0 });

        let res;
        try {
          res = await deps.fetch(input.url, {
            headers: {
              'user-agent': DEFAULT_USER_AGENT,
              referer: 'https://x.com/',
              accept: '*/*',
              ...input.headers,
            },
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (err) {
          throw toAppError(err);
        }
        if (!res.ok) throw httpError(res.status, res.statusText);

        const contentType = res.headers.get('content-type') ?? '';
        if (!isAcceptableMediaContentType(contentType)) {
          throw new PermanentError(`下载地址返回了非媒体内容（${contentType.split(';')[0].trim()}），可能链接已失效`);
        }
        const total = parseContentLength(res.headers.get('content-length'));
        hooks.onProgress?.({ receivedBytes: 0, totalBytes: total });

        const received = await writeBodyToFile(res.body, partPath, (n) => {
          hooks.onProgress?.({ receivedBytes: n, totalBytes: total });
        });
        if (received === 0) {
          throw new PermanentError('下载内容为空（0 字节）');
        }
        if (total !== undefined && total > 0 && received !== total) {
          throw new RetryableError(`下载不完整：已接收 ${received}/${total} 字节`);
        }
        bytes = received;
      },
      {
        retries: deps.retries ?? 3,
        baseDelayMs: deps.baseDelayMs ?? 1000,
        jitterRatio: deps.jitterRatio,
        random: deps.random,
        sleep: deps.sleep,
        onRetry: (info) => {
          const reason = errorMessage(info.error);
          deps.log?.(
            'warn',
            `下载 ${input.baseName}.${input.ext} 第 ${info.attempt} 次尝试失败：${reason}；${info.delayMs}ms 后重试`,
          );
          hooks.onRetry?.({ attempt: info.attempt, delayMs: info.delayMs, reason });
        },
      },
    );

    await fsp.rename(partPath, filePath);
    return { filePath, fileName: basename(filePath), bytes, attempts };
  } catch (err) {
    await removeFile(partPath);
    deps.allocator.release(filePath);
    throw toAppError(err);
  }
}
