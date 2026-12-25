/**
 * GH-3181: read a Chrome trace taken by `frame-gap-trace.ts` and say what filled each long gap between two frames.
 *
 *   tsx src/perf/frame-gap-read.ts <trace.json> [--over=30] [--after-mark=gap:pointerdown] [--top=14] [--min=1.5] [--window=a,b]
 *
 * A frame is one `gap:frame` measure (the page's wrap of `renderer.frame`, plus the one-pixel read when it was on). A gap
 * is the time from one frame's START to the next one's: at 60 Hz it is 16.7 ms. For each gap over `--over` it prints, for
 * the page's main thread, the other threads of the page's process and the GPU process: the slices that overlap it (clipped
 * to it, nested), and the sampled JS self time by function. Everything here is pure but `main`.
 */
import fs from 'node:fs';

export interface TraceEvent {
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly ph: string;
  readonly cat?: string;
  readonly name: string;
  readonly dur?: number;
  readonly id?: string | number;
  readonly id2?: { local?: string; global?: string };
  readonly args?: Record<string, unknown>;
}

export interface Slice {
  readonly pid: number;
  readonly tid: number;
  readonly name: string;
  readonly cat: string;
  /** Microseconds on the trace clock. */
  readonly start: number;
  readonly end: number;
  readonly args?: Record<string, unknown>;
}

export interface Frame {
  readonly pid: number;
  readonly tid: number;
  readonly start: number;
  readonly end: number;
}

export interface Gap {
  /** Index of the frame the gap follows. */
  readonly index: number;
  /** Start of that frame to the start of the next, ms. */
  readonly ms: number;
  /** End of that frame to the start of the next: the part outside `frame()`, ms. */
  readonly outsideMs: number;
  readonly from: number;
  readonly to: number;
  readonly frameEnd: number;
}

