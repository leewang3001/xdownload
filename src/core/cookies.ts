/**
 * Pure helpers for the optional X login (cookie import).
 * This module has no Electron dependencies so it can be unit-tested directly.
 * Values passed through here are secrets: never log them.
 */

export interface CookiePair {
  authToken?: string;
  ct0?: string;
}

/**
 * Extracts auth_token & ct0 from several formats:
 *  - Cookie header: "auth_token=...; ct0=..."
 *  - JSON: [{"name":"auth_token","value":"..."}] or {"auth_token":"...","ct0":"..."}
 *  - name: value pairs / newline separated lines
 *  - Two bare hex tokens (first auth_token, second ct0)
 */
export function parseCookieTokens(text: string): CookiePair {
  const out: CookiePair = {};
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return out;

  const assign = (name: string, value: string): void => {
    const n = name.trim().toLowerCase();
    const v = value.trim().replace(/^"|"$/g, '');
    if (!v || !/^[A-Za-z0-9%._\-]+$/.test(v)) return;
    if (n === 'auth_token' && !out.authToken) out.authToken = v;
    if (n === 'ct0' && !out.ct0) out.ct0 = v;
  };

  // JSON forms.
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item === 'object') {
          const rec = item as { name?: unknown; value?: unknown };
          if (typeof rec.name === 'string' && typeof rec.value === 'string') assign(rec.name, rec.value);
        }
      }
    } else if (parsed && typeof parsed === 'object') {
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'string') assign(key, value);
      }
    }
  } catch {
    /* not JSON */
  }

  if (!out.authToken || !out.ct0) {
    // name=value or name: value pairs, separated by ';', newlines or whitespace.
    const re = /(?:^|[;\s])(auth_token|ct0)\s*[:=]\s*"?([^;"\s]+)"?/gi;
    let match: RegExpExecArray | null;
    while ((match = re.exec(trimmed)) !== null) {
      assign(match[1] as string, match[2] as string);
    }
  }

  if (!out.authToken || !out.ct0) {
    // Bare tokens, e.g. two hex strings on separate lines.
    const bare = trimmed.match(/\b[0-9a-f]{32,300}\b/gi) ?? [];
    if (bare.length === 1 && !out.authToken) assign('auth_token', bare[0] as string);
    if (bare.length >= 2) {
      if (!out.authToken) assign('auth_token', bare[0] as string);
      if (!out.ct0) assign('ct0', bare[1] as string);
    }
  }

  return out;
}
