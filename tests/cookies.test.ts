import { describe, expect, it } from 'vitest';
import { parseCookieTokens } from '../src/core/cookies';
import { redactSecrets } from '../src/core/redact';

const AUTH = 'a'.repeat(40) + 'f1';
const CT0 = 'b'.repeat(32) + 'e2';

describe('parseCookieTokens (X login cookie import)', () => {
  it('parses a browser Cookie request header', () => {
    const text = `guest_id=v1%3A123; auth_token=${AUTH}; ct0=${CT0}; lang=zh-cn; twid=u%3D123`;
    expect(parseCookieTokens(text)).toEqual({ authToken: AUTH, ct0: CT0 });
  });

  it('parses values wrapped in double quotes', () => {
    expect(parseCookieTokens(`auth_token="${AUTH}"; ct0="${CT0}"`)).toEqual({ authToken: AUTH, ct0: CT0 });
  });

  it('parses JSON cookie arrays (DevTools "Copy as JSON")', () => {
    const text = JSON.stringify([
      { name: 'guest_id', value: 'v1%3A1' },
      { name: 'auth_token', value: AUTH },
      { name: 'ct0', value: CT0 },
    ]);
    expect(parseCookieTokens(text)).toEqual({ authToken: AUTH, ct0: CT0 });
  });

  it('parses JSON objects', () => {
    expect(parseCookieTokens(JSON.stringify({ ct0: CT0, auth_token: AUTH, lang: 'en' }))).toEqual({
      authToken: AUTH,
      ct0: CT0,
    });
  });

  it('parses uppercase names and name: value pairs separated by newlines', () => {
    expect(parseCookieTokens(`AUTH_TOKEN: ${AUTH}\nCT0: ${CT0}`)).toEqual({ authToken: AUTH, ct0: CT0 });
  });

  it('parses two bare hex tokens (first auth_token, second ct0)', () => {
    expect(parseCookieTokens(`${AUTH}\n${CT0}`)).toEqual({ authToken: AUTH, ct0: CT0 });
  });

  it('accepts a single bare auth_token but leaves ct0 empty', () => {
    expect(parseCookieTokens(AUTH)).toEqual({ authToken: AUTH });
  });

  it('returns empty for blank input', () => {
    expect(parseCookieTokens('')).toEqual({});
    expect(parseCookieTokens('   \n  ')).toEqual({});
  });

  it('returns empty for unrelated text', () => {
    expect(parseCookieTokens('this is not a cookie; hello=world; token=abc')).toEqual({});
  });

  it('rejects values containing characters outside the allowed token set', () => {
    // "<" and "&" are not allowed in a token; the value is dropped instead of being stored.
    expect(parseCookieTokens('auth_token=<script>; ct0=ok_token-1')).toEqual({ ct0: 'ok_token-1' });
    expect(parseCookieTokens('auth_token=abc&def; ct0=ok_token-1')).toEqual({ ct0: 'ok_token-1' });
  });

  it('stops an unquoted value at whitespace', () => {
    // A raw header never contains spaces inside a value; whatever follows is ignored.
    expect(parseCookieTokens('auth_token=bad value with spaces; ct0=ok_token-1')).toEqual({
      authToken: 'bad',
      ct0: 'ok_token-1',
    });
  });

  it('keeps the first occurrence of each token', () => {
    expect(
      parseCookieTokens(`auth_token=first_token; auth_token=second_token; ct0=${CT0}; ct0=other`),
    ).toEqual({ authToken: 'first_token', ct0: CT0 });
  });

  it('decodes URL-encoded percent characters in tokens', () => {
    expect(parseCookieTokens('auth_token=abc%2Fdef; ct0=xyz%3D')).toEqual({ authToken: 'abc%2Fdef', ct0: 'xyz%3D' });
  });
});

describe('cookie values never leak through log redaction', () => {
  it('redacts auth_token and ct0 in a pasted cookie header', () => {
    const header = `Cookie: guest_id=v1%3A1; auth_token=${AUTH}; ct0=${CT0}`;
    const redacted = redactSecrets(header);
    expect(redacted).not.toContain(AUTH);
    expect(redacted).not.toContain(CT0);
    expect(redacted).toContain('[REDACTED]');
  });

  it('redacts a cookie header passed to the logger', () => {
    const redacted = redactSecrets(`x-twitter-auth-type: OAuth2Session\ncookie: auth_token=${AUTH}; ct0=${CT0}`);
    expect(redacted).not.toContain(AUTH);
    expect(redacted).not.toContain(CT0);
  });
});