/** Every duration slice: `X` as it stands, and `B`/`E` paired per thread (a `B` the trace ended inside is dropped). */
export function slicesOf(events: readonly TraceEvent[]): Slice[] {
  const out: Slice[] = [];
  const open = new Map<string, TraceEvent[]>();
  for (const e of events) {
    if (e.ph === 'X') {
      out.push({
        pid: e.pid,
        tid: e.tid,
        name: e.name,
        cat: e.cat ?? '',
        start: e.ts,
        end: e.ts + (e.dur ?? 0),
        ...(e.args ? { args: e.args } : {}),
      });
    } else if (e.ph === 'B') {
      const k = `${e.pid}:${e.tid}`;
      const stack = open.get(k);
      if (stack) stack.push(e);
      else open.set(k, [e]);
    } else if (e.ph === 'E') {
      const b = open.get(`${e.pid}:${e.tid}`)?.pop();
      if (b)
        out.push({
          pid: b.pid,
          tid: b.tid,
          name: b.name,
          cat: b.cat ?? '',
          start: b.ts,
          end: e.ts,
          ...(b.args ? { args: b.args } : {}),
        });
    }
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** `performance.measure(name)` pairs (`b`/`e` async events of `blink.user_timing`), in order of start. */
export function measuresOf(events: readonly TraceEvent[], name: string): Frame[] {
  const open = new Map<string, TraceEvent>();
  const out: Frame[] = [];
  for (const e of events) {
    if (e.name !== name || (e.ph !== 'b' && e.ph !== 'e')) continue;
    const k = `${e.pid}:${String(e.id ?? e.id2?.local ?? e.id2?.global ?? '')}`;
    if (e.ph === 'b') open.set(k, e);
    else {
      const b = open.get(k);
      if (b) {
        out.push({ pid: b.pid, tid: b.tid, start: b.ts, end: e.ts });
        open.delete(k);
      }
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** `performance.mark(name)` times, in order. */
export function marksOf(events: readonly TraceEvent[], name: string): number[] {
  return events
    .filter((e) => e.name === name && (e.ph === 'R' || e.ph === 'I' || e.ph === 'i' || e.ph === 'n'))
    .map((e) => e.ts)
    .sort((a, b) => a - b);
}

/** The gaps over `overMs`, start to start. `after`: only gaps that end after this time (trace clock, microseconds). */
/**
 * Time 0 of a reading: the LAST press, or the first frame when there is none. A `+press` page has two (the press on open
 * ground, then the order), and the order is the one a gap is timed from; the earlier press shows at a negative time.
 */
export function timeZero(marks: readonly number[], firstFrame: number): number {
  return marks.length === 0 ? firstFrame : marks[marks.length - 1];
}

export function gapsOf(frames: readonly Frame[], overMs: number, after = -Infinity): Gap[] {
  const out: Gap[] = [];
  for (let i = 0; i + 1 < frames.length; i++) {
    const ms = (frames[i + 1].start - frames[i].start) / 1000;
    if (ms > overMs && frames[i + 1].start > after)
      out.push({
        index: i,
        ms,
        outsideMs: (frames[i + 1].start - frames[i].end) / 1000,
        from: frames[i].start,
        to: frames[i + 1].start,
        frameEnd: frames[i].end,
      });
  }
  return out;
}

export interface ThreadNames {
  readonly process: Map<number, string>;
  readonly thread: Map<string, string>;
}

export function namesOf(events: readonly TraceEvent[]): ThreadNames {
  const process = new Map<number, string>();
  const thread = new Map<string, string>();
  for (const e of events) {
    if (e.ph !== 'M') continue;
    const n = (e.args as { name?: string } | undefined)?.name;
    if (typeof n !== 'string') continue;
    if (e.name === 'process_name') process.set(e.pid, n);
    else if (e.name === 'thread_name') thread.set(`${e.pid}:${e.tid}`, n);
  }
  return { process, thread };
}

export interface ThreadRead {
  readonly key: string;
  readonly label: string;
  /** Time covered by at least one slice inside the window, ms: how busy the thread was. */
  readonly busyMs: number;
  /** Slices at least `minMs` long inside the window, clipped to it, with their nesting depth. */
  readonly rows: {
    readonly depth: number;
    readonly name: string;
    readonly ms: number;
    readonly atMs: number;
    readonly note: string;
  }[];
}

const NOTE_KEYS = [
  'url',
  'functionName',
  'type',
  'src_func',
  'src_file',
  'imageType',
  'scriptName',
  'usedHeapSizeBefore',
  'usedHeapSizeAfter',
];

function noteOf(args: Record<string, unknown> | undefined): string {
  if (!args) return '';
  const flat: Record<string, unknown> = { ...args, ...((args.data as Record<string, unknown> | undefined) ?? {}) };
  const parts: string[] = [];
  for (const k of NOTE_KEYS) {
    const v = flat[k];
    if (typeof v === 'string' || typeof v === 'number')
      parts.push(
        `${k}=${String(v)
          .replace(/^https?:\/\/[^/]+/, '')
          .slice(0, 70)}`
      );
  }
  return parts.join(' ');
}

/** What each thread did inside [from, to]: its busy time and its slices of `minMs` or more, nested. */
export function threadsIn(slices: readonly Slice[], names: ThreadNames, from: number, to: number, minMs: number): ThreadRead[] {
  const by = new Map<string, Slice[]>();
  for (const s of slices) {
    if (s.end <= from || s.start >= to) continue;
    const k = `${s.pid}:${s.tid}`;
    const list = by.get(k);
    if (list) list.push(s);
    else by.set(k, [s]);
  }
  const out: ThreadRead[] = [];
  for (const [key, list] of by) {
    // Busy: the union of the clipped slices.
    let busy = 0;
    let coveredTo = from;
    for (const s of list) {
      const a = Math.max(s.start, coveredTo);
      const b = Math.min(s.end, to);
      if (b > a) {
        busy += b - a;
        coveredTo = b;
      }
    }
    const rows: ThreadRead['rows'][number][] = [];
    const stack: Slice[] = [];
    for (const s of list) {
      while (stack.length > 0 && stack[stack.length - 1].end <= s.start) stack.pop();
      const ms = (Math.min(s.end, to) - Math.max(s.start, from)) / 1000;
      if (ms >= minMs)
        rows.push({ depth: stack.length, name: s.name, ms, atMs: (Math.max(s.start, from) - from) / 1000, note: noteOf(s.args) });
      stack.push(s);
    }
    const pid = Number(key.split(':')[0]);
    out.push({
      key,
      label: `${names.process.get(pid) ?? `pid ${pid}`} / ${names.thread.get(key) ?? key}`,
      busyMs: busy / 1000,
      rows,
    });
  }
  return out.sort((a, b) => b.busyMs - a.busyMs);
}

interface ProfileNode {
  id: number;
  parent?: number;
  callFrame: { functionName: string; url?: string; lineNumber?: number };
}

export interface SampleRow {
  readonly key: string;
  readonly selfMs: number;
  readonly totalMs: number;
}

/**
 * The sampled JS time by function inside [from, to] for one process: self time, and total time (the function anywhere on
 * the stack). From the `Profile` / `ProfileChunk` events of `disabled-by-default-v8.cpu_profiler`.
 */
export function samplesIn(
  events: readonly TraceEvent[],
  pid: number,
  from: number,
  to: number
): { sampledMs: number; rows: SampleRow[] } {
  const self = new Map<string, number>();
  const total = new Map<string, number>();
  let sampled = 0;
  const profiles = new Map<string, { nodes: Map<number, ProfileNode>; t: number }>();
  for (const e of events) {
    if (e.pid !== pid || (e.name !== 'Profile' && e.name !== 'ProfileChunk')) continue;
    const id = String(e.id ?? '');
    const data = (
      e.args as
        | { data?: { startTime?: number; cpuProfile?: { nodes?: ProfileNode[]; samples?: number[] }; timeDeltas?: number[] } }
        | undefined
    )?.data;
    if (!data) continue;
    let p = profiles.get(id);
    if (!p) {
      p = { nodes: new Map(), t: data.startTime ?? e.ts };
      profiles.set(id, p);
    }
    if (e.name === 'Profile') continue;
    for (const n of data.cpuProfile?.nodes ?? []) p.nodes.set(n.id, n);
    const samples = data.cpuProfile?.samples ?? [];
    const deltas = data.timeDeltas ?? [];
    for (let i = 0; i < samples.length; i++) {
      const dt = deltas[i] ?? 0;
      p.t += dt;
      if (p.t <= from || p.t > to) continue;
      const seen = new Set<string>();
      let first = true;
      for (let n = p.nodes.get(samples[i]); n; n = n.parent !== undefined ? p.nodes.get(n.parent) : undefined) {
        const f = n.callFrame;
        const file = (f.url ?? '')
          .replace(/^https?:\/\/[^/]+/, '')
          .replace(/\?.*$/, '')
          .split('/')
          .slice(-2)
          .join('/');
        const key = `${f.functionName || '(anonymous)'}  ${file || '(native)'}${file ? `:${(f.lineNumber ?? 0) + 1}` : ''}`;
        if (first) {
          self.set(key, (self.get(key) ?? 0) + dt);
          if (f.functionName !== '(idle)' && f.functionName !== '(program)') sampled += dt;
          first = false;
        }
        if (!seen.has(key)) {
          seen.add(key);
          total.set(key, (total.get(key) ?? 0) + dt);
        }
      }
    }
  }
  const rows = [...total.keys()].map((key) => ({
    key,
    selfMs: (self.get(key) ?? 0) / 1000,
    totalMs: (total.get(key) ?? 0) / 1000,
  }));
  return { sampledMs: sampled / 1000, rows };
}

export function readTrace(file: string): TraceEvent[] {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as TraceEvent[] | { traceEvents: TraceEvent[] };
  return Array.isArray(raw) ? raw : raw.traceEvents;
}

function main(): void {
  const file = process.argv[2];
  const arg = (k: string, d: string): string => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
  const over = Number(arg('over', '30'));
  const top = Number(arg('top', '14'));
  const minMs = Number(arg('min', '1.5'));
  const markName = arg('after-mark', 'gap:pointerdown');
  const events = readTrace(file);
  const names = namesOf(events);
  const frames = measuresOf(events, 'gap:frame');
  if (frames.length < 2) {
    console.log(`no frames in ${file}: ${frames.length} gap:frame measure(s) among ${events.length} events`);
    process.exitCode = 1;
    return;
  }
  const marks = marksOf(events, markName);
  const t0 = timeZero(marks, frames[0].start);
  const starts = frames.map((f) => f.start);
  const deltas = starts
    .slice(1)
    .map((s, i) => (s - starts[i]) / 1000)
    .sort((a, b) => a - b);
  const pct = (p: number): number => deltas[Math.min(deltas.length - 1, Math.floor(p * deltas.length))];
  console.log(
    `${file}\n  ${events.length} events, ${frames.length} frames over ${((starts[starts.length - 1] - starts[0]) / 1e6).toFixed(2)} s; ` +
      `start-to-start median ${pct(0.5).toFixed(1)} ms, p95 ${pct(0.95).toFixed(1)} ms, worst ${deltas[deltas.length - 1].toFixed(1)} ms; ` +
      `${markName}: ${
        marks.length === 0
          ? 'none (times are from the first frame)'
          : `${marks.length}, the last is time 0${
              marks.length > 1
                ? ` (the others at ${marks
                    .slice(0, -1)
                    .map((m) => ((m - t0) / 1000).toFixed(0))
                    .join(', ')} ms)`
                : ''
            }`
      }`
  );
  // `--window=a,b`: read that stretch (ms from time 0) as if it were one gap, whatever the frames did in it.
  const win = arg('window', '');
  const gaps: Gap[] = win
    ? [
        {
          index: -1,
          ms: Number(win.split(',')[1]) - Number(win.split(',')[0]),
          outsideMs: 0,
          from: t0 + Number(win.split(',')[0]) * 1000,
          to: t0 + Number(win.split(',')[1]) * 1000,
          frameEnd: 0,
        },
      ]
    : gapsOf(frames, over);
  console.log(
    `  gaps over ${over} ms: ${gaps.length === 0 ? 'none' : gaps.map((g) => `${g.ms.toFixed(1)} ms at ${((g.from - t0) / 1000).toFixed(0)} ms`).join(', ')}`
  );
  const slices = slicesOf(events);
  const pagePid = frames[0].pid;
  for (const g of gaps) {
    console.log(
      `\n== gap of ${g.ms.toFixed(1)} ms after frame ${g.index}: from ${((g.from - t0) / 1000).toFixed(1)} to ${((g.to - t0) / 1000).toFixed(1)} ms; ${(g.ms - g.outsideMs).toFixed(1)} ms inside frame(), ${g.outsideMs.toFixed(1)} ms outside`
    );
    for (const th of threadsIn(slices, names, g.from, g.to, minMs)) {
      if (th.busyMs < minMs) continue;
      console.log(`  -- ${th.label}: busy ${th.busyMs.toFixed(1)} of ${g.ms.toFixed(1)} ms`);
      for (const r of th.rows.slice(0, 60))
        console.log(
          `     ${'  '.repeat(Math.min(r.depth, 12))}${r.name} ${r.ms.toFixed(1)} ms @${r.atMs.toFixed(1)}${r.note ? `  [${r.note}]` : ''}`
        );
      if (th.rows.length > 60) console.log(`     ... and ${th.rows.length - 60} more`);
    }
    const s = samplesIn(events, pagePid, g.from, g.to);
    console.log(`  -- sampled JS in the page's process: ${s.sampledMs.toFixed(1)} ms`);
    for (const r of [...s.rows].sort((a, b) => b.selfMs - a.selfMs).slice(0, top))
      if (r.selfMs >= 0.3) console.log(`     self ${r.selfMs.toFixed(1).padStart(6)} ms  ${r.key}`);
    for (const r of [...s.rows].sort((a, b) => b.totalMs - a.totalMs).slice(0, top))
      if (r.totalMs >= 1) console.log(`     total ${r.totalMs.toFixed(1).padStart(5)} ms  ${r.key}`);
  }
}

if (process.argv[1] && process.argv[1].endsWith('frame-gap-read.ts')) main();
