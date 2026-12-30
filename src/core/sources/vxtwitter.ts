import { PermanentError, httpError, toAppError } from '../errors';
import { mapVxResponse } from '../media';
import type { ResolveOutcome } from '../types';
import { requestSignal, type SourceContext } from './types';
import type { TweetRef } from './fxtwitter';

export const VX_API_BASE = 'https://api.vxtwitter.com';

/**
 * Best-effort tertiary source. api.vxtwitter.com is frequently behind Cloudflare, so
 * failures here are reported like any other source failure.
 */
export async function fetchVxTweet(ctx: SourceContext, tweet: TweetRef): Promise<ResolveOutcome> {
  let res;
  try {
    res = await ctx.fetch(`${VX_API_BASE}/status/${encodeURIComponent(tweet.tweetId)}`, {
      headers: {
        accept: 'application/json',
        'user-agent': ctx.userAgent,
      },
      signal: requestSignal(ctx),
    });
  } catch (err) {
    throw toAppError(err);
  }
  if (!res.ok) {
    if (res.status === 403 || res.status === 503) {
      throw new PermanentError(`vxtwitter 被 Cloudflare 拦截或无权限（HTTP ${res.status}）`, res.status);
    }
    throw httpError(res.status, res.statusText);
  }
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new PermanentError('vxtwitter 返回了网页（可能被 Cloudflare 拦截）');
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new PermanentError('vxtwitter 返回了无效 JSON');
  }
  const parsed = mapVxResponse(data, tweet.tweetId, tweet.screenName);
  return { ...parsed, source: 'vxtwitter' };
}
