// `ui:shots --diag=<dir>`: a recorder for the question "why do battlefield pages get slower and slower during one walk" (PR 1815).
//
//   pnpm ui:shots -- ... --diag=<dir>                            record while the walk runs (CI's visual-shots job)
//   tsx src/ui-review/shots-diag.ts --summary=<dir>              print the recording as Markdown (CI pipes it to the run summary)
//
// Since the visual split (PR 1771) the walk stops at 12 or 14 of its 34 captures on CI: one battlefield page after another takes longer
// to boot (60 s and no `__lions`, then 130 s, then 38 s, then a 30 s `page.goto` timeout ends the run). A warm Vite cache was tried
// first and changed nothing (the warm-up booted the battlefield in 12 to 14 s, Vite printed no optimise line, the walk still stopped),
// so the cause is something that ACCUMULATES during the walk. This records what could accumulate, with a timestamp on everything:
//
// - `<dir>/samples.jsonl`, one JSON record a line, written synchronously (a crash or a step timeout keeps every line already written):
//   - `sample` every 5 s: contexts and pages open (and each page's path), the cumulative CPU seconds of each Chromium process type
//     (`SystemInfo.getProcessInfo` over the browser's CDP session), each page's JS heap, the load average, free memory, this process's
//     RSS, and the busiest processes on the machine (`ps`, Linux only);
//   - `shot` for each capture written, `nav` and `load` for each main-frame navigation, `crash` and `close` for each page, and
//     `console` for each console error (capped, so a page that logs in a loop cannot fill the disk);
// - `<dir>/dev-server.log`, the dev server's own output, which `ensureDevServer` otherwise prints only when the server fails to start.
//
// REPORT ONLY. Without `--diag` nothing here runs and the walk is byte-for-byte the walk it was. Every probe swallows its own failure:
// a recorder that could end the walk would change the thing it measures.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, CDPSession, Page } from 'playwright';
import { isMain } from '../../is-main.mjs';

export const SAMPLES_FILE = 'samples.jsonl';
export const DEV_SERVER_LOG = 'dev-server.log';
export const SAMPLE_EVERY_MS = 5000;
const DISCOVER_EVERY_MS = 1000;
const PROBE_TIMEOUT_MS = 2000;
/** Console errors recorded at most (each truncated), so a page logging in a loop cannot fill the runner's disk. */
export const MAX_CONSOLE_RECORDS = 200;
/** A navigation whose load took at least this long is listed in the summary. */
export const SLOW_LOAD_S = 10;

export interface SampleRecord {
  t: number;
  kind: 'sample';
  contexts: number;
  pages: string[];
  /** Cumulative CPU seconds per Chromium process type (browser, renderer, gpu, utility...), summed over processes of that type. */
  cpu: Record<string, number>;
  /** Per open page, its used JS heap in MB, in the order of `pages`; null where the page did not answer in time. */
  heapMb: (number | null)[];
  load1: number;
  freeMb: number;
  rssMb: number;
  top: string[];
}
export type EventRecord =
  | { t: number; kind: 'shot'; name: string }
  | { t: number; kind: 'skip'; name: string; reason: string }
  | { t: number; kind: 'nav' | 'load' | 'crash' | 'close'; page: number; path: string }
  | { t: number; kind: 'console'; page: number; text: string };
export type DiagRecord = SampleRecord | EventRecord;

/** `--diag=<dir>`, resolved against `root`, or null when the flag is absent. A bare `--diag` or an empty value is a usage problem. Pure. */
export function parseDiagFlag(argv: readonly string[], root: string): { dir: string | null } | { problem: string } {
  const hits = argv.filter((a) => a === '--diag' || a.startsWith('--diag='));
  if (hits.length === 0) return { dir: null };
  if (hits.length > 1) return { problem: '--diag was given more than once' };
  const value = hits[0].startsWith('--diag=') ? hits[0].slice('--diag='.length) : '';
  if (value === '') return { problem: '--diag needs a directory: --diag=<dir>' };
  return { dir: path.resolve(root, value) };
}

/** The path and query of a page URL, which is all the recording needs (the host is always the local dev server). Pure. */
export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

/**
 * One cumulative-CPU table per process type from `SystemInfo.getProcessInfo`'s `processInfo`, keyed in lower case: Chromium names the
 * GPU process `GPU` and the others `browser` and `renderer`, and the summary reads `gpu` (found by the smoke run, PR 1815). Pure.
 */
