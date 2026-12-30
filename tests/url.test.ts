import { describe, expect, it } from 'vitest';
import { canonicalTweetUrl, extractTweetUrls, parseTweetId } from '../src/core/url';

describe('extractTweetUrls', () => {
  it('extracts multiple links from arbitrary mixed text', () => {
    const text = [
      '看看这个 https://x.com/NASA/status/2138009661886365950?s=20&t=abc 很棒',
      '还有 twitter.com/NASAArtemis/status/2137973761336905920 （无协议，带中文括号）',
      'mobile.twitter.com/alice/status/1111111111111111111',
      'https://m.twitter.com/bob/status/2222222222222222222',
      'www.x.com/carol/status/3333333333333333333',
      'https://x.com/i/web/status/4444444444444444444',
      'https://twitter.com/i/status/5555555555555555555',
      'https://x.com/status/6666666666666666666',
      'https://x.com/dave/statuses/7777777777777777777',
      'https://x.com/eve/status/8888888888888888888/photo/1',
      'fxtwitter.com/frank/status/9999999999999999999',
      'https://fixupx.com/grace/status/1234567890123456789',
      'https://vxtwitter.com/heidi/status/2345678901234567890?t=xyz',
    ].join('\n');

    const found = extractTweetUrls(text);
    expect(found.map((f) => f.tweetId)).toEqual([
      '2138009661886365950',
      '2137973761336905920',
      '1111111111111111111',
      '2222222222222222222',
      '3333333333333333333',
      '4444444444444444444',
      '5555555555555555555',
      '6666666666666666666',
      '7777777777777777777',
      '8888888888888888888',
      '9999999999999999999',
      '1234567890123456789',
      '2345678901234567890',
    ]);
    expect(found[0]).toMatchObject({
      tweetId: '2138009661886365950',
      screenName: 'NASA',
      url: 'https://x.com/NASA/status/2138009661886365950',
    });
    // /i/web/status/<id> has no user handle
    expect(found[5].screenName).toBeUndefined();
    expect(found[5].url).toBe('https://x.com/i/status/4444444444444444444');
    expect(found[6].screenName).toBeUndefined();
    // bare /status/<id>
    expect(found[7].screenName).toBeUndefined();
    expect(found[7].url).toBe('https://x.com/i/status/6666666666666666666');
    expect(found[8].screenName).toBe('dave');
    expect(found[10]).toMatchObject({ screenName: 'frank', tweetId: '9999999999999999999' });
  });

  it('deduplicates by tweet id and lets a later link fill in a missing screen name', () => {
    const text = [
      'https://x.com/i/web/status/1234567890123456789',
      'https://twitter.com/someone/status/1234567890123456789?s=21',
      'https://x.com/someone/status/1234567890123456789',
      'https://x.com/other/status/1234567890123456789',
    ].join(' ');
    const found = extractTweetUrls(text);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ tweetId: '1234567890123456789', screenName: 'someone' });
    expect(found[0].url).toBe('https://x.com/someone/status/1234567890123456789');
  });

  it('ignores text without valid tweet links', () => {
    expect(extractTweetUrls('')).toEqual([]);
    expect(extractTweetUrls('just some text')).toEqual([]);
    expect(extractTweetUrls('https://example.com/user/status/1234567890123456789')).toEqual([]);
    expect(extractTweetUrls('https://x.com/user/status/123')).toEqual([]); // too short
    expect(extractTweetUrls('https://x.com/user/statuses')).toEqual([]);
    expect(extractTweetUrls('https://x.com/this_handle_is_way_too_long/status/1234567890123456789')).toEqual([]);
    expect(extractTweetUrls('notx.com/user/status/1234567890123456789')).toEqual([]);
    expect(extractTweetUrls('https://x.com/user/profile')).toEqual([]);
  });

  it('does not extract a truncated id from a longer digit run', () => {
    expect(extractTweetUrls('https://x.com/user/status/123456789012345678901234567890')).toEqual([]);
  });

  it('handles a 600-link copy (clipboard scale) without dropping entries', () => {
    const lines: string[] = [];
    for (let i = 0; i < 600; i += 1) {
      lines.push(`https://x.com/user${i % 7}/status/${String(1000000000000000000n + BigInt(i))}`);
    }
    const found = extractTweetUrls(lines.join('\n'));
    expect(found).toHaveLength(600);
    expect(new Set(found.map((f) => f.tweetId)).size).toBe(600);
  });
});

describe('canonicalTweetUrl / parseTweetId', () => {
  it('builds canonical urls', () => {
    expect(canonicalTweetUrl('1234567890123456789', 'NASA')).toBe('https://x.com/NASA/status/1234567890123456789');
    expect(canonicalTweetUrl('1234567890123456789')).toBe('https://x.com/i/status/1234567890123456789');
    expect(canonicalTweetUrl('1234567890123456789', 'bad handle!')).toBe('https://x.com/i/status/1234567890123456789');
  });

  it('parses a bare id or a url', () => {
    expect(parseTweetId(' 2138009661886365950 ')).toBe('2138009661886365950');
    expect(parseTweetId('https://x.com/NASA/status/2138009661886365950?s=20')).toBe('2138009661886365950');
    expect(parseTweetId('nope')).toBeNull();
  });
});
