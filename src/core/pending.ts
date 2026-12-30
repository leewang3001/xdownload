import type { PendingItem } from './types';
import { canonicalTweetUrl, type ExtractedTweet } from './url';

export interface AddTweetsResult {
  added: PendingItem[];
  duplicates: number;
}

export function isPendingItem(value: unknown): value is PendingItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<PendingItem>;
  return (
    typeof item.tweetId === 'string' &&
    /^\d{5,25}$/.test(item.tweetId) &&
    typeof item.url === 'string' &&
    item.url.length > 0
  );
}

/** Deduplicating, order-preserving waiting list (keyed by tweet id). */
export class PendingList {
  private items: PendingItem[] = [];
  private byId = new Map<string, PendingItem>();

  constructor(initial: PendingItem[] = []) {
    for (const item of initial) {
      if (!isPendingItem(item) || this.byId.has(item.tweetId)) continue;
      const copy: PendingItem = {
        tweetId: item.tweetId,
        url: item.url,
        screenName: item.screenName,
        addedAt: typeof item.addedAt === 'number' ? item.addedAt : Date.now(),
        via: item.via === 'clipboard' ? 'clipboard' : 'manual',
      };
      this.items.push(copy);
      this.byId.set(copy.tweetId, copy);
    }
  }

  get size(): number {
    return this.items.length;
  }

  all(): PendingItem[] {
    return this.items.slice();
  }

  has(tweetId: string): boolean {
    return this.byId.has(tweetId);
  }

  addTweets(tweets: ExtractedTweet[], via: 'manual' | 'clipboard', now: number = Date.now()): AddTweetsResult {
    const added: PendingItem[] = [];
    let duplicates = 0;
    for (const tweet of tweets) {
      if (this.byId.has(tweet.tweetId)) {
        duplicates += 1;
        continue;
      }
      const item: PendingItem = {
        tweetId: tweet.tweetId,
        url: tweet.url || canonicalTweetUrl(tweet.tweetId, tweet.screenName),
        screenName: tweet.screenName,
        addedAt: now,
        via,
      };
      this.items.push(item);
      this.byId.set(item.tweetId, item);
      added.push(item);
    }
    return { added, duplicates };
  }

  remove(tweetId: string): boolean {
    const existing = this.byId.get(tweetId);
    if (!existing) return false;
    this.byId.delete(tweetId);
    this.items = this.items.filter((item) => item.tweetId !== tweetId);
    return true;
  }

  /** Remove and return all pending items. */
  clear(): PendingItem[] {
    const removed = this.items;
    this.items = [];
    this.byId.clear();
    return removed;
  }
}