export function cpuByType(processInfo: readonly { type: string; cpuTime: number }[]): Record<string, number> {
  const sum: Record<string, number> = {};
  for (const p of processInfo) {
    const type = p.type.toLowerCase();
    sum[type] = (sum[type] ?? 0) + p.cpuTime;
  }
  // Rounded once, at the end (GH-2618): rounding the running total after each process made four renderers at 0.05 s read 0.4.
  const out: Record<string, number> = {};
  for (const [type, cpu] of Object.entries(sum)) out[type] = Math.round(cpu * 10) / 10;
  return out;
}

export interface Diag {
  shot(name: string): void;
  /** A state the walk could not take and went on without (GH-1830): written to the trace so the summary lists it. */
  skip(name: string, reason: string): void;
  stop(): Promise<void>;
}

function timeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    p.catch(() => null),
    new Promise<null>((r) => {
      const timer: NodeJS.Timeout = setTimeout(() => r(null), ms);
      timer.unref();
    }),
  ]);
}

/** Start recording into `dir` against `browser`. Never throws: a recorder that cannot start records nothing, and says so once. */
export async function startDiag(browser: Browser, dir: string, tag: string): Promise<Diag> {
  const started = Date.now();
  const file = path.join(dir, SAMPLES_FILE);
  const t = () => Math.round((Date.now() - started) / 100) / 10;
  let consoleLeft = MAX_CONSOLE_RECORDS;
  const write = (r: DiagRecord) => {
    try {
      appendFileSync(file, `${JSON.stringify(r)}\n`);
    } catch {
      // report only
    }
  };
  try {
    mkdirSync(dir, { recursive: true });
  } catch (err) {
    console.log(`[${tag}] --diag: cannot create ${dir} (${String(err)}); nothing is recorded`);
  }
  let cdp: CDPSession | null = null;
  try {
    cdp = await browser.newBrowserCDPSession();
  } catch {
    cdp = null; // not Chromium: the cpu table stays empty
  }

  const ids = new WeakMap<Page, number>();
  let nextId = 1;
  const allPages = () => browser.contexts().flatMap((c) => c.pages());
  // A page is watched from the moment it is CREATED: every context made after this point reports its pages through its own `page`
  // event, which fires before `newPage()` resolves, so the first navigation, its load and an early console error are all seen. The
  // 1 s poll is the fallback for a page that existed before the recorder started; it writes no `nav` of its own, because a page found
  // late may already have loaded, and a nav with no load would be misreported as "never loaded" (both found by the smoke run).
  const watch = (page: Page) => {
    if (ids.has(page)) return;
    const id = nextId++;
    ids.set(page, id);
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) write({ t: t(), kind: 'nav', page: id, path: pathOf(f.url()) });
    });
    page.on('load', () => write({ t: t(), kind: 'load', page: id, path: pathOf(page.url()) }));
    page.on('crash', () => write({ t: t(), kind: 'crash', page: id, path: pathOf(page.url()) }));
    page.on('close', () => write({ t: t(), kind: 'close', page: id, path: pathOf(page.url()) }));
    page.on('console', (m) => {
      if (m.type() !== 'error' || consoleLeft <= 0) return;
      consoleLeft--;
      write({ t: t(), kind: 'console', page: id, text: m.text().slice(0, 300) });
    });
  };
  const discover = () => {
    for (const page of allPages()) watch(page);
  };
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args: Parameters<Browser['newContext']>) => {
    const ctx = await newContext(...args);
    ctx.on('page', watch);
    return ctx;
  };

  const top = (): string[] => {
    if (process.platform !== 'linux') return [];
    try {
      return execFileSync('ps', ['-eo', 'pcpu,rss,comm', '--sort=-pcpu'], { encoding: 'utf8', timeout: PROBE_TIMEOUT_MS })
        .split('\n')
        .slice(1, 7)
        .map((l) => l.trim().replace(/\s+/g, ' '))
        .filter((l) => l !== '');
    } catch {
      return [];
    }
  };

  const sample = async () => {
    discover();
    const pages = allPages();
    const info = cdp
      ? await timeout(cdp.send('SystemInfo.getProcessInfo') as Promise<{ processInfo: { type: string; cpuTime: number }[] }>, PROBE_TIMEOUT_MS)
      : null;
    const heapMb = await Promise.all(
      pages.map((p) =>
        timeout(
          p.evaluate(() => {
            const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
            return m ? Math.round(m.usedJSHeapSize / 1048576) : null;
          }),
          PROBE_TIMEOUT_MS
        )
      )
    );
    write({
      t: t(),
      kind: 'sample',
      contexts: browser.contexts().length,
      pages: pages.map((p) => pathOf(p.url())),
      cpu: info ? cpuByType(info.processInfo) : {},
      heapMb,
      load1: Math.round(os.loadavg()[0] * 100) / 100,
      freeMb: Math.round(os.freemem() / 1048576),
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
      top: top(),
    });
  };

  let stopped = false;
  const discoverTimer = setInterval(discover, DISCOVER_EVERY_MS);
  discoverTimer.unref();
  let sampleTimer: NodeJS.Timeout | null = null;
  const loop = async () => {
    if (stopped) return;
    try {
      await sample();
    } catch {
      // report only
    }
    if (!stopped) {
      sampleTimer = setTimeout(() => void loop(), SAMPLE_EVERY_MS);
      sampleTimer.unref();
    }
  };
  await loop();
  console.log(`[${tag}] --diag: recording into ${dir}`);

  return {
    shot(name) {
      write({ t: t(), kind: 'shot', name });
    },
    skip(name, reason) {
      write({ t: t(), kind: 'skip', name, reason });
    },
    async stop() {
      if (stopped) return;
      try {
        await sample(); // the last state, before the browser closes
      } catch {
        // report only
      }
      stopped = true;
      clearInterval(discoverTimer);
      if (sampleTimer) clearTimeout(sampleTimer);
      try {
        await cdp?.detach();
      } catch {
        // report only
      }
    },
  };
}

