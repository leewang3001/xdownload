import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fsp } from 'node:fs';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadMediaFile, isAcceptableMediaContentType, parseContentLength } from '../src/core/download';
import { PermanentError, RetryableError } from '../src/core/errors';
import { FileNameAllocator } from '../src/core/naming';
import type { FetchLike, FetchInitLike, HttpResponseLike } from '../src/core/sources/types';

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
}

interface FakeResponseSpec {
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  body?: Uint8Array[];
  bodyText?: string;
}

function fakeResponse(spec: FakeResponseSpec): HttpResponseLike {
  const status = spec.status ?? 200;
  const headers = new Map(Object.entries(spec.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const bytes = spec.body ?? (spec.bodyText !== undefined ? [new TextEncoder().encode(spec.bodyText)] : []);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: spec.statusText ?? '',
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    text: async () => Buffer.from(Buffer.concat(bytes.map((b) => Buffer.from(b)))).toString('utf8'),
    json: async () => JSON.parse(Buffer.from(Buffer.concat(bytes.map((b) => Buffer.from(b)))).toString('utf8')),
    body: streamOf(bytes),
  };
}

function mediaResponse(payload: string, contentType = 'video/mp4'): HttpResponseLike {
  const bytes = new TextEncoder().encode(payload);
  return fakeResponse({
    status: 200,
    headers: { 'content-type': contentType, 'content-length': String(bytes.byteLength) },
    body: [bytes],
  });
}

let dir: string;
const fastRetry = { sleep: async () => {}, random: () => 0 };
const baseInput = () => ({
  url: 'https://video.twimg.com/ext/1080.mp4?tag=1',
  ext: 'mp4',
  directory: dir,
  baseName: 'NASAArtemis_2137973761336905920_1',
  fileId: 'f1',
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xdownload-test-'));
});

afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true });
});

describe('content type helpers', () => {
  it('accepts media and generic binary types, rejects HTML/JSON', () => {
    expect(isAcceptableMediaContentType('video/mp4')).toBe(true);
    expect(isAcceptableMediaContentType('image/jpeg; charset=utf-8')).toBe(true);
    expect(isAcceptableMediaContentType('application/octet-stream')).toBe(true);
    expect(isAcceptableMediaContentType('application/mp4')).toBe(true);
    expect(isAcceptableMediaContentType('')).toBe(true);
    expect(isAcceptableMediaContentType('text/html; charset=utf-8')).toBe(false);
    expect(isAcceptableMediaContentType('application/json')).toBe(false);
    expect(isAcceptableMediaContentType('text/plain')).toBe(false);
  });

  it('parses content-length', () => {
    expect(parseContentLength('123')).toBe(123);
    expect(parseContentLength('0')).toBeUndefined();
    expect(parseContentLength('-5')).toBeUndefined();
    expect(parseContentLength('abc')).toBeUndefined();
    expect(parseContentLength(null)).toBeUndefined();
  });
});

