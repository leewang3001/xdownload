import type { LogLevel } from '../types';

export interface FetchInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  credentials?: 'include' | 'omit' | 'same-origin';
}

export interface HttpResponseHeadersLike {
  get(name: string): string | null;
}

export interface HttpResponseLike {
  ok: boolean;
  status: number;
  statusText?: string;
  headers: HttpResponseHeadersLike;
  text(): Promise<string>;
  json(): Promise<unknown>;
  body?: ReadableStream<Uint8Array> | null;
}

/** Minimal fetch signature shared by Electron's net.fetch and Node's global fetch. */
export type FetchLike = (url: string, init?: FetchInitLike) => Promise<HttpResponseLike>;

export interface CookieInfo {
  /** Raw Cookie header value (already contains auth_token & ct0). */
  cookieHeader: string;
  /** csrf token (ct0 cookie value), used for x-csrf-token. */
  csrfToken: string;
  /**
   * Optional fetch implementation used for the authenticated request only.
   * The Electron app supplies a login-session-bound fetch so Chromium attaches cookies natively.
   */
  fetch?: FetchLike;
}

export interface SourceContext {
  fetch: FetchLike;
  userAgent: string;
  /** Timeout for a single metadata request. Default 15000ms. */
  timeoutMs?: number;
  log?: (level: LogLevel, message: string) => void;
}

export function requestSignal(ctx: SourceContext, timeoutMs?: number): AbortSignal {
  return AbortSignal.timeout(timeoutMs ?? ctx.timeoutMs ?? 15000);
}
