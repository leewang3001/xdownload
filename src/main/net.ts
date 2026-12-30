import { net, session } from 'electron';
import type { FetchInitLike, FetchLike, HttpResponseLike } from '../core/sources/types';

/**
 * Electron's net.fetch uses Chromium's network stack, so it honours the Windows system proxy,
 * PAC scripts and certificate store (unlike Node's global fetch).
 */
function makeFetch(getSession: () => Electron.Session): FetchLike {
  return async (url: string, init?: FetchInitLike): Promise<HttpResponseLike> => {
    const target = getSession();
    const response = await target.fetch(url, {
      method: init?.method ?? 'GET',
      headers: init?.headers,
      body: init?.body,
      signal: init?.signal,
      credentials: init?.credentials,
      cache: 'no-store',
    } as RequestInit);
    return response as unknown as HttpResponseLike;
  };
}

export const electronFetch: FetchLike = makeFetch(() => session.defaultSession);

/** Fetch bound to the dedicated login session so Chromium attaches its cookies automatically. */
export function makeSessionFetch(loginSession: Electron.Session): FetchLike {
  return makeFetch(() => loginSession);
}