describe('downloadMediaFile', () => {
  it('streams to a .part file, renames on success and reports progress', async () => {
    const allocator = new FileNameAllocator(() => false);
    const progress: number[] = [];
    let seenInit: FetchInitLike | undefined;
    const fetch: FetchLike = async (_url, init) => {
      seenInit = init;
      return mediaResponse('hello-video-bytes');
    };
    const result = await downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry }, {
      onProgress: (p) => progress.push(p.receivedBytes),
    });
    expect(result.fileName).toBe('NASAArtemis_2137973761336905920_1.mp4');
    expect(result.bytes).toBe(17);
    expect(result.attempts).toBe(1);
    expect(await fsp.readFile(result.filePath, 'utf8')).toBe('hello-video-bytes');
    const files = await fsp.readdir(dir);
    expect(files).toEqual(['NASAArtemis_2137973761336905920_1.mp4']);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(17);
    expect(seenInit?.headers?.['referer']).toBe('https://x.com/');
    expect(seenInit?.signal).toBeDefined();
  });

  it('never overwrites an existing file (appends -2)', async () => {
    await fsp.writeFile(join(dir, 'NASAArtemis_2137973761336905920_1.mp4'), 'old');
    const allocator = new FileNameAllocator((p) => existsSync(p));
    const fetch: FetchLike = async () => mediaResponse('new-content');
    const result = await downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry });
    expect(result.fileName).toBe('NASAArtemis_2137973761336905920_1-2.mp4');
    expect(await fsp.readFile(join(dir, 'NASAArtemis_2137973761336905920_1.mp4'), 'utf8')).toBe('old');
    expect(await fsp.readFile(result.filePath, 'utf8')).toBe('new-content');
  });

  it('gives two concurrent downloads of the same name distinct files', async () => {
    const allocator = new FileNameAllocator(() => false);
    const fetch: FetchLike = async () => mediaResponse('data');
    const [a, b] = await Promise.all([
      downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry }),
      downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry }),
    ]);
    expect(new Set([a.fileName, b.fileName]).size).toBe(2);
    expect((await fsp.readdir(dir)).sort()).toEqual([a.fileName, b.fileName].sort());
  });

  it('retries HTTP 503 and succeeds on a later attempt', async () => {
    const allocator = new FileNameAllocator(() => false);
    let calls = 0;
    const delays: number[] = [];
    const fetch: FetchLike = async () => {
      calls += 1;
      if (calls < 3) return fakeResponse({ status: 503, statusText: 'Service Unavailable' });
      return mediaResponse('ok');
    };
    const result = await downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry }, {
      onRetry: (info) => delays.push(info.delayMs),
    });
    expect(calls).toBe(3);
    expect(result.attempts).toBe(3);
    expect(delays).toEqual([1000, 2000]);
    expect((await fsp.readdir(dir))).toEqual(['NASAArtemis_2137973761336905920_1.mp4']);
  });

  it('does not retry 404 and cleans up the .part file + allocation', async () => {
    const allocator = new FileNameAllocator(() => false);
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return fakeResponse({ status: 404, statusText: 'Not Found' });
    };
    await expect(downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry })).rejects.toThrowError(/404/);
    expect(calls).toBe(1);
    expect(await fsp.readdir(dir)).toEqual([]);
    // The name was released, so it can be allocated again
    expect(allocator.allocate(dir, baseInput().baseName, 'mp4')).toBe(join(dir, 'NASAArtemis_2137973761336905920_1.mp4'));
  });

  it('fails permanently on an HTML response without retrying', async () => {
    const allocator = new FileNameAllocator(() => false);
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return fakeResponse({ status: 200, headers: { 'content-type': 'text/html' }, bodyText: '<html>oops</html>' });
    };
    const err = await downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry }).catch((e) => e);
    expect(err).toBeInstanceOf(PermanentError);
    expect(String(err.message)).toContain('非媒体内容');
    expect(calls).toBe(1);
    expect(await fsp.readdir(dir)).toEqual([]);
  });

  it('fails permanently on an empty body', async () => {
    const allocator = new FileNameAllocator(() => false);
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return fakeResponse({ status: 200, headers: { 'content-type': 'video/mp4' }, body: [] });
    };
    await expect(downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry })).rejects.toThrowError(/0 字节/);
    expect(calls).toBe(1);
    expect(await fsp.readdir(dir)).toEqual([]);
  });

  it('retries an incomplete body 3 times and then fails, removing the .part file', async () => {
    const allocator = new FileNameAllocator(() => false);
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return fakeResponse({
        status: 200,
        headers: { 'content-type': 'video/mp4', 'content-length': '100' },
        body: [new TextEncoder().encode('short')],
      });
    };
    const err = await downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry }).catch((e) => e);
    expect(err).toBeInstanceOf(RetryableError);
    expect(String(err.message)).toContain('下载不完整');
    expect(calls).toBe(4);
    expect(await fsp.readdir(dir)).toEqual([]);
  });

  it('retries a network error thrown by fetch', async () => {
    const allocator = new FileNameAllocator(() => false);
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('reset'), { code: 'ECONNRESET' });
      return mediaResponse('second');
    };
    const result = await downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry });
    expect(calls).toBe(2);
    expect(result.attempts).toBe(2);
    expect(await fsp.readFile(result.filePath, 'utf8')).toBe('second');
  });

  it('cleans up and rethrows when the response has no body stream', async () => {
    const allocator = new FileNameAllocator(() => false);
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return { ...mediaResponse('x'), body: null };
    };
    await expect(downloadMediaFile(baseInput(), { fetch, allocator, ...fastRetry })).rejects.toThrowError(/内容流/);
    expect(calls).toBe(1);
    expect(await fsp.readdir(dir)).toEqual([]);
  });

  it('creates the destination directory when missing', async () => {
    const nested = join(dir, 'a', 'b', 'c');
    const allocator = new FileNameAllocator(() => false);
    const fetch: FetchLike = async () => mediaResponse('nested');
    const result = await downloadMediaFile({ ...baseInput(), directory: nested }, { fetch, allocator, ...fastRetry });
    expect(result.filePath.startsWith(nested)).toBe(true);
    expect(await fsp.readFile(result.filePath, 'utf8')).toBe('nested');
  });
});
