/**
 * GH-3181: what a long frame's time went on, by function, from a page sampled with `frame-gap-trace.ts`'s `+cpu`.
 *
 *   tsx src/perf/frame-gap-cpu.ts <dir>/<case>.cpuprofile [--over=30] [--has=rebuildTerrain] [--min=1] [--depth=14] [--top=12]
 *
 * A BUSY STRETCH is a run of samples with script on the stack: it ends at a sample the profile calls `(idle)` or
 * `(program)` (the thread between two tasks). An animation frame's callback is one task, so a stretch is one frame's
 * script, or a timer's. A sample in the garbage collector does not end a stretch. Each stretch of `--over` milliseconds
 * or more is printed as its call tree, a function's time being its own and everything it called, and then as the files
 * the time was spent in. `--has` keeps the stretches with that function somewhere on a stack.
 *
 * A sample stands for the time until the next one. Sampling slows a page a little, so read shares here and frame times
 * on a page that was not sampled.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CpuProfile {
  nodes: {
    id: number;
    callFrame: { functionName: string; url: string; lineNumber: number };
    children?: number[];
  }[];
  /** Microseconds. */
  startTime: number;
  endTime: number;
  samples: number[];
  timeDeltas: number[];
}

export interface Stretch {
  /** Milliseconds from the profile's start. */
  fromMs: number;
  ms: number;
  /** Each sampled function's own time in the stretch, in milliseconds, by node id. */
  self: Map<number, number>;
}

export interface TreeLine {
  depth: number;
  name: string;
  where: string;
  /** Its own time and everything it called. */
  ms: number;
  selfMs: number;
}

const BETWEEN_TASKS = new Set(['(idle)', '(program)']);

/** Every busy stretch of `overMs` or more, in order. */
export function busyStretches(p: CpuProfile, overMs: number): Stretch[] {
  const nameOf = new Map(p.nodes.map((n) => [n.id, n.callFrame.functionName]));
  const out: Stretch[] = [];
  let at = p.startTime;
  let open: { from: number; self: Map<number, number> } | null = null;
  const close = (end: number): void => {
    if (open === null) return;
    const ms = (end - open.from) / 1000;
    if (ms >= overMs) out.push({ fromMs: (open.from - p.startTime) / 1000, ms, self: open.self });
    open = null;
  };
  for (let i = 0; i < p.samples.length; i++) {
    at += p.timeDeltas[i] ?? 0;
    const id = p.samples[i];
    if (BETWEEN_TASKS.has(nameOf.get(id) ?? '')) {
      close(at);
      continue;
    }
    if (open === null) open = { from: at, self: new Map() };
    // This sample stands until the next one; the last, until the profile ends.
    const until = i + 1 < p.samples.length ? at + (p.timeDeltas[i + 1] ?? 0) : p.endTime;
    open.self.set(id, (open.self.get(id) ?? 0) + (until - at) / 1000);
  }
  close(p.endTime);
  return out;
}

/** The stretch's call tree, parents before children and the heaviest child first, without the lines under `minMs`. */
export function callTree(p: CpuProfile, s: Stretch, minMs: number, maxDepth = 14): TreeLine[] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const total = new Map<number, number>();
  const sum = (id: number): number => {
    let ms = s.self.get(id) ?? 0;
    for (const c of byId.get(id)?.children ?? []) ms += sum(c);
    total.set(id, ms);
    return ms;
  };
  const children = new Set(p.nodes.flatMap((n) => n.children ?? []));
  const roots = p.nodes.filter((n) => !children.has(n.id)).map((n) => n.id);
  for (const r of roots) sum(r);
  const out: TreeLine[] = [];
  const walk = (id: number, depth: number): void => {
    const n = byId.get(id);
    const ms = total.get(id) ?? 0;
    if (n === undefined || ms < minMs || depth > maxDepth) return;
    const f = n.callFrame;
    // The profile's own root is not a function: its children start the tree.
    const shown = f.functionName !== '(root)';
    if (shown)
      out.push({
        depth,
        name: f.functionName || '(anonymous)',
        where: f.url === '' ? '' : `${path.basename(f.url.split('?')[0])}:${f.lineNumber + 1}`,
        ms,
        selfMs: s.self.get(id) ?? 0,
      });
    const kids = [...(n.children ?? [])].sort((a, b) => (total.get(b) ?? 0) - (total.get(a) ?? 0));
    for (const c of kids) walk(c, shown ? depth + 1 : depth);
  };
  for (const r of roots) walk(r, 0);
  return out;
}

/** The files the stretch's own time was spent in, heaviest first. */
export function byFile(p: CpuProfile, s: Stretch): [file: string, ms: number][] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const out = new Map<string, number>();
  for (const [id, ms] of s.self) {
    const f = byId.get(id)?.callFrame;
    const file = f === undefined ? '?' : f.url === '' ? f.functionName || '(native)' : path.basename(f.url.split('?')[0]);
    out.set(file, (out.get(file) ?? 0) + ms);
  }
  return [...out].sort((a, b) => b[1] - a[1]);
}

/** Whether `fn` was on a stack anywhere in the stretch. */
export function stretchHas(p: CpuProfile, s: Stretch, fn: string): boolean {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  for (const id of s.self.keys())
    for (let at: number | undefined = id; at !== undefined; at = parent.get(at))
      if (byId.get(at)?.callFrame.functionName === fn) return true;
  return false;
}

function main(): void {
  const file = process.argv[2];
  const arg = (k: string, d: string): string => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
  if (file === undefined || file.startsWith('--')) throw new Error('usage: frame-gap-cpu.ts <file.cpuprofile> [--over=30] [--has=fn]');
  const p = JSON.parse(fs.readFileSync(file, 'utf8')) as CpuProfile;
  const has = arg('has', '');
  const all = busyStretches(p, Number(arg('over', '30')));
  const kept = has === '' ? all : all.filter((s) => stretchHas(p, s, has));
  console.log(
    `${path.basename(file)}: ${p.samples.length} samples over ${((p.endTime - p.startTime) / 1e6).toFixed(1)} s, ${all.length} busy stretch(es) of ${arg('over', '30')} ms or more${has === '' ? '' : `, ${kept.length} with ${has}`}`
  );
  for (const s of kept) {
    console.log(`\n== ${s.ms.toFixed(1)} ms busy from ${s.fromMs.toFixed(0)} ms`);
    for (const l of callTree(p, s, Number(arg('min', '1')), Number(arg('depth', '14'))))
      console.log(`${l.ms.toFixed(1).padStart(7)} ${l.selfMs.toFixed(1).padStart(6)}  ${'  '.repeat(l.depth)}${l.name}  ${l.where}`);
    console.log('   own time by file:');
    for (const [f, ms] of byFile(p, s).slice(0, Number(arg('top', '12')))) console.log(`${ms.toFixed(1).padStart(7)}  ${f}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
