// Best-effort secret redaction for log lines. Sessions cookies and bearer tokens
// must never end up in log files, even if an error message embeds a header value.

const SENSITIVE_NAMES = [
  'auth_token',
  'ct0',
  'kdt',
  'twid',
  'guest_id',
  'guest_id_marketing',
  'guest_id_ads',
  'personalization_id',
  'sessionid',
  'session_id',
  'csrf_token',
  'x-csrf-token',
  'x-guest-token',
  'bearer',
  'authorization',
  'cookie',
  'set-cookie',
  'password',
  'passwd',
  'pwd',
];

const NAME_PATTERN = SENSITIVE_NAMES.map((n) => n.replace(/[-]/g, '\\-')).join('|');

// name=value / name: value pairs (quoted or bare), and HTTP header style occurrences.
const KV_RE = new RegExp(`\\b(${NAME_PATTERN})\\b(\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s;,&"'\\]}]+)`, 'gi');
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9%._~+/=-]{8,}/gi;
const COOKIE_HEADER_RE = /\b(cookie\s*:\s*)[^\r\n]+/gi;

export function redactSecrets(input: string): string {
  if (typeof input !== 'string' || input.length === 0) return input;
  let out = input;
  // Cookie headers can contain many pairs; blank the whole value first.
  out = out.replace(COOKIE_HEADER_RE, '$1[REDACTED]');
  out = out.replace(BEARER_RE, '$1[REDACTED]');
  out = out.replace(KV_RE, (_m, name: string, sep: string, value: string) => {
    if (value === '[REDACTED]') return `${name}${sep}${value}`;
    return `${name}${sep}[REDACTED]`;
  });
  return out;
}

/** Mask a cookie header for status display: only names remain. */
export function listCookieNames(cookieHeader: string): string[] {
  return cookieHeader
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.split('=')[0]?.trim() ?? '')
    .filter(Boolean);
}
