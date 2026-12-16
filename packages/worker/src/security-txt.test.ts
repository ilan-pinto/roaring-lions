/**
 * GH-2347: what privacy-request.test.ts's security.txt test does not cover (it keeps GET's status, Contact and the
 * Expires clock): the HEAD answer, the 405 answers, the Policy line and GET's cache-control. Every oracle is a literal,
 * never read back from security-txt.ts's constants, so changing the policy URL there has to change this file too.
 */
import { describe, expect, it } from 'vitest';
import worker from './index';
import type { Env } from './d1';

const URL_TXT = 'https://game.example.workers.dev/.well-known/security.txt';
// No route here touches D1: a binding that throws on any read says so.
const env = {
  DB: new Proxy({}, { get: () => { throw new Error('security.txt touched DB'); } }),
  ASSETS: { fetch: async () => new Response('asset') },
} as unknown as Env;
const fetchTxt = (method: string) => worker.fetch(new Request(URL_TXT, { method }), env);

describe('GET /.well-known/security.txt', () => {
  it('names the policy on a Policy line', async () => {
    const body = await (await fetchTxt('GET')).text();
    expect(body.split('\n')).toContain('Policy: https://github.com/ilan-pinto/roaring-lions/blob/main/SECURITY.md');
  });

  it('is plain text, cacheable for an hour', async () => {
    const res = await fetchTxt('GET');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
  });
});

describe('HEAD /.well-known/security.txt', () => {
  it('answers 200 with GET\'s headers and an empty body', async () => {
    const res = await fetchTxt('HEAD');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(await res.text()).toBe('');
  });

  it('carries exactly GET\'s headers, the wrapper\'s included', async () => {
    const head = Object.fromEntries((await fetchTxt('HEAD')).headers);
    const get = Object.fromEntries((await fetchTxt('GET')).headers);
    expect(head).toStrictEqual(get);
    expect(Object.keys(head).length).toBeGreaterThan(2);
  });
});

describe('any other method', () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    it(`${method} answers 405, allows GET and HEAD, and is never cached`, async () => {
      const res = await fetchTxt(method);
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('GET, HEAD');
      expect(res.headers.get('cache-control')).toBe('no-store');
    });
  }
});
