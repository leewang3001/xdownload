import { PermanentError, httpError, toAppError } from '../errors';
import { mapFxTweet } from '../media';
import type { ResolveOutcome } from '../types';
import { requestSignal, type SourceContext } from './types';

export const FX_API_BASE = 'https://api.fxtwitter.com';

export interface TweetRef {
  tweetId: string;
  screenName?: string;
}

export function fxApiUrl(tweet: TweetRef): string {
  const handle =
    tweet.screenName && /^[A-Za-z0-9_]{1,15}$/.test(tweet.screenName) ? tweet.screenName : 'i';
  return `${FX_API_BASE}/${handle}/status/${encodeURIComponent(tweet.tweetId)}`;
}

/** Primary public source: fxtwitter JSON API. */
export async function fetchFxTweet(ctx: SourceContext, tweet: TweetRef): Promise<ResolveOutcome> {
  let res;
  try {
    res = await ctx.fetch(fxApiUrl(tweet), {
      headers: {
        accept: 'application/json',
        'user-agent': ctx.userAgent,
        'accept-language': 'en-US,en;q=0.9',
      },
      signal: requestSignal(ctx),
    });
  } catch (err) {
    throw toAppError(err);
  }
  if (!res.ok) {
    throw httpError(res.status, res.statusText);
  }
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new PermanentError('fxtwitter 返回了网页而非 JSON（可能被 Cloudflare 拦截）');
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new PermanentError('fxtwitter 返回了无效 JSON');
  }
  const parsed = mapFxTweet(data, tweet.tweetId, tweet.screenName);
  return { ...parsed, source: 'fxtwitter' };
}
