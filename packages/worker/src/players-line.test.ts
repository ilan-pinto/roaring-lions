/** GH-3213: the players-a-day chart of /stats. The real page runs, with its requests answered here; the expected figures are literals. */
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { STATS_HTML } from './stats-page';
import { PLAYERS_LINE_CSS, PLAYERS_LINE_HTML, PLAYERS_LINE_JS } from './players-line';

interface Row {
  day: string;
  new: number;
  returning: number;
}
const row = (day: string, n: number, returning: number): Row => ({ day, new: n, returning });
const NOW = Date.UTC(2026, 11, 20, 15, 0);
const everything = { events: { before: null, inRange: false }, players: { before: null }, accounts: { before: null }, dbBytes: null, held: null };
const from = (before: number) => ({ ...everything, events: { before, inRange: true } });

/** The page over these days; `reach` null: that read fails. */
async function open(days: Row[], o: { range?: '7d' | '30d' | 'all'; reach?: object | null; now?: number } = {}) {
  const asked: string[] = [];
  const answers: Record<string, unknown> = { 'per-day': days, funnel: { campaign: [], tutorial: [], moreSteps: false }, testers: [], reach: o.reach === undefined ? everything : o.reach, 'feedback/count': { new: 0 } };
  const dom = new JSDOM(STATS_HTML.replace('<option value="30d" selected>', '<option value="30d">').replace(`<option value="${o.range ?? '7d'}">`, `<option value="${o.range ?? '7d'}" selected>`), {
    url: 'https://g.dev/stats',
    runScripts: 'dangerously',
    beforeParse(w) {
      (w as unknown as { Date: { now: () => number } }).Date.now = () => o.now ?? NOW;
      w.fetch = ((path: string) => {
        const name = path.replace('/stats/api/', '').split('?')[0] as string;
        asked.push(name);
        const a = answers[name];
        return Promise.resolve(new Response(JSON.stringify(a ?? {}), { status: a == null ? 503 : 200 }));
      }) as typeof fetch;
    },
  });
  const doc = dom.window.document;
  await expect.poll(() => doc.querySelectorAll('#testers th').length).toBeGreaterThan(0);
  const $ = (id: string) => doc.getElementById(id) as HTMLElement;
  const plot = $('pl-plot');
  const read = () => [$('pl-day'), $('pl-new'), $('pl-returning'), $('pl-part')].map((e) => e.textContent).join('|');
  const key = (k: string) => plot.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, cancelable: true }));
  /** Every day of the chart as the reader steps through it, the first one first. */
  const walk = () => {
    key('Home');
    return Array.from({ length: Number(plot.getAttribute('aria-valuemax')) }, (_, i) => {
      if (i > 0) key('ArrowRight');
      return read();
    });
  };
  const path = (cls: string) => plot.querySelector(`path[class="${cls}"]`)?.getAttribute('d') ?? null;
  const marks = (axis: 'x' | 'y') => [...plot.querySelectorAll(`.pl-tick.${axis}`)].map((e) => e.textContent);
  return { dom, doc, $, plot, read, key, walk, path, marks, asked };
}