/**
 * Whether a parsed line carries every field `summariseDiag` reads for its kind (GH-2618): a `sample` its arrays and its cpu table, a
 * `skip` and a `console` the strings it escapes, a page event its page and path. A line of another kind is foreign. Pure.
 */
function isRecord(r: unknown): r is DiagRecord {
  if (typeof r !== 'object' || r === null) return false;
  const o = r as Record<string, unknown>;
  if (typeof o.t !== 'number') return false;
  const str = (k: string) => typeof o[k] === 'string';
  const num = (k: string) => typeof o[k] === 'number';
  switch (o.kind) {
    case 'sample':
      return num('contexts') && Array.isArray(o.pages) && typeof o.cpu === 'object' && o.cpu !== null && Array.isArray(o.heapMb) && Array.isArray(o.top);
    case 'shot':
      return str('name');
    case 'skip':
      return str('name') && str('reason');
    case 'nav':
    case 'load':
    case 'crash':
    case 'close':
      return num('page') && str('path');
    case 'console':
      return num('page') && str('text');
    default:
      return false;
  }
}

/**
 * The JSONL lines back as records. A torn or foreign line (a write cut off by a step timeout), or one missing a field the summary
 * reads, is skipped, not fatal: the CI step that prints the summary must not fail on the recording it summarises. Pure.
 */
export function parseRecords(text: string): DiagRecord[] {
  const out: DiagRecord[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const r: unknown = JSON.parse(line);
      if (isRecord(r)) out.push(r);
    } catch {
      // torn line
    }
  }
  return out;
}

const fmt = (n: number | undefined, digits = 1) => (n === undefined || !Number.isFinite(n) ? '-' : n.toFixed(digits));

