import { describe, expect, it } from 'vitest';
import { CLIPBOARD_MAX_BYTES, ClipboardWatcher, utf8ByteLength } from '../src/core/clipboard';
import { PendingList } from '../src/core/pending';
import { extractTweetUrls } from '../src/core/url';

const url = (n: number) => `https://x.com/user${n % 5}/status/${String(2000000000000000000n + BigInt(n))}`;

describe('ClipboardWatcher', () => {
  it('ignores the baseline clipboard content captured on start', () => {
    const w = new ClipboardWatcher();
    w.start(url(1));
    expect(w.process(url(1))).toBeNull();
    expect(w.process(url(1))).toBeNull();
    const update = w.process(url(2));
    expect(update?.urls.map((u) => u.tweetId)).toEqual(['2000000000000000002']);
  });

  it('returns null while stopped and stops immediately', () => {
    const w = new ClipboardWatcher();
    w.start('');
    expect(w.process(url(1))?.urls).toHaveLength(1);
    w.stop();
    expect(w.process(url(2))).toBeNull();
    expect(w.process(url(3))).toBeNull();
    expect(w.isRunning).toBe(false);
  });

  it('emits each distinct new copy exactly once', () => {
    const w = new ClipboardWatcher();
    w.start('');
    const seen: string[] = [];
    const copies = [url(1), url(2), url(2), url(1), url(3)];
    for (const text of copies) {
      const update = w.process(text);
      if (update) seen.push(...update.urls.map((u) => u.tweetId));
    }
    // consecutive identical copies are skipped; switching to a different text is a new copy,
    // and re-copying an earlier text is emitted again (the pending list dedupes by tweet id).
    expect(seen).toEqual(['2000000000000000001', '2000000000000000002', '2000000000000000001', '2000000000000000003']);
  });

  it('handles 500+ consecutive copies with dedupe in the pending list', () => {
    const w = new ClipboardWatcher();
    const pending = new PendingList();
    w.start('');
    let updates = 0;
    let totalAdded = 0;
    let totalDuplicates = 0;
    const total = 600;
    for (let i = 0; i < total; i += 1) {
      // Every 4th copy repeats one of the earlier links (mixed with a fresh one).
      const text = i % 4 === 0 ? `${url(i)}\n${url(1)}` : `${url(i)}`;
      const update = w.process(text);
      if (!update) continue;
      updates += 1;
      const result = pending.addTweets(update.urls, 'clipboard');
      totalAdded += result.added.length;
      totalDuplicates += result.duplicates;
    }
    expect(updates).toBe(total);
    expect(totalAdded).toBe(total);
    expect(totalDuplicates).toBe(150);
    expect(pending.size).toBe(total);
    expect(pending.has('2000000000000000000')).toBe(true);
    expect(pending.has('2000000000000000599')).toBe(true);
  });

  it('does not treat a status-URL that changed only in text as new', () => {
    const w = new ClipboardWatcher();
    w.start('');
    w.process('copy one https://x.com/a/status/1234567890123456789');
    expect(w.process('copy one https://x.com/a/status/1234567890123456789')).toBeNull();
  });

  it('skips text larger than 100KB but remembers it as seen', () => {
    const w = new ClipboardWatcher();
    w.start('');
    const big = `${'a'.repeat(CLIPBOARD_MAX_BYTES + 10)} ${url(1)}`;
    const update = w.process(big);
    expect(update).toMatchObject({ urls: [], skippedOversize: true, text: '' });
    expect(update!.byteLength).toBeGreaterThan(CLIPBOARD_MAX_BYTES);
    // Same text again is not re-processed
    expect(w.process(big)).toBeNull();
    // A new small copy works afterwards
    expect(w.process(url(2))?.urls).toHaveLength(1);
  });

  it('measures the limit in UTF-8 bytes, not characters', () => {
    // 40k CJK chars = 120k bytes > 100KB, but only 40k UTF-16 code units
    const cjk = '汉'.repeat(40000);
    expect(cjk.length).toBeLessThan(CLIPBOARD_MAX_BYTES);
    expect(utf8ByteLength(cjk)).toBeGreaterThan(CLIPBOARD_MAX_BYTES);
    const w = new ClipboardWatcher();
    w.start('');
    expect(w.process(cjk)?.skippedOversize).toBe(true);
  });

  it('accepts text right at the limit', () => {
    const w = new ClipboardWatcher();
    w.start('');
    const exact = 'a'.repeat(CLIPBOARD_MAX_BYTES);
    const update = w.process(exact);
    expect(update).not.toBeNull();
    expect(update?.skippedOversize).toBe(false);
  });

  it('extracts all links from one copied block', () => {
    const w = new ClipboardWatcher();
    w.start('');
    const update = w.process(`see ${url(1)} and ${url(2)} and ${url(1)}`);
    expect(update?.urls.map((u) => u.tweetId)).toEqual(['2000000000000000001', '2000000000000000002']);
  });

  it('returns an empty update for new text without links', () => {
    const w = new ClipboardWatcher();
    w.start('');
    const update = w.process('hello world');
    expect(update).toMatchObject({ urls: [], skippedOversize: false });
  });
});

describe('PendingList dedupe', () => {
  it('adds, dedupes, removes and clears', () => {
    const list = new PendingList();
    const tweets = extractTweetUrls(`${url(1)}\n${url(2)}\n${url(1)}`);
    const r1 = list.addTweets(tweets, 'clipboard', 111);
    expect(r1.added.map((i) => i.tweetId)).toEqual(['2000000000000000001', '2000000000000000002']);
    expect(r1.duplicates).toBe(0);
    expect(r1.added[0]).toMatchObject({ via: 'clipboard', addedAt: 111 });
    // Same links again → all duplicates
    const r2 = list.addTweets(extractTweetUrls(url(2)), 'manual', 222);
    expect(r2.added).toHaveLength(0);
    expect(r2.duplicates).toBe(1);
    // Manual add of a new link is not a duplicate of the clipboard ones
    const r3 = list.addTweets(extractTweetUrls(url(3)), 'manual', 333);
    expect(r3.added).toHaveLength(1);
    expect(list.size).toBe(3);
    expect(list.remove('2000000000000000002')).toBe(true);
    expect(list.remove('2000000000000000002')).toBe(false);
    expect(list.size).toBe(2);
    expect(list.clear().map((i) => i.tweetId)).toEqual(['2000000000000000001', '2000000000000000003']);
    expect(list.size).toBe(0);
    // After clearing, the same link can be added again (new list)
    expect(list.addTweets(extractTweetUrls(url(1)), 'clipboard').added).toHaveLength(1);
  });

  it('sanitises restored items', () => {
    const list = new PendingList([
      { tweetId: '1234567890123456789', url: 'https://x.com/a/status/1234567890123456789', addedAt: 5, via: 'clipboard' },
      { tweetId: 'bad', url: 'x', addedAt: 5, via: 'manual' },
      null as never,
      { tweetId: '1234567890123456789', url: 'https://x.com/dup/status/1234567890123456789', addedAt: 6, via: 'manual' },
    ]);
    expect(list.size).toBe(1);
    expect(list.all()[0].screenName).toBeUndefined();
  });
});
