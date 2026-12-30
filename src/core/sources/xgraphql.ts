import { PermanentError, httpError, toAppError } from '../errors';
import { mapXGraphqlTweet } from '../media';
import type { ResolveOutcome } from '../types';
import { requestSignal, type CookieInfo, type SourceContext } from './types';

/**
 * Public web bearer token that is embedded in x.com's own JavaScript bundle.
 * It is NOT a user credential; no user secrets live in this file.
 */
export const X_WEB_BEARER =
  'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs=1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

export const X_GUEST_ACTIVATE_URL = 'https://api.x.com/1.1/guest/activate.json';
export const X_GRAPHQL_TWEET_BY_ID_URL = 'https://x.com/i/api/graphql';

export const X_GRAPHQL_QUERY_IDS = {
  TweetResultByRestId: '8CEYnZhCp0dx9DFyyEBlbQ',
} as const;

/** Feature flags used by x.com's web client for TweetResultByRestId. */
export const X_GRAPHQL_FEATURES: Record<string, boolean> = {
  creator_subscriptions_tweet_preview_api_enabled: true,
  freedom_of_speech_not_reach_fetch_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  longform_notetweets_consumption_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_richtext_consumption_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  responsive_web_enhance_cards_enabled: false,
  responsive_web_graphql_exclude_directive_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_media_download_video_enabled: false,
  responsive_web_text_conversations_enabled: false,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  responsive_web_twitter_blue_verified_badge_is_enabled: true,
  rweb_video_timestamps_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  view_counts_everywhere_api_enabled: true,
  premium_content_api_read_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  responsive_web_grok_analyze_button_fetch_trends_enabled: false,
};

export interface XGraphqlOptions {
  /** Override the TweetResultByRestId query id (x.com rotates these). */
  queryId?: string;
  env?: Record<string, string | undefined>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/** X responds with "The following features cannot be null: a, b" when its client changes. */
export function extractFeatureHealing(data: unknown): string[] {
  const root = asRecord(data);
  const errors = root?.errors;
  if (!Array.isArray(errors)) return [];
  const names: string[] = [];
  for (const entry of errors) {
    const error = asRecord(entry);
    const message = typeof error?.message === 'string' ? error.message : '';
    const match = /features cannot be null:\s*(.+)$/i.exec(message);
    if (match && match[1]) {
      for (const part of match[1].split(/[,\s]+/)) {
        const name = part.trim();
        if (name) names.push(name);
      }
    }
  }
  return names;
}

/**
 * X's own GraphQL endpoint for a single tweet.
 * - Guest mode: activates an anonymous guest token (public data only).
 * - Auth mode: sends the user's session cookies (public fallback never receives them).
 * Handles rotated feature flags ("features cannot be null") once and re-mints a guest token once.
 */
export class XGraphqlClient {
  private guestToken: string | null = null;
  private extraFeatures: Record<string, boolean> = {};

  constructor(
    private readonly ctx: SourceContext,
    private readonly options: XGraphqlOptions = {},
  ) {}

  get queryId(): string {
    return (
      this.options.queryId ||
      this.options.env?.XDOWNLOAD_X_GRAPHQL_QUERY_ID ||
      this.options.env?.X_GRAPHQL_QUERY_ID ||
      X_GRAPHQL_QUERY_IDS.TweetResultByRestId
    );
  }

  private buildUrl(tweetId: string): string {
    const variables = {
      tweetId,
      withCommunity: false,
      includePromotedContent: false,
      withVoice: false,
    };
    const features = { ...X_GRAPHQL_FEATURES, ...this.extraFeatures };
    return (
      `${X_GRAPHQL_TWEET_BY_ID_URL}/${encodeURIComponent(this.queryId)}/TweetResultByRestId` +
      `?variables=${encodeURIComponent(JSON.stringify(variables))}` +
      `&features=${encodeURIComponent(JSON.stringify(features))}`
    );
  }

