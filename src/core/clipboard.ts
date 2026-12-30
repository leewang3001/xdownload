import { extractTweetUrls, type ExtractedTweet } from './url';

/** Text larger than this (UTF-8 bytes) is ignored on purpose. */
export const CLIPBOARD_MAX_BYTES = 100 * 1024;

const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

export interface ClipboardUpdate {
  /** Empty string when the copy was skipped because it was too large. */
  text: string;
  urls: ExtractedTweet[];
  skippedOversize: boolean;
  byteLength: number;
}

export interface ClipboardWatcherOptions {
  maxBytes?: number;
}

/**
 * Incremental clipboard change detector.
 * Call start(baselineText) when monitoring begins, then process() on every poll.
 * process() returns null when the text has not changed since the previous call.
 */
export class ClipboardWatcher {
  private lastText: string | null = null;
  private running = false;

  constructor(private readonly options: ClipboardWatcherOptions = {}) {}

  get isRunning(): boolean {
    return this.running;
  }

  get maxBytes(): number {
    return this.options.maxBytes ?? CLIPBOARD_MAX_BYTES;
  }

  get lastSeenText(): string | null {
    return this.lastText;
  }

  /** Begin monitoring. The current clipboard content is used as the baseline and is not "new". */
  start(baselineText: string | null = null): void {
    this.running = true;
    this.lastText = baselineText;
  }

  /** Stop monitoring immediately; calls to process() return null while stopped. */
  stop(): void {
    this.running = false;
  }

  process(text: string): ClipboardUpdate | null {
    if (!this.running) return null;
    const value = typeof text === 'string' ? text : '';
    if (value === this.lastText) return null;
    this.lastText = value;

    const byteLength = utf8ByteLength(value);
    if (byteLength > this.maxBytes) {
      return { text: '', urls: [], skippedOversize: true, byteLength };
    }
    return { text: value, urls: extractTweetUrls(value), skippedOversize: false, byteLength };
  }
}
