import { describe, expect, it } from 'vitest';
import { TweetResolver } from '../src/core/sources/resolver';
import { FX_API_BASE } from '../src/core/sources/fxtwitter';
import { VX_API_BASE } from '../src/core/sources/vxtwitter';
import { X_GUEST_ACTIVATE_URL } from '../src/core/sources/xgraphql';
import type { CookieInfo, FetchInitLike, FetchLike, HttpResponseLike } from '../src/core/sources/types';

const TWEET_ID = '2137973761336905920';

function jsonResponse(data: unknown, status = 200): HttpResponseLike {
  const body = JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 404 ? 'Not Found' : status === 403 ? 'Forbidden' : 'OK',
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => body,
    json: async () => JSON.parse(body),
    body: null,
  };
}

function htmlResponse(status = 200): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'OK',
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/html' : null) },
    text: async () => '<html>Just a moment...</html>',
    json: async () => {
      throw new Error('not json');
    },
    body: null,
  };
}

function fxVideo(tweetId = TWEET_ID) {
  return {
    code: 200,
    message: 'OK',
    tweet: {
      author: { screen_name: 'NASAArtemis' },
      media: {
        all: [
          {
            type: 'video',
            duration: 27.5,
            width: 1920,
            height: 1080,
            variants: [
              { url: 'https://video.twimg.com/x/pl.m3u8', bitrate: 0, content_type: 'application/x-mpegURL' },
              { url: 'https://video.twimg.com/x/720.mp4?tag=1', bitrate: 2176000, content_type: 'video/mp4' },
              { url: 'https://video.twimg.com/x/1080.mp4?tag=1', bitrate: 10368000, content_type: 'video/mp4' },
            ],
          },
        ],
      },
    },
    _tweetId: tweetId,
  };
}

const GQL_TWEET = {
  data: {
    tweetResult: {
      result: {
        __typename: 'Tweet',
        core: { user_results: { result: { core: { screen_name: 'gqluser' } } } },
        legacy: {
          extended_entities: {
            media: [
              {
                type: 'photo',
                media_url_https: 'https://pbs.twimg.com/media/G.jpg',
                original_info: { width: 10, height: 10 },
              },
            ],
          },
        },
      },
    },
  },
};

interface Call {
  url: string;
  init?: FetchInitLike;
}

/** Fake public internet: each host answers according to the handlers passed in. */
function makeFetch(handlers: {
  fx?: (call: Call) => HttpResponseLike;
  guestActivate?: (call: Call) => HttpResponseLike;
  gql?: (call: Call) => HttpResponseLike;
  vx?: (call: Call) => HttpResponseLike;
  other?: (call: Call) => HttpResponseLike;
}) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    if (url.startsWith(FX_API_BASE)) return (handlers.fx ?? (() => jsonResponse(fxVideo())))(call);
    if (url === X_GUEST_ACTIVATE_URL) {
      return (handlers.guestActivate ?? (() => jsonResponse({ guest_token: 'guest-123' })))(call);
    }
    if (url.includes('/i/api/graphql/')) return (handlers.gql ?? (() => jsonResponse(GQL_TWEET)))(call);
    if (url.startsWith(VX_API_BASE)) {
      return (
        handlers.vx ??
        (() =>
          jsonResponse({
            user_screen_name: 'vxuser',
            media_extended: [{ type: 'video', url: 'https://video.twimg.com/vx.mp4', bitrate: 500, width: 320, height: 180 }],
          }))
      )(call);
    }
    return (handlers.other ?? (() => jsonResponse({}, 500)))(call);
  };
  return { fetch, calls };
}

const fast = { retries: 0, sleep: async () => {}, random: () => 0 };

