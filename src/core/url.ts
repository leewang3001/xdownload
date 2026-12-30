// Tweet URL extraction. Pure, no network.

export interface ExtractedTweet {
  tweetId: string;
  screenName?: string;
  /** Canonical, shareable URL. */
  url: string;
  /** The raw matched substring inside the input text. */
  raw: string;
}

// Matches hosts: x.com, twitter.com, fxtwitter.com, vxtwitter.com, fixupx.com, fixvx.com
// with optional scheme and www./mobile./m. prefixes.
// Paths: /<user>/status/<id>, /i/web/status/<id>, /i/status/<id>, /status/<id>, /statuses/<id>.
const TWEET_URL_RE =
  /(?<![\w.-])(?:https?:\/\/)?(?:www\.|mobile\.|m\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:(?:(?:i\/web|i)|([A-Za-z0-9_]{1,15}))\/)?status(?:es)?\/(\d{5,25})(?!\d)/gi;

export function canonicalTweetUrl(tweetId: string, screenName?: string): string {
  const handle = screenName && /^[A-Za-z0-9_]{1,15}$/.test(screenName) ? screenName : 'i';
  return `https://x.com/${handle}/status/${tweetId}`;
}

function normaliseScreenName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  if (raw.toLowerCase() === 'i' || raw.toLowerCase() === 'web') return undefined;
  return raw;
}

/**
 * Extract every tweet link from arbitrary text. Duplicates are collapsed by tweet id
 * (the first occurrence wins, but a later occurrence may fill in a missing screen name).
 */
export function extractTweetUrls(text: string): ExtractedTweet[] {
  if (typeof text !== 'string' || text.length === 0) return [];
  const results: ExtractedTweet[] = [];
  const byId = new Map<string, ExtractedTweet>();

  TWEET_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TWEET_URL_RE.exec(text)) !== null) {
    const tweetId = match[2];
    const screenName = normaliseScreenName(match[1]);
    if (!tweetId) continue;
    const existing = byId.get(tweetId);
    if (existing) {
      if (!existing.screenName && screenName) {
        existing.screenName = screenName;
        existing.url = canonicalTweetUrl(tweetId, screenName);
      }
      continue;
    }
    const item: ExtractedTweet = {
      tweetId,
      screenName,
      url: canonicalTweetUrl(tweetId, screenName),
      raw: match[0],
    };
    byId.set(tweetId, item);
    results.push(item);
  }
  return results;
}

/** Reduce a tweet URL to a bare numeric id, or null. */
export function parseTweetId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{5,25}$/.test(trimmed)) return trimmed;
  const found = extractTweetUrls(trimmed);
  return found.length > 0 ? found[0].tweetId : null;
}