describe('players per day: which days are drawn', () => {
  it('a day with no players is 0, and the lines run through it', async () => {
    const p = await open([row('2026-12-15', 4, 2), row('2026-12-17', 1, 3)], { range: 'all' });
    expect(p.walk()).toEqual(['15 Dec 2026|4|2|', '16 Dec 2026|0|0|', '17 Dec 2026|1|3|', '18 Dec 2026|0|0|', '19 Dec 2026|0|0|', '20 Dec 2026|0|0|So far today.']);
    expect(p.path('pl-new')).toBe('M0 0L20 100L40 75L60 100L80 100L100 100');
    expect(p.path('pl-returning')).toBe('M0 50L20 100L40 25L60 100L80 100L100 100');
    expect(p.$('pl-note').hidden).toBe(true);
    p.dom.window.close();
  });

  it('a day the data does not cover is a gap; one it covers in part has its figures, marked, or a gap', async () => {
    // Read back to 17 December 09:00: the 14th is listed from an event that came late, the 17th is covered in part.
    const p = await open([row('2026-12-14', 1, 0), row('2026-12-17', 2, 2), row('2026-12-19', 4, 0)], { reach: from(Date.UTC(2026, 11, 17, 9)) });
    const none = (d: number) => `${d} Dec 2026|—|—|No figures for this day.`;
    expect(p.walk()).toEqual([none(13), '14 Dec 2026|1|0|May be incomplete.', none(15), none(16), '17 Dec 2026|2|2|May be incomplete.', '18 Dec 2026|0|0|', '19 Dec 2026|4|0|', '20 Dec 2026|0|0|So far today.']);
    // Two pieces: the day alone is a dot, and the line starts at the 17th.
    expect(p.path('pl-new pl-lone')).toMatch(/^M14\.28\d* 75h0$/);
    expect(p.path('pl-new')?.match(/M/g)).toHaveLength(1);
    expect(p.path('pl-new')).toMatch(/^M57\.14\d* 50L71\.4/);
    expect(p.$('pl-note').textContent).toBe('Where the lines stop, the data does not cover the whole day.');
    p.key('Home');
    expect(p.plot.getAttribute('aria-valuetext')).toBe('13 Dec 2026: No figures for this day.');
    expect([...p.plot.querySelectorAll<HTMLElement>('.pl-dot')].map((d) => d.hidden)).toEqual([true, true]);
    p.dom.window.close();
  });

  it('a range that starts at midnight covers its first day; one that starts later does not', async () => {
    const midnight = await open([row('2026-12-19', 1, 1)], { now: Date.UTC(2026, 11, 20) });
    expect(midnight.walk()[0]).toBe('13 Dec 2026|0|0|');
    midnight.dom.window.close();
    const later = await open([row('2026-12-19', 1, 1)], { now: Date.UTC(2026, 11, 20, 0, 0, 1) });
    expect(later.walk().slice(0, 2)).toEqual(['13 Dec 2026|—|—|No figures for this day.', '14 Dec 2026|0|0|']);
    later.dom.window.close();
  });

  it('when the page cannot learn how far the data reaches, no day is said to be 0', async () => {
    const p = await open([row('2026-12-18', 1, 1), row('2026-12-20', 2, 0)], { range: 'all', reach: null });
    expect(p.walk()).toEqual(['18 Dec 2026|1|1|May be incomplete.', '19 Dec 2026|—|—|No figures for this day.', '20 Dec 2026|2|0|May be incomplete.']);
    expect(p.$('pl-note').textContent).toBe('Where the lines stop no players are listed, and this page could not check that the data covers the day.');
    p.dom.window.close();
  });

  it('while telemetry is held back, no day from then on is said to be 0', async () => {
    const held = { ...everything, held: { since: Date.UTC(2026, 11, 17, 9), size: null, failed: null } };
    const p = await open([row('2026-12-15', 2, 1), row('2026-12-17', 1, 1)], { range: 'all', reach: held });
    const none = (d: number) => `${d} Dec 2026|—|—|No figures for this day.`;
    expect(p.walk()).toEqual(['15 Dec 2026|2|1|', '16 Dec 2026|0|0|', '17 Dec 2026|1|1|May be incomplete.', none(18), none(19), none(20)]);
    p.dom.window.close();
    // Held from midnight: the day before it is whole.
    const midnight = await open([row('2026-12-15', 2, 1)], { range: 'all', reach: { ...held, held: { ...held.held, since: Date.UTC(2026, 11, 17) } } });
    expect(midnight.walk().slice(1, 3)).toEqual(['16 Dec 2026|0|0|', none(17)]);
    midnight.dom.window.close();
  });

  it('a day older than the 180 days events are kept is not said to be 0', async () => {
    const p = await open([row('2026-06-20', 1, 0), row('2026-12-19', 1, 0)], { range: 'all' });
    // 180 days before 20 December 15:00 is 23 June 15:00.
    expect(p.walk().slice(0, 5)).toEqual(['20 Jun 2026|1|0|May be incomplete.', ...[21, 22, 23].map((d) => `${d} Jun 2026|—|—|No figures for this day.`), '24 Jun 2026|0|0|']);
    p.dom.window.close();
  });

  it('an empty range says so and draws nothing', async () => {
    for (const range of ['7d', '30d', 'all'] as const) {
      const p = await open([], { range });
      expect([p.$('players-line').hidden, p.$('pl-none').hidden, p.$('pl-none').textContent]).toEqual([true, false, 'No players on any day the data covers.']);
      p.dom.window.close();
    }
  });

  it('a single day is a dot of each line, in the middle', async () => {
    const p = await open([row('2026-12-20', 3, 1)], { range: 'all' });
    expect([p.$('players-line').hidden, p.$('pl-none').hidden]).toEqual([false, true]);
    expect([p.path('pl-new'), p.path('pl-new pl-lone'), p.path('pl-returning pl-lone')]).toEqual([null, 'M50 0h0', 'M50 66.66666666666666h0']);
    expect(p.marks('x')).toEqual(['20 Dec']);
    expect(p.walk()).toEqual(['20 Dec 2026|3|1|So far today.']);
    p.dom.window.close();
  });

  it('30 days, and at most 400 however old or wrong a listed day is; the ones left out are counted', async () => {
    const month = await open([row('2026-12-01', 1, 0)], { range: '30d' });
    expect(month.walk()).toHaveLength(31);
    expect(month.marks('x')).toEqual(['20 Nov', '28 Nov', '5 Dec', '13 Dec', '20 Dec']);
    month.dom.window.close();
    const p = await open([row('1970-01-02', 1, 0), row('2026-12-19', 1, 0), row('2099-01-01', 9, 0)], { range: 'all' });
    const days = p.walk();
    expect([days.length, days[0], days[399]]).toEqual([400, '16 Nov 2025|—|—|No figures for this day.', '20 Dec 2026|0|0|So far today.']);
    expect(p.$('pl-note').textContent).toBe('Where the lines stop, the data does not cover the whole day. 2 listed days are not on the chart, which ends today and shows at most 400 days.');
    expect(p.doc.querySelectorAll('#perday td:first-child')).toHaveLength(3);
    p.dom.window.close();
  });
});