describe('TweetResolver — public sources', () => {
  it('uses fxtwitter first and picks the highest-bitrate mp4', async () => {
    const { fetch, calls } = makeFetch({});
    const resolver = new TweetResolver({ fetch, ...fast });
    const out = await resolver.resolve({ tweetId: TWEET_ID, screenName: 'someone' });
    expect(out.source).toBe('fxtwitter');
    expect(out.screenName).toBe('NASAArtemis');
    expect(out.items[0].url).toBe('https://video.twimg.com/x/1080.mp4?tag=1');
    expect(out.items[0].bitrate).toBe(10368000);
    expect(out.warnings).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${FX_API_BASE}/someone/status/${TWEET_ID}`);
  });

  it('falls back to X GraphQL guest when fxtwitter fails, and records why', async () => {
    const { fetch, calls } = makeFetch({
      fx: () => jsonResponse({ code: 404, message: 'Tweet not found' }, 404),
      gql: () => jsonResponse(GQL_TWEET),
    });
    const resolver = new TweetResolver({ fetch, ...fast });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    expect(out.source).toBe('x-graphql-guest');
    expect(out.screenName).toBe('gqluser');
    expect(out.items[0]).toMatchObject({ kind: 'photo', url: 'https://pbs.twimg.com/media/G.jpg?name=orig' });
    expect(out.warnings.join('\n')).toContain('解析源 fxtwitter 失败');
    expect(out.warnings.join('\n')).toContain('已回退到 X GraphQL(游客)');
    // guest token activated then GraphQL fetch with the guest token header
    expect(calls.map((c) => c.url.split('?')[0])).toEqual([
      `${FX_API_BASE}/i/status/${TWEET_ID}`,
      X_GUEST_ACTIVATE_URL,
      expect.stringContaining('/i/api/graphql/'),
    ]);
    expect(calls[2].init?.headers?.['x-guest-token']).toBe('guest-123');
    expect(calls[2].init?.headers?.cookie).toBeUndefined();
  });

  it('falls back to vxtwitter when fxtwitter and X guest both fail, and keeps all reasons', async () => {
    const { fetch, calls } = makeFetch({
      fx: () => htmlResponse(200),
      guestActivate: () => jsonResponse({}, 403),
      vx: () => jsonResponse({ user_screen_name: 'vxuser', media_extended: [{ type: 'image', url: 'https://pbs.twimg.com/media/V.png' }] }),
    });
    const resolver = new TweetResolver({ fetch, ...fast });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    expect(out.source).toBe('vxtwitter');
    expect(out.screenName).toBe('vxuser');
    expect(out.items[0]).toMatchObject({ kind: 'photo', url: 'https://pbs.twimg.com/media/V.png?name=orig' });
    const warnings = out.warnings.join('\n');
    expect(warnings).toContain('fxtwitter');
    expect(warnings).toContain('X GraphQL(游客)');
    expect(warnings).toContain('已回退到 vxtwitter');
    expect(calls.some((c) => c.url.startsWith(VX_API_BASE))).toBe(true);
  });

  it('throws a non-retryable error with every source reason when all sources fail', async () => {
    const { fetch } = makeFetch({
      fx: () => jsonResponse({ code: 404, message: 'Tweet not found' }, 404),
      guestActivate: () => jsonResponse({}, 403),
      vx: () => jsonResponse({ error: 'Tweet not found' }, 404),
    });
    const resolver = new TweetResolver({ fetch, ...fast });
    const err = await resolver.resolve({ tweetId: TWEET_ID }).catch((e) => e);
    expect(err.message).toContain('解析失败');
    expect(err.retryable).toBe(false);
    expect(err.message).toContain('fxtwitter');
    expect(err.message).toContain('HTTP 404');
    expect(err.message).toContain('X GraphQL(游客)');
    expect(err.message).toContain('vxtwitter');
  });

  it('retries transient failures on a public source before giving up (503 → success)', async () => {
    let fxCalls = 0;
    const { fetch } = makeFetch({
      fx: () => {
        fxCalls += 1;
        if (fxCalls < 3) return jsonResponse({}, 503);
        return jsonResponse(fxVideo());
      },
    });
    const resolver = new TweetResolver({ fetch, retries: 3, baseDelayMs: 1, jitterRatio: 0, random: () => 0, sleep: async () => {} });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    expect(out.source).toBe('fxtwitter');
    expect(fxCalls).toBe(3);
  });

  it('does not retry a 404 on a public source', async () => {
    let fxCalls = 0;
    const { fetch } = makeFetch({
      fx: () => {
        fxCalls += 1;
        return jsonResponse({ code: 404, message: 'nope' }, 404);
      },
      gql: () => jsonResponse(GQL_TWEET),
    });
    const resolver = new TweetResolver({ fetch, ...fast, retries: 3 });
    // retries=0 above; use an explicit resolver with retries and a counting sleep
    let slept = 0;
    const r2 = new TweetResolver({ fetch, retries: 3, sleep: async () => { slept += 1; }, random: () => 0 });
    fxCalls = 0;
    const out = await r2.resolve({ tweetId: TWEET_ID });
    expect(out.source).toBe('x-graphql-guest');
    expect(fxCalls).toBe(1); // no retry for 404
    expect(slept).toBe(0);
    void resolver;
  });

  it('supports a custom public source order', async () => {
    const { fetch, calls } = makeFetch({});
    const resolver = new TweetResolver({ fetch, ...fast, sources: ['vxtwitter', 'fxtwitter'] });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    expect(out.source).toBe('vxtwitter');
    expect(calls[0].url).toContain('api.vxtwitter.com');
  });
});

describe('TweetResolver — optional login', () => {
  const auth: CookieInfo = { cookieHeader: 'auth_token=secret-token; ct0=csrf-value', csrfToken: 'csrf-value' };

  it('tries the cookie-authenticated X source first when logged in', async () => {
    const { fetch, calls } = makeFetch({});
    const resolver = new TweetResolver({ fetch, ...fast, getAuth: () => auth });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    expect(out.source).toBe('x-auth');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/i/api/graphql/');
    expect(calls[0].init?.headers?.cookie).toBe('auth_token=secret-token; ct0=csrf-value');
    expect(calls[0].init?.headers?.['x-csrf-token']).toBe('csrf-value');
    expect(calls[0].init?.headers?.['x-twitter-auth-type']).toBe('OAuth2Session');
    expect(calls[0].init?.credentials).toBe('include');
  });

  it('never sends session cookies to the public fallback sources', async () => {
    const { fetch, calls } = makeFetch({
      gql: (call) => (call.init?.headers?.cookie ? jsonResponse({}, 403) : jsonResponse(GQL_TWEET)),
    });
    const resolver = new TweetResolver({ fetch, ...fast, getAuth: () => auth });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    // auth attempt got 403 → fallback to fxtwitter (/i/status) → succeeds
    expect(out.source).toBe('fxtwitter');
    expect(out.warnings.join('\n')).toContain('已登录 X');
    expect(out.warnings.join('\n')).toContain('已回退公开源');
    for (const c of calls) {
      const host = new URL(c.url).host;
      if (host !== 'x.com') {
        expect(c.init?.headers?.cookie).toBeUndefined();
      }
    }
  });

  it('falls back to public sources when the auth source fails and adds a warning', async () => {
    const { fetch, calls } = makeFetch({
      gql: (call) => (call.init?.headers?.cookie ? jsonResponse({}, 401) : jsonResponse(GQL_TWEET)),
    });
    const resolver = new TweetResolver({ fetch, ...fast, getAuth: async () => auth });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    expect(['fxtwitter', 'x-graphql-guest', 'vxtwitter']).toContain(out.source);
    expect(out.source).toBe('fxtwitter');
    expect(out.warnings.join('\n')).toMatch(/已登录 X，但携带 Cookie 的 X 直连解析失败（.*401.*），已回退公开源。/);
    expect(calls[0].init?.headers?.cookie).toBeTruthy();
    const publicCalls = calls.filter((c) => !c.url.includes('/i/api/graphql/') || !c.init?.headers?.cookie);
    expect(publicCalls.every((c) => c.init?.headers?.cookie === undefined)).toBe(true);
  });

  it('uses only public sources when not logged in', async () => {
    const { fetch, calls } = makeFetch({});
    const resolver = new TweetResolver({ fetch, ...fast, getAuth: () => null });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    expect(out.source).toBe('fxtwitter');
    expect(calls.every((c) => !c.url.includes('/i/api/graphql/'))).toBe(true);
    expect(calls[0].url).toBe(`${FX_API_BASE}/i/status/${TWEET_ID}`);
  });

  it('treats a getAuth failure as "not logged in" and still resolves', async () => {
    const { fetch } = makeFetch({});
    const resolver = new TweetResolver({
      fetch,
      ...fast,
      getAuth: () => {
        throw new Error('cookie store unavailable');
      },
    });
    const out = await resolver.resolve({ tweetId: TWEET_ID });
    expect(out.source).toBe('fxtwitter');
  });
});