  private async mintGuestToken(): Promise<string> {
    let res;
    try {
      res = await this.ctx.fetch(X_GUEST_ACTIVATE_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${X_WEB_BEARER}`,
          'user-agent': this.ctx.userAgent,
          accept: 'application/json',
          'content-type': 'application/json',
        },
        signal: requestSignal(this.ctx),
      });
    } catch (err) {
      throw toAppError(err);
    }
    if (!res.ok) throw httpError(res.status, res.statusText);
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new PermanentError('X guest token 响应不是有效 JSON');
    }
    const token = asRecord(data)?.guest_token;
    if (typeof token !== 'string' || token.length === 0) {
      throw new PermanentError('X 未返回 guest token');
    }
    this.guestToken = token;
    return token;
  }

  async fetchTweet(tweetId: string, auth?: CookieInfo | null): Promise<ResolveOutcome> {
    const useAuth = Boolean(auth);
    let guestToken: string | null = null;
    let reminted = false;
    let healed = false;

    for (let guard = 0; guard < 6; guard += 1) {
      const headers: Record<string, string> = {
        authorization: `Bearer ${X_WEB_BEARER}`,
        'user-agent': this.ctx.userAgent,
        accept: 'application/json',
        'accept-language': 'en-US,en;q=0.9',
        referer: 'https://x.com/',
        'x-twitter-active-user': 'yes',
        'x-twitter-client-language': 'en',
      };
      let fetchImpl = this.ctx.fetch;
      if (useAuth && auth) {
        headers.cookie = auth.cookieHeader;
        headers['x-csrf-token'] = auth.csrfToken;
        headers['x-twitter-auth-type'] = 'OAuth2Session';
        if (auth.fetch) fetchImpl = auth.fetch;
      } else {
        if (!guestToken) {
          guestToken = this.guestToken ?? (await this.mintGuestToken());
        }
        headers['x-guest-token'] = guestToken;
      }

      let res;
      try {
        res = await fetchImpl(this.buildUrl(tweetId), {
          headers,
          signal: requestSignal(this.ctx),
          credentials: useAuth ? 'include' : 'omit',
        });
      } catch (err) {
        throw toAppError(err);
      }

      if (!res.ok) {
        if (useAuth) {
          if (res.status === 401 || res.status === 403) {
            throw new PermanentError(`X 登录会话可能已失效或无权限（HTTP ${res.status}）`, res.status);
          }
          throw httpError(res.status, res.statusText);
        }
        if ((res.status === 401 || res.status === 403) && !reminted) {
          reminted = true;
          this.guestToken = null;
          guestToken = null;
          continue;
        }
        if (res.status === 404) {
          throw new PermanentError('X 游客接口返回 HTTP 404（接口可能已调整，或推文不可见）', 404);
        }
        if (res.status === 403) {
          throw new PermanentError('X 游客接口拒绝访问（HTTP 403，可能被风控或推文受限）', 403);
        }
        throw httpError(res.status, res.statusText);
      }

      let data: unknown;
      try {
        data = await res.json();
      } catch {
        throw new PermanentError('X GraphQL 返回了无效 JSON');
      }

      const healing = extractFeatureHealing(data);
      if (healing.length > 0 && !healed) {
        healed = true;
        for (const name of healing) this.extraFeatures[name] = false;
        continue;
      }

      const root = asRecord(data);
      const hasTweetResult = Boolean(asRecord(asRecord(root?.data)?.tweetResult)?.result);
      if (!hasTweetResult && Array.isArray(root?.errors) && root.errors.length > 0) {
        const first = asRecord(root.errors[0]);
        const message = typeof first?.message === 'string' ? first.message : '未知错误';
        throw new PermanentError(`X GraphQL: ${message}`);
      }

      const parsed = mapXGraphqlTweet(data, tweetId);
      return { ...parsed, source: useAuth ? 'x-auth' : 'x-graphql-guest' };
    }

    throw new PermanentError('X GraphQL 请求重试次数过多');
  }
}
