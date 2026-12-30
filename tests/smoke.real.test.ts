/**
 * Real-network smoke test against the live fxtwitter API and X CDN.
 *
 * Skipped by default so `pnpm test` never depends on the internet:
 *   PowerShell: $env:XDOWNLOAD_SMOKE='1'; pnpm run smoke:real
 *
 * If your machine needs an HTTP proxy, set HTTPS_PROXY / HTTP_PROXY and
 * NODE_USE_ENV_PROXY=1 before running (Node's built-in fetch honors them).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadMediaFile } from '../src/core/download';
import { FileNameAllocator, buildMediaBaseName } from '../src/core/naming';
import { TweetResolver } from '../src/core/sources/resolver';
import type { FetchInitLike, FetchLike, HttpResponseLike } from '../src/core/sources/types';

const SMOKE = process.env.XDOWNLOAD_SMOKE === '1';

const nodeFetch: FetchLike = async (url, init) => {
  const response = await fetch(url, init as RequestInit);
  return response as unknown as HttpResponseLike;
};

const VIDEO_TWEET_ID = process.env.XDOWNLOAD_SMOKE_VIDEO_ID ?? '2137973761336905920';
const PHOTO_TWEET_ID = process.env.XDOWNLOAD_SMOKE_PHOTO_ID ?? '2138009661886365950';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'xdownload-smoke-'));
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  for (const dir of tempDirs) {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe.skipIf(!SMOKE)('real network smoke (fxtwitter + X CDN)', () => {
  it('resolves the sample video tweet and selects the highest-bitrate mp4', async () => {
    const resolver = new TweetResolver({ fetch: nodeFetch, retries: 2, baseDelayMs: 500 });
    const out = await resolver.resolve({ tweetId: VIDEO_TWEET_ID });
    expect(['fxtwitter', 'x-graphql-guest', 'vxtwitter']).toContain(out.source);
    const video = out.items.find((i) => i.kind === 'video');
    expect(video, JSON.stringify(out.items)).toBeTruthy();
    expect(video!.url).toMatch(/\.mp4(\?|$)/);
    expect(video!.url).not.toContain('.m3u8');
    expect(video!.bitrate ?? 0).toBeGreaterThan(0);
    console.log(`[smoke] video resolved via ${out.source}: ${video!.url} (${video!.bitrate} bps)`);
  }, 120_000);

  it('downloads the resolved video to disk with a .part temp file and final name', async () => {
    const resolver = new TweetResolver({ fetch: nodeFetch, retries: 2, baseDelayMs: 500 });
    const out = await resolver.resolve({ tweetId: VIDEO_TWEET_ID });
    const video = out.items.find((i) => i.kind === 'video');
    expect(video).toBeTruthy();
    const dir = makeTempDir();
    const baseName = buildMediaBaseName({
      screenName: out.screenName ?? 'unknown',
      tweetId: out.tweetId,
      mediaIndex: video!.index,
    });
    const result = await downloadMediaFile(
      { url: video!.url, ext: video!.ext, directory: dir, baseName, fileId: 'smoke' },
      { fetch: nodeFetch, allocator: new FileNameAllocator((p) => existsSync(p)), retries: 2, baseDelayMs: 500 },
    );
    expect(result.bytes).toBeGreaterThan(1000);
    expect(result.fileName).toBe(`${baseName}.${video!.ext}`);
    expect(existsSync(result.filePath)).toBe(true);
    expect(existsSync(`${result.filePath}.part`)).toBe(false);
    const stat = await fsp.stat(result.filePath);
    expect(stat.size).toBe(result.bytes);
    console.log(`[smoke] downloaded ${result.bytes} bytes → ${result.filePath}`);
  }, 180_000);

  it('resolves the sample photo tweet with the original-size image URL', async () => {
    const resolver = new TweetResolver({ fetch: nodeFetch, retries: 2, baseDelayMs: 500 });
    const out = await resolver.resolve({ tweetId: PHOTO_TWEET_ID });
    const photo = out.items.find((i) => i.kind === 'photo');
    expect(photo, JSON.stringify(out.items)).toBeTruthy();
    expect(photo!.url).toContain('pbs.twimg.com');
    expect(photo!.url).toMatch(/name=orig/);
    console.log(`[smoke] photo resolved via ${out.source}: ${photo!.url}`);
  }, 120_000);
});
