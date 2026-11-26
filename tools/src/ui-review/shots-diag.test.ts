// The pure half of `ui:shots --diag` (PR 1815). Every input is a literal: nothing here reads the recorder it checks.
import { describe, expect, it } from 'vitest';
import { cpuByType, MAX_CONSOLE_RECORDS, parseDiagFlag, parseRecords, pathOf, summariseDiag, type DiagRecord } from './shots-diag';

const sample = (t: number, pages: string[], extra: Partial<Record<string, unknown>> = {}): DiagRecord =>
  ({
    t,
    kind: 'sample',
    contexts: 2,
    pages,
    cpu: { browser: 1, renderer: 10 * t, gpu: 20 * t },
    heapMb: pages.map(() => 50),
    load1: 1.5,
    freeMb: 4000,
    rssMb: 120,
    top: ['98.0 512000 chrome', '12.0 300000 node'],
    ...extra,
  }) as DiagRecord;

describe('parseDiagFlag', () => {
  it('is off without the flag', () => {
    expect(parseDiagFlag(['--port=5176'], '/repo')).toEqual({ dir: null });
  });
  it('resolves a relative directory against the root, and keeps an absolute one', () => {
    expect(parseDiagFlag(['--diag=out/d'], '/repo')).toEqual({ dir: '/repo/out/d' });
    expect(parseDiagFlag(['--diag=/abs/d'], '/repo')).toEqual({ dir: '/abs/d' });
  });
  it('refuses a bare flag, an empty value and a repeat', () => {
    expect(parseDiagFlag(['--diag'], '/repo')).toHaveProperty('problem');
    expect(parseDiagFlag(['--diag='], '/repo')).toHaveProperty('problem');
    expect(parseDiagFlag(['--diag=a', '--diag=b'], '/repo')).toHaveProperty('problem');
  });
});

describe('pathOf and cpuByType', () => {
  it('keeps the path and the query, drops the host', () => {
    expect(pathOf('http://localhost:5176/free-play/beit_sahwan_outskirts?kit')).toBe('/free-play/beit_sahwan_outskirts?kit');
    expect(pathOf('about:blank')).toBe('blank');
  });
  it('sums the CPU of every process of one type', () => {
    expect(cpuByType([{ type: 'renderer', cpuTime: 1.25 }, { type: 'renderer', cpuTime: 2 }, { type: 'gpu', cpuTime: 7 }])).toEqual({
      renderer: 3.3,
      gpu: 7,
    });
  });
  it("keys Chromium's own `GPU` in lower case, the key the summary reads (the smoke run's finding)", () => {
    expect(cpuByType([{ type: 'GPU', cpuTime: 4 }])).toEqual({ gpu: 4 });
  });
});

describe('parseRecords', () => {
  it('skips a torn last line and a foreign one, keeps the rest', () => {
    const text = '{"t":1,"kind":"shot","name":"01-menu"}\n{"nope":1}\n{"t":2,"kind":"sh';
    expect(parseRecords(text)).toEqual([{ t: 1, kind: 'shot', name: '01-menu' }]);
  });
});

describe('summariseDiag', () => {
  it('says plainly when nothing was recorded', () => {
    expect(summariseDiag([])).toContain('Nothing was recorded');
  });

  it('puts each capture beside the sample at or before it, with the gap since the last capture', () => {
    const md = summariseDiag([
      sample(0, ['/']),
      { t: 3, kind: 'shot', name: '01-menu' },
      sample(5, ['/', '/brigade', '/brigade']),
      { t: 140, kind: 'shot', name: '07d-hud-chips-kitted' },
    ]);
    expect(md).toContain('| 01-menu | 3.0 | 3.0 | 1 | 1.50 | 4000 | 0.0 | 0.0 | 50 |');
    expect(md).toContain('| 07d-hud-chips-kitted | 140.0 | 137.0 | 3 | 1.50 | 4000 | 100.0 | 50.0 | 50 |');
    expect(md).toContain('at most 3 page(s) open at once');
  });

  it('lists a slow load, a navigation that never loaded, and one still open at the end; not a quick load', () => {
    const md = summariseDiag([
      sample(0, ['/']),
      { t: 1, kind: 'nav', page: 1, path: '/brigade' },
      { t: 2, kind: 'load', page: 1, path: '/brigade' },
      { t: 10, kind: 'nav', page: 1, path: '/free-play/a' },
      { t: 31, kind: 'load', page: 1, path: '/free-play/a' },
      { t: 40, kind: 'nav', page: 1, path: '/free-play/b' },
      { t: 75, kind: 'nav', page: 1, path: '/mission/m' },
    ]);
    expect(md).toContain('or never loaded: 3');
    expect(md).toContain('| /free-play/a | page 1 | 10.0 | 21.0 s |');
    expect(md).toContain('| /free-play/b | page 1 | 40.0 | never loaded (navigated away at 75.0 s) |');
    expect(md).toContain('| /mission/m | page 1 | 75.0 | never loaded (still open at the end) |');
    expect(md).not.toContain('| /brigade |');
  });

  it('a page closed before it loaded is not reported as still open', () => {
    const md = summariseDiag([sample(0, ['/']), { t: 1, kind: 'nav', page: 2, path: '/x' }, { t: 2, kind: 'close', page: 2, path: '/x' }]);
    expect(md).toContain('or never loaded: 0');
  });

  it('counts crashes and console errors, and names the cap when it was reached', () => {
    const errors: DiagRecord[] = Array.from({ length: MAX_CONSOLE_RECORDS }, (_, i) => ({ t: i, kind: 'console', page: 1, text: 'WebGL: CONTEXT_LOST_WEBGL' }));
    const md = summariseDiag([sample(0, ['/']), { t: 9, kind: 'crash', page: 1, path: '/free-play/a' }, ...errors]);
    expect(md).toContain('Page crashes: 1');
    expect(md).toContain('- 9.0 s: page 1 at `/free-play/a`');
    expect(md).toContain(`Console errors recorded: ${MAX_CONSOLE_RECORDS} (the cap; there were more)`);
  });

  it('names the busiest processes of the LAST sample', () => {
    const md = summariseDiag([sample(0, ['/'], { top: ['1.0 1 first'] }), sample(5, ['/'], { top: ['99.0 2 last'] })]);
    expect(md).toContain('- `99.0 2 last`');
    expect(md).not.toContain('first');
  });
});
