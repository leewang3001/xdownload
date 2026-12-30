// Pure mapping from third-party/X API JSON into ParsedMedia.
// - Video: highest-bitrate MP4 variant (HLS/m3u8 is ignored).
// - Photo: original image (?name=orig).
// - GIF/MP3/audio: out of scope, skipped with a warning/counter.
import { NoMediaError, PermanentError } from './errors';
import type { ParsedMedia, ResolvedMedia } from './types';

export interface VariantLike {
  url?: unknown;
  bitrate?: unknown;
  content_type?: unknown;
  container?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function isMp4Candidate(variant: VariantLike | null | undefined): boolean {
  if (!variant || typeof variant !== 'object') return false;
  const url = asString(variant.url);
  if (!url) return false;
  if (/\.m3u8(\?|#|$)/i.test(url)) return false;
  const contentType = (asString(variant.content_type) ?? '').toLowerCase();
  const container = (asString(variant.container) ?? '').toLowerCase();
  if (contentType.includes('mpegurl')) return false;
  if (container === 'm3u8') return false;
  if (contentType.startsWith('video/mp4') || contentType === 'application/mp4') return true;
  if (container === 'mp4') return true;
  return /\.mp4(\?|#|$)/i.test(url);
}

/** Pick the MP4 candidate with the highest bitrate (first one wins on ties). */
export function selectBestMp4(variants: Array<VariantLike | null | undefined>): { url: string; bitrate: number } | null {
  let best: { url: string; bitrate: number } | null = null;
  for (const variant of variants ?? []) {
    if (!isMp4Candidate(variant)) continue;
    const url = asString(variant?.url);
    if (!url) continue;
    const bitrate = asNumber(variant?.bitrate) ?? 0;
    if (!best || bitrate > best.bitrate) best = { url, bitrate };
  }
  return best;
}

/** Force the original size for pbs.twimg.com images. */
export function withOrigPhotoParam(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() === 'pbs.twimg.com') {
      parsed.searchParams.set('name', 'orig');
      return parsed.toString();
    }
    return url;
  } catch {
    return url;
  }
}

export function guessExtFromUrl(url: string, fallback: string): string {
  try {
    const pathname = new URL(url).pathname;
    const m = /\.([A-Za-z0-9]{2,5})$/.exec(pathname);
    if (m) {
      const ext = m[1].toLowerCase();
      return ext === 'jpeg' ? 'jpg' : ext;
    }
  } catch {
    /* fallthrough */
  }
  return fallback;
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function makePhoto(index: number, rawUrl: string, width?: number, height?: number): ResolvedMedia | null {
  if (!isHttpUrl(rawUrl)) return null;
  const url = withOrigPhotoParam(rawUrl);
  return { index, kind: 'photo', url, ext: guessExtFromUrl(url, 'jpg'), width, height };
}

// ---------------------------------------------------------------------------
// fxtwitter (primary public source)
// ---------------------------------------------------------------------------

export function mapFxTweet(data: unknown, tweetId: string, fallbackScreenName?: string): ParsedMedia {
  const root = asRecord(data);
  if (!root) throw new PermanentError('fxtwitter 返回了无法解析的数据');
  const tweet = asRecord(root.tweet);
  if (!tweet) {
    const message = asString(root.message);
    throw new PermanentError(message ? `fxtwitter: ${message}` : 'fxtwitter 返回数据中没有推文');
  }
  const author = asRecord(tweet.author);
  const screenName = asString(author?.screen_name) ?? fallbackScreenName ?? 'x';
  const media = asRecord(tweet.media);
  const allRaw = Array.isArray(media?.all) ? (media!.all as unknown[]) : [];
  // Some responses may omit `media.all` but provide videos/photos separately.
  const fallbackList: unknown[] = [];
  if (allRaw.length === 0) {
    if (Array.isArray(media?.videos)) fallbackList.push(...media!.videos);
    if (Array.isArray(media?.photos)) fallbackList.push(...media!.photos);
  }
  const list = allRaw.length > 0 ? allRaw : fallbackList;

  const items: ResolvedMedia[] = [];
  const warnings: string[] = [];
  let skippedGif = 0;

  list.forEach((entry, i) => {
    const m = asRecord(entry);
    if (!m) return;
    const index = i + 1;
    const type = (asString(m.type) ?? '').toLowerCase();
    if (type === 'photo' || type === 'image') {
      const url = asString(m.url);
      if (!url) {
        warnings.push(`第 ${index} 个媒体（图片）缺少地址，已跳过`);
        return;
      }
      const photo = makePhoto(index, url, asNumber(m.width), asNumber(m.height));
      if (photo) items.push(photo);
      else warnings.push(`第 ${index} 个媒体（图片）地址无效，已跳过`);
      return;
    }
    if (type === 'video') {
      const candidates: VariantLike[] = [];
      if (Array.isArray(m.variants)) candidates.push(...(m.variants as VariantLike[]));
      if (Array.isArray(m.formats)) candidates.push(...(m.formats as VariantLike[]));
      const direct = asString(m.url);
      if (direct) candidates.push({ url: direct, content_type: m.format });
      const best = selectBestMp4(candidates);
      if (!best) {
        warnings.push(`第 ${index} 个媒体（视频）没有可用的 MP4 流（可能只提供 HLS），已跳过`);
        return;
      }
      const durationSec = asNumber(m.duration);
      items.push({
        index,
        kind: 'video',
        url: best.url,
        ext: 'mp4',
        bitrate: best.bitrate,
        width: asNumber(m.width),
        height: asNumber(m.height),
        durationMs: durationSec !== undefined ? Math.round(durationSec * 1000) : undefined,
        thumbnailUrl: asString(m.thumbnail_url),
      });
      return;
    }
    if (type === 'gif') {
      skippedGif += 1;
      return;
    }
    warnings.push(`第 ${index} 个媒体类型「${type || '未知'}」暂不支持，已跳过`);
  });

  if (items.length === 0) {
    throw new NoMediaError(
      skippedGif > 0 ? '推文只包含 GIF（GIF/MP3 暂不支持）' : '推文不含可下载的视频或图片',
    );
  }
  return { tweetId, screenName, items, skippedGif, warnings };
}

// ---------------------------------------------------------------------------
// X GraphQL TweetResultByRestId (guest or cookie-authenticated)
// ---------------------------------------------------------------------------

export function extractGraphqlTweet(data: unknown): Record<string, unknown> {
  const root = asRecord(data);
  if (!root) throw new PermanentError('X GraphQL 返回了无法解析的数据');
  const dataNode = asRecord(root.data);
  const tweetResult = asRecord(dataNode?.tweetResult);
  let result = asRecord(tweetResult?.result);
  if (!result) {
    if (Array.isArray(root.errors) && root.errors.length > 0) {
      const first = asRecord(root.errors[0]);
      const message = asString(first?.message) ?? '未知错误';
      throw new PermanentError(`X GraphQL: ${message}`);
    }
    throw new PermanentError('X GraphQL 未返回推文数据');
  }
  if (result.__typename === 'TweetWithVisibilityResults') {
    result = asRecord(result.tweet) ?? result;
  }
  if (!asRecord(result.legacy)) {
    const typename = asString(result.__typename) ?? '未知类型';
    throw new NoMediaError(`推文不可用（${typename}）：可能已删除、受限或需要登录`);
  }
  return result;
}

export function mapXGraphqlTweet(data: unknown, tweetId: string, fallbackScreenName?: string): ParsedMedia {
  const result = extractGraphqlTweet(data);
  const legacy = asRecord(result.legacy)!;
  const core = asRecord(result.core);
  const userResult = asRecord(asRecord(core?.user_results)?.result);
  const userCore = asRecord(userResult?.core);
  const userLegacy = asRecord(userResult?.legacy);
  const screenName =
    asString(userCore?.screen_name) ?? asString(userLegacy?.screen_name) ?? fallbackScreenName ?? 'x';

  const extended = asRecord(legacy.extended_entities);
  const entities = asRecord(legacy.entities);
  const mediaRaw = Array.isArray(extended?.media)
    ? (extended!.media as unknown[])
    : Array.isArray(entities?.media)
      ? (entities!.media as unknown[])
      : [];

  const items: ResolvedMedia[] = [];
  const warnings: string[] = [];
  let skippedGif = 0;

  mediaRaw.forEach((entry, i) => {
    const m = asRecord(entry);
    if (!m) return;
    const index = i + 1;
    const type = (asString(m.type) ?? '').toLowerCase();
    const mediaUrl = asString(m.media_url_https) ?? asString(m.media_url);
    const info = asRecord(m.original_info);
    const width = asNumber(info?.width);
    const height = asNumber(info?.height);

    if (type === 'photo') {
      if (!mediaUrl) {
        warnings.push(`第 ${index} 个媒体（图片）缺少地址，已跳过`);
        return;
      }
      const photo = makePhoto(index, mediaUrl, width, height);
      if (photo) items.push(photo);
      return;
    }
    if (type === 'video') {
      const videoInfo = asRecord(m.video_info);
      const variants = Array.isArray(videoInfo?.variants) ? (videoInfo!.variants as VariantLike[]) : [];
      const best = selectBestMp4(variants);
      if (!best) {
        warnings.push(`第 ${index} 个媒体（视频）没有可用的 MP4 流（可能只提供 HLS），已跳过`);
        return;
      }
      const durationMs = asNumber(videoInfo?.duration_millis);
      items.push({
        index,
        kind: 'video',
        url: best.url,
        ext: 'mp4',
        bitrate: best.bitrate,
        width,
        height,
        durationMs,
        thumbnailUrl: mediaUrl,
      });
      return;
    }
    if (type === 'animated_gif' || type === 'gif') {
      skippedGif += 1;
      return;
    }
    warnings.push(`第 ${index} 个媒体类型「${type || '未知'}」暂不支持，已跳过`);
  });

  if (items.length === 0) {
    throw new NoMediaError(
      skippedGif > 0 ? '推文只包含 GIF（GIF/MP3 暂不支持）' : '推文不含可下载的视频或图片',
    );
  }
  return { tweetId, screenName, items, skippedGif, warnings };
}

// ---------------------------------------------------------------------------
// vxtwitter (best-effort fallback)
// ---------------------------------------------------------------------------

export function mapVxResponse(data: unknown, tweetId: string, fallbackScreenName?: string): ParsedMedia {
  const root = asRecord(data);
  if (!root) throw new PermanentError('vxtwitter 返回了无法解析的数据');
  const error = asString(root.error);
  if (error) throw new PermanentError(`vxtwitter: ${error}`);
  const screenName = asString(root.user_screen_name) ?? fallbackScreenName ?? 'x';

  const items: ResolvedMedia[] = [];
  const warnings: string[] = [];
  let skippedGif = 0;

  const mediaExtended = Array.isArray(root.media_extended) ? (root.media_extended as unknown[]) : [];
  if (mediaExtended.length > 0) {
    mediaExtended.forEach((entry, i) => {
      const m = asRecord(entry);
      if (!m) return;
      const index = i + 1;
      const type = (asString(m.type) ?? '').toLowerCase();
      const url = asString(m.url);
      if (type === 'image' || type === 'photo') {
        if (!url) {
          warnings.push(`第 ${index} 个媒体（图片）缺少地址，已跳过`);
          return;
        }
        const photo = makePhoto(index, url, asNumber(m.width), asNumber(m.height));
        if (photo) items.push(photo);
        return;
      }
      if (type === 'video') {
        if (!url || !isMp4Candidate({ url })) {
          warnings.push(`第 ${index} 个媒体（视频）没有可用的 MP4 流（可能只提供 HLS），已跳过`);
          return;
        }
        items.push({
          index,
          kind: 'video',
          url,
          ext: 'mp4',
          bitrate: asNumber(m.bitrate),
          width: asNumber(m.width),
          height: asNumber(m.height),
          durationMs: asNumber(m.duration_millis),
          thumbnailUrl: asString(m.thumbnail_url),
        });
        return;
      }
      if (type === 'gif') {
        skippedGif += 1;
        return;
      }
      warnings.push(`第 ${index} 个媒体类型「${type || '未知'}」暂不支持，已跳过`);
    });
  } else if (Array.isArray(root.mediaURLs) && root.mediaURLs.length > 0) {
    (root.mediaURLs as unknown[]).forEach((entry, i) => {
      const url = asString(entry);
      if (!url) return;
      const index = i + 1;
      if (/\.m3u8(\?|#|$)/i.test(url) || /\.gif(\?|#|$)/i.test(url)) {
        skippedGif += 1;
        return;
      }
      if (isMp4Candidate({ url })) {
        items.push({ index, kind: 'video', url, ext: 'mp4' });
        return;
      }
      const photo = makePhoto(index, url);
      if (photo) items.push(photo);
    });
  }

  if (items.length === 0) {
    throw new NoMediaError(
      skippedGif > 0 ? '推文只包含 GIF（GIF/MP3 暂不支持）' : '推文不含可下载的视频或图片',
    );
  }
  return { tweetId, screenName, items, skippedGif, warnings };
}
