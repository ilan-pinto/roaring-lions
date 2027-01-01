// @vitest-environment jsdom
// The /stats "Online" panel as the page draws it: the page's own script, run on the page's own markup, with the server's answer faked.
// The figures themselves are `online-stats.test.ts`'s.
import { describe, expect, it } from 'vitest';
import { STATS_HTML } from './stats-page';

const NOW = Date.UTC(2026, 11, 20, 12);

describe('the page', () => {
  const flush = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  /** The page's own script, on its own markup. No other panel's read ever answers: this one must not wait for them. */
  async function open(answer: (url: string) => Promise<Response>): Promise<string[]> {
    document.documentElement.innerHTML = STATS_HTML.replace(/<script>[\s\S]*<\/script>/, '');
    const asked: string[] = [];
    const script = /<script>([\s\S]*)<\/script>/.exec(STATS_HTML)?.[1] ?? '';
    const fetchStub = (url: string): Promise<Response> => {
      if (!url.startsWith('/stats/api/online')) return new Promise(() => {});
      asked.push(url);
      return answer(url);
    };
    new Function('fetch', script)(fetchStub);
    await flush();
    return asked;
  }
  const text = (id: string): string => document.getElementById(id)?.textContent ?? '';
  const answer = (over: object) => new Response(JSON.stringify({
    matches: 4, members: 3, memberPairs: 1, withBot: 0, medianMinutes: 7, unconfirmed: 0, desyncs: 1, days: [{ day: '2026-12-19', matches: 4, desyncs: 1 }],
    endings: [{ reason: '<img src=x>', n: 4, early: 2, medianMinutes: 7 }], maps: [{ map: 'tel_marum', mode: 'points', n: 4, medianMinutes: 7, wins: [{ side: 'kdf', n: 3 }, { side: 'draw', n: 1 }] }],
    latest: [{ at: NOW, code: 'ABCDEF', minutes: 3 }], capped: false, cut: false, desyncsCapped: false, ...over,
  }));

  it('draws every figure, escaped, with one request, though no other panel has answered', async () => {
    const asked = await open(async () => answer({}));
    expect(asked).toEqual(['/stats/api/online?range=30d&who=all']);
    expect(text('online')).toBe('4Matches3Different members25%Both signed in0%Against a bot7.0Median minutes0%Result from one side only1Desyncs');
    expect(text('online-days')).toContain('2026-12-1941');
    expect(document.querySelector('#online-endings img')).toBeNull();
    expect(text('online-endings')).toContain('<img src=x>427.0');
    expect(text('online-maps')).toContain('tel_marumpoints47.0kdf 3, draw 1');
    expect(text('online-desyncs')).toContain('2026-12-20 12:00 UTCABCDEF3.0');
    expect(document.getElementById('online-note')?.hidden).toBe(true);
  });

  it('a new range asks again; the testers filters do not', async () => {
    const asked = await open(async () => answer({}));
    const range = document.getElementById('range') as HTMLSelectElement;
    range.value = '7d';
    range.dispatchEvent(new Event('change'));
    document.getElementById('who')?.dispatchEvent(new Event('change'));
    await flush();
    expect(asked.map((u) => new URL(u, 'https://g.dev').searchParams.get('range'))).toEqual(['30d', '7d']);
  });

  it('a slow answer for the range before never overwrites the newer one', async () => {
    const waiting: ((r: Response) => void)[] = [];
    await open(() => new Promise((r) => waiting.push(r)));
    document.getElementById('range')?.dispatchEvent(new Event('change'));
    await flush();
    expect(waiting).toHaveLength(2);
    waiting[1]?.(answer({ matches: 9 }));
    await flush();
    waiting[0]?.(answer({ matches: 1 }));
    await flush();
    expect(text('online')).toMatch(/^9Matches/);
  });

  it('says when it could not be read, and when it read only part', async () => {
    await open(async () => new Response('{}', { status: 503 }));
    expect(text('online-note')).toBe('This panel could not be read.');
    expect(text('online')).toBe('');
    await open(async () => answer({ matches: 0, members: 0, medianMinutes: null, days: [], endings: [], maps: [], capped: true }));
    expect(text('online')).toMatch(/^0Matches/);
    expect(text('online-note')).toMatch(/^More than 2,500 matches are stored/);
    expect(document.getElementById('online-note')?.hidden).toBe(false);
    await open(async () => answer({ capped: true, cut: true, desyncsCapped: true }));
    expect(text('online-note')).toBe('More than 2,500 matches are stored and this panel reads that many, in no order of time: the counts are too low, and shares and medians are a sample. The range holds more than 600 matches: only the newest 600 are counted. Only the newest 100 desyncs are read.');
    expect(document.getElementById('online-note')?.hidden).toBe(false);
  });
});