describe('players per day: reading it', () => {
  it('opens on the newest day, and the keys move the day, never past an end', async () => {
    const p = await open([row('2026-12-13', 5, 0), row('2026-12-20', 12, 7)], { range: 'all' });
    expect(p.read()).toBe('20 Dec 2026|12|7|So far today.');
    expect(['tabindex', 'role', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'].map((a) => p.plot.getAttribute(a))).toEqual(['0', 'slider', '1', '8', '8', '20 Dec 2026: 12 new, 7 returning. So far today.']);
    const at = (k: string) => (p.key(k), p.plot.getAttribute('aria-valuenow'));
    expect(['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].map(at)).toEqual(['8', '7', '6', '7', '1', '8', '1', '8']);
    expect([p.key('ArrowLeft'), p.key('Tab')]).toEqual([false, true]); // false: the page does not scroll as well
    p.dom.window.close();
  });

  it('the pointer picks the nearest day, by hover and by touch', async () => {
    const p = await open([row('2026-12-16', 5, 1), row('2026-12-20', 1, 1)], { range: 'all' });
    p.plot.getBoundingClientRect = () => ({ left: 100, width: 400 }) as DOMRect;
    const day = (type: string, clientX: number) => (p.plot.dispatchEvent(new p.dom.window.MouseEvent(type, { clientX })), p.$('pl-day').textContent);
    expect([day('pointermove', 149), day('pointermove', 151), day('pointerdown', 300), day('pointermove', 20), day('pointermove', 900)]).toEqual(['16 Dec 2026', '17 Dec 2026', '18 Dec 2026', '16 Dec 2026', '20 Dec 2026']);
    p.dom.window.close();
  });

  it('the figures\' axis: whole numbers from 0, five at most, up to the highest day', async () => {
    for (const [most, marks] of [[1, '0 1'], [4, '0 1 2 3 4'], [5, '0 2 4 6'], [17, '0 5 10 15 20'], [41, '0 20 40 60'], [230, '0 100 200 300']] as const) {
      const p = await open([row('2026-12-20', 0, most)]);
      expect(p.marks('y').join(' ')).toBe(marks);
      p.dom.window.close();
    }
  });

  it('the lines differ by more than colour, in the page\'s own colours', () => {
    expect(STATS_HTML).toContain('.pl-new{stroke:var(--accent)}.pl-returning{stroke:var(--ink);stroke-dasharray:6 4}');
  });

  it('the table is under the chart, closed at first, with the listed days and their figures', async () => {
    const p = await open([row('2026-12-18', 4, 2), row('2026-12-20', 1, 3)]);
    const fold = p.doc.querySelector('details') as HTMLDetailsElement;
    expect([fold.open, fold.querySelector('summary')?.textContent, fold.previousElementSibling?.id]).toEqual([false, 'Figures by day', 'pl-none']);
    expect([...fold.querySelectorAll('#perday tr')].slice(1).map((r) => r.textContent)).toEqual(['2026-12-1842', '2026-12-2013']);
    p.dom.window.close();
  });

  it('a day\'s name is text in the table and never reaches the chart; the page asks for nothing new', async () => {
    const p = await open([row('<img src=x onerror=alert(1)>', 1, 1), row('2026-12-20', 1, 1)]);
    expect(p.doc.querySelector('img')).toBeNull();
    expect(p.doc.querySelector('#perday td')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(p.$('players-line').innerHTML).not.toContain('onerror');
    expect(p.asked.sort()).toEqual(['accounts', 'crashes', 'feedback/count', 'funnel', 'health', 'loadouts', 'missions', 'online', 'per-day', 'reach', 'summary', 'testers']);
    p.dom.window.close();
  });

  it('the chart loads nothing: no address in its markup, its style or its script', () => {
    const own = PLAYERS_LINE_CSS + PLAYERS_LINE_HTML + PLAYERS_LINE_JS;
    expect(STATS_HTML).toContain(PLAYERS_LINE_JS.trim());
    expect(own).not.toMatch(/url\(|@import|\b(?:src|href)\b|https?:|fetch|import\(/);
  });
});