/** The recording as Markdown for a run summary. Pure. An empty recording says so, rather than printing empty tables. */
export function summariseDiag(records: readonly DiagRecord[]): string {
  const samples = records.filter((r): r is SampleRecord => r.kind === 'sample');
  const shots = records.filter((r): r is Extract<EventRecord, { kind: 'shot' }> => r.kind === 'shot');
  const skips = records.filter((r): r is Extract<EventRecord, { kind: 'skip' }> => r.kind === 'skip');
  const lines: string[] = ['### ui:shots diagnosis', ''];
  if (samples.length === 0 && shots.length === 0 && skips.length === 0) {
    lines.push('Nothing was recorded: the walk never reached the browser, or `--diag` was not given.');
    return `${lines.join('\n')}\n`;
  }
  const last = samples[samples.length - 1];
  const maxPages = Math.max(0, ...samples.map((s) => s.pages.length));
  lines.push(
    `${shots.length} capture(s) in ${fmt(last?.t ?? shots[shots.length - 1]?.t)} s; ${samples.length} sample(s); ` +
      `at most ${maxPages} page(s) open at once; ${last ? last.contexts : '-'} context(s) at the last sample.`,
    ''
  );

  // The sample at or just before time t: what the machine looked like when that capture was written.
  const at = (time: number) => {
    let hit: SampleRecord | undefined;
    for (const s of samples) if (s.t <= time) hit = s;
    return hit ?? samples[0];
  };
  lines.push('| capture | t (s) | gap (s) | pages | load avg | free MB | gpu cpu s | renderer cpu s | max heap MB |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  let prev = 0;
  for (const s of shots) {
    const m = at(s.t);
    const heap = m ? m.heapMb.filter((h): h is number => h !== null) : [];
    lines.push(
      `| ${s.name} | ${fmt(s.t)} | ${fmt(s.t - prev)} | ${m ? m.pages.length : '-'} | ${fmt(m?.load1, 2)} | ${m ? m.freeMb : '-'} | ` +
        `${fmt(m?.cpu.gpu)} | ${fmt(m?.cpu.renderer)} | ${heap.length ? Math.max(...heap) : '-'} |`
    );
    prev = s.t;
  }
  lines.push('');

  // A skipped state is a hole in the walk that the walk went on past: always named, never silent (GH-1830).
  lines.push(`States skipped (the walk went on without them): ${skips.length}`, '');
  for (const s of skips) lines.push(`- ${fmt(s.t)} s: \`${s.name}\`: ${s.reason.replace(/`/g, "'")}`);
  if (skips.length) lines.push('');

  // Each nav paired with the next load on the same page; a nav with no load before the next nav (or the end) never loaded.
  const slow: string[] = [];
  const open = new Map<number, { t: number; path: string }>();
  for (const r of records) {
    if (r.kind === 'nav') {
      const before = open.get(r.page);
      if (before) slow.push(`| ${before.path} | page ${r.page} | ${fmt(before.t)} | never loaded (navigated away at ${fmt(r.t)} s) |`);
      open.set(r.page, { t: r.t, path: r.path });
    } else if (r.kind === 'load') {
      const before = open.get(r.page);
      if (before && r.t - before.t >= SLOW_LOAD_S) slow.push(`| ${before.path} | page ${r.page} | ${fmt(before.t)} | ${fmt(r.t - before.t)} s |`);
      open.delete(r.page);
    } else if (r.kind === 'close') {
      open.delete(r.page);
    }
  }
  for (const [page, o] of open) slow.push(`| ${o.path} | page ${page} | ${fmt(o.t)} | never loaded (still open at the end) |`);
  lines.push(`Navigations that took ${SLOW_LOAD_S} s or more to load, or never loaded: ${slow.length}`, '');
  if (slow.length) lines.push('| path | page | started (s) | load |', '|---|---|---|---|', ...slow, '');

  const crashes = records.filter((r) => r.kind === 'crash');
  lines.push(`Page crashes: ${crashes.length}`, '');
  for (const c of crashes) if (c.kind === 'crash') lines.push(`- ${fmt(c.t)} s: page ${c.page} at \`${c.path}\``);
  if (crashes.length) lines.push('');

  const errors = records.filter((r): r is Extract<EventRecord, { kind: 'console' }> => r.kind === 'console');
  lines.push(`Console errors recorded: ${errors.length}${errors.length >= MAX_CONSOLE_RECORDS ? ' (the cap; there were more)' : ''}`, '');
  for (const e of errors.slice(0, 10)) lines.push(`- ${fmt(e.t)} s, page ${e.page}: \`${e.text.replace(/`/g, "'").slice(0, 160)}\``);
  if (errors.length) lines.push('');

  if (last && last.top.length) {
    lines.push(`Busiest processes at the last sample (${fmt(last.t)} s; %cpu, rss KB, command):`, '');
    for (const p of last.top) lines.push(`- \`${p}\``);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

if (isMain(import.meta.url, process.argv[1])) {
  const hit = process.argv.slice(2).find((a) => a.startsWith('--summary='));
  const dir = hit?.slice('--summary='.length);
  let text = '';
  try {
    if (dir) text = readFileSync(path.join(dir, SAMPLES_FILE), 'utf8');
  } catch {
    text = '';
  }
  process.stdout.write(summariseDiag(parseRecords(text)));
}
