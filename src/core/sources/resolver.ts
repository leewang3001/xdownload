import { AppError, errorMessage, toAppError } from '../errors';
import { withRetry } from '../retry';
import type { LogLevel, ResolveOutcome } from '../types';
import { fetchFxTweet } from './fxtwitter';
import { fetchVxTweet } from './vxtwitter';
import { XGraphqlClient, type XGraphqlOptions } from './xgraphql';
import type { CookieInfo, FetchLike, SourceContext } from './types';

export type PublicSourceName = 'fxtwitter' | 'x-graphql-guest' | 'vxtwitter';

export interface TweetResolverOptions {
  fetch: FetchLike;
  userAgent?: string;
  /** Called for every resolve; returns session cookies when the user has logged in. */
  getAuth?: () => Promise<CookieInfo | null> | CookieInfo | null;
  log?: (level: LogLevel, message: string) => void;
  retries?: number;
  baseDelayMs?: number;
  jitterRatio?: number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Public fallback order. Default: fxtwitter -> x-graphql-guest -> vxtwitter. */
  sources?: PublicSourceName[];
  xGraphql?: XGraphqlOptions;
}

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DEFAULT_SOURCES: PublicSourceName[] = ['fxtwitter', 'x-graphql-guest', 'vxtwitter'];

const SOURCE_LABELS: Record<string, string> = {
  'x-graphql-guest': 'X GraphQL(游客)',
  fxtwitter: 'fxtwitter',
  vxtwitter: 'vxtwitter',
};

/**
 * Resolve a tweet's downloadable media.
 * Order: authenticated X GraphQL (only if logged in) -> fxtwitter -> X GraphQL guest -> vxtwitter.
 * A failure of the authenticated source never blocks the public fallbacks; the fallback is
 * recorded in `warnings` so the UI can tell the user that cookies could not be used.
 */
export class TweetResolver {
  private readonly ctx: SourceContext;
  private readonly client: XGraphqlClient;
  private readonly sources: PublicSourceName[];

  constructor(private readonly options: TweetResolverOptions) {
    this.ctx = {
      fetch: options.fetch,
      userAgent: options.userAgent ?? DEFAULT_USER_AGENT,
      log: options.log,
    };
    this.client = new XGraphqlClient(this.ctx, options.xGraphql);
    this.sources = options.sources ?? DEFAULT_SOURCES;
  }

  async resolve(input: { tweetId: string; screenName?: string }): Promise<ResolveOutcome> {
    const tweet = { tweetId: input.tweetId, screenName: input.screenName };
    const warnings: string[] = [];
    const failures: string[] = [];
    const publicFailures: Array<{ source: string; reason: string }> = [];

    let auth: CookieInfo | null = null;
    if (this.options.getAuth) {
      try {
        auth = await this.options.getAuth();
      } catch (err) {
        this.options.log?.('warn', `读取登录会话失败：${errorMessage(err)}`);
        auth = null;
      }
    }

    if (auth) {
      try {
        const parsed = await this.attempt('X 登录会话', () => this.client.fetchTweet(input.tweetId, auth));
        return { ...parsed, warnings: [...warnings, ...parsed.warnings] };
      } catch (err) {
        const reason = errorMessage(err);
        const warning = `已登录 X，但携带 Cookie 的 X 直连解析失败（${reason}），已回退公开源。`;
        warnings.push(warning);
        failures.push(`X 登录会话: ${reason}`);
        this.options.log?.('warn', warning);
      }
    }

    for (const source of this.sources) {
      try {
        let parsed: ResolveOutcome;
        if (source === 'fxtwitter') {
          parsed = await this.attempt('fxtwitter', () => fetchFxTweet(this.ctx, tweet));
        } else if (source === 'x-graphql-guest') {
          parsed = await this.attempt('X GraphQL(游客)', () => this.client.fetchTweet(input.tweetId, null));
        } else {
          parsed = await this.attempt('vxtwitter', () => fetchVxTweet(this.ctx, tweet));
        }
        const fallbackNotes = publicFailures.map(
          (f) => `解析源 ${SOURCE_LABELS[f.source] ?? f.source} 失败（${f.reason}），已回退到 ${SOURCE_LABELS[source] ?? source}。`,
        );
        return { ...parsed, warnings: [...warnings, ...fallbackNotes, ...parsed.warnings] };
      } catch (err) {
        const reason = errorMessage(err);
        publicFailures.push({ source, reason });
        failures.push(`${SOURCE_LABELS[source] ?? source}: ${reason}`);
        this.options.log?.('warn', `解析源 ${SOURCE_LABELS[source] ?? source} 失败：${reason}`);
      }
    }

    throw new AppError(`解析失败（${failures.join('；')}）`, { retryable: false });
  }

  private async attempt(label: string, run: () => Promise<ResolveOutcome>): Promise<ResolveOutcome> {
    return withRetry(
      async () => {
        try {
          return await run();
        } catch (err) {
          throw toAppError(err);
        }
      },
      {
        retries: this.options.retries ?? 3,
        baseDelayMs: this.options.baseDelayMs ?? 1000,
        jitterRatio: this.options.jitterRatio,
        random: this.options.random,
        sleep: this.options.sleep,
        onRetry: (info) => {
          this.options.log?.(
            'warn',
            `${label} 第 ${info.attempt} 次尝试失败：${errorMessage(info.error)}；${info.delayMs}ms 后重试`,
          );
        },
      },
    );
  }
}
