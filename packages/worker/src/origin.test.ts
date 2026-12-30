/**
 * GH-2348: `originAllowed`, the strict Origin rule of `/api/feedback` and `/api/match*`. Every origin is a literal. The env's DB
 * throws on any touch, so the rule is seen to read no D1.
 */
import { describe, expect, it } from 'vitest';
import type { Env } from './d1';
import { originAllowed } from './origin';

const URL_OWN = 'https://rl.example/api/feedback';
const env = (allowed?: string): Env =>
  ({
    DB: new Proxy({}, { get: () => { throw new Error('touched DB'); } }),
    ...(allowed === undefined ? {} : { ALLOWED_ORIGINS: allowed }),
  }) as unknown as Env;
const req = (origin?: string): Request => new Request(URL_OWN, { method: 'POST', headers: origin === undefined ? {} : { origin } });

describe('originAllowed (GH-2348)', () => {
  it('refuses a request with no Origin, and the literal string null', () => {
    expect(originAllowed(req(), env())).toBe(false);
    expect(originAllowed(req('null'), env())).toBe(false);
    expect(originAllowed(req(), env('https://a.example'))).toBe(false);
  });

  it("accepts the Worker's own origin", () => {
    expect(originAllowed(req('https://rl.example'), env())).toBe(true);
  });

  it('accepts an ALLOWED_ORIGINS entry written with surrounding spaces', () => {
    const e = env(' https://a.example ,  https://b.example');
    expect(originAllowed(req('https://a.example'), e)).toBe(true);
    expect(originAllowed(req('https://b.example'), e)).toBe(true);
    expect(originAllowed(req('https://c.example'), e)).toBe(false);
  });

  it('ignores empty entries: an empty Origin is not let in by a trailing or doubled comma', () => {
    expect(originAllowed(req(''), env('https://a.example,, ,'))).toBe(false);
    expect(originAllowed(req(''), env(''))).toBe(false);
  });

  it('refuses another port, another scheme and a suffix look-alike', () => {
    const e = env('https://a.example');
    expect(originAllowed(req('https://rl.example:8443'), e)).toBe(false);
    expect(originAllowed(req('http://rl.example'), e)).toBe(false);
    expect(originAllowed(req('https://rl.example.evil.example'), e)).toBe(false);
    expect(originAllowed(req('https://a.example.evil.example'), e)).toBe(false);
    expect(originAllowed(req('http://a.example'), e)).toBe(false);
  });

  it('refuses a trailing slash and a prefix look-alike, of its own origin and of a listed one', () => {
    const e = env('https://a.example');
    expect(originAllowed(req('https://rl.example/'), e)).toBe(false);
    expect(originAllowed(req('https://a.example/'), e)).toBe(false);
    expect(originAllowed(req('https://evil-rl.example'), e)).toBe(false);
    expect(originAllowed(req('https://evil-a.example'), e)).toBe(false);
  });
});
