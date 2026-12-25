import { describe, expect, it } from 'vitest';
import {
  gapsOf,
  marksOf,
  measuresOf,
  namesOf,
  samplesIn,
  slicesOf,
  threadsIn,
  timeZero,
  type TraceEvent,
} from './frame-gap-read';

/** A made-up trace, microseconds. Frames of 4 ms at 0, 16.7, 33.4 and then at 91.4 ms: one gap of 58 ms. In the gap the
 *  main thread runs a 30 ms task that holds a 20 ms function and, inside it, a 5 ms minor GC; the GPU main thread runs 12 ms. */
const PAGE = 7;
const GPU = 9;
const ms = (n: number): number => Math.round(n * 1000);
const frame = (i: number, at: number): TraceEvent[] => [
  { pid: PAGE, tid: 1, ts: ms(at), ph: 'b', cat: 'blink.user_timing', name: 'gap:frame', id: `0x${i}` },
  { pid: PAGE, tid: 1, ts: ms(at + 4), ph: 'e', cat: 'blink.user_timing', name: 'gap:frame', id: `0x${i}` },
];
const TRACE: TraceEvent[] = [
  { pid: PAGE, tid: 0, ts: 0, ph: 'M', name: 'process_name', args: { name: 'Renderer' } },
  { pid: PAGE, tid: 1, ts: 0, ph: 'M', name: 'thread_name', args: { name: 'CrRendererMain' } },
  { pid: GPU, tid: 0, ts: 0, ph: 'M', name: 'process_name', args: { name: 'GPU Process' } },
  { pid: GPU, tid: 2, ts: 0, ph: 'M', name: 'thread_name', args: { name: 'CrGpuMain' } },
  ...frame(0, 0),
  ...frame(1, 16.7),
  { pid: PAGE, tid: 1, ts: ms(20), ph: 'R', cat: 'blink.user_timing', name: 'gap:pointerdown' },
  ...frame(2, 33.4),
  // A slice the trace ended inside, on another thread: it has no end and must not take the page's.
  { pid: GPU, tid: 2, ts: ms(30), ph: 'B', cat: 'gpu', name: 'NeverEnds' },
  { pid: PAGE, tid: 1, ts: ms(40), ph: 'X', dur: ms(30), cat: 'toplevel', name: 'RunTask' },
  {
    pid: PAGE,
    tid: 1,
    ts: ms(45),
    ph: 'B',
    cat: 'devtools.timeline',
    name: 'FunctionCall',
    args: { data: { functionName: 'warm', url: 'http://localhost:5196/src/three/a.ts' } },
  },
  { pid: PAGE, tid: 1, ts: ms(50), ph: 'X', dur: ms(5), cat: 'v8', name: 'MinorGC' },
  { pid: PAGE, tid: 1, ts: ms(65), ph: 'E', cat: 'devtools.timeline', name: 'FunctionCall' },
  { pid: GPU, tid: 2, ts: ms(60), ph: 'X', dur: ms(12), cat: 'gpu', name: 'TexImage2D' },
  { pid: GPU, tid: 2, ts: ms(80), ph: 'X', dur: ms(0.4), cat: 'gpu', name: 'Flush' },
  ...frame(3, 91.4),
  {
    pid: PAGE,
    tid: 1,
    ts: ms(1),
    ph: 'P',
    cat: 'disabled-by-default-v8.cpu_profiler',
    name: 'Profile',
    id: '0x1',
    args: { data: { startTime: ms(40) } },
  },
  {
    pid: PAGE,
    tid: 1,
    ts: ms(70),
    ph: 'P',
    cat: 'disabled-by-default-v8.cpu_profiler',
    name: 'ProfileChunk',
    id: '0x1',
    args: {
      data: {
        cpuProfile: {
          nodes: [
            { id: 1, callFrame: { functionName: '(root)' } },
            { id: 2, parent: 1, callFrame: { functionName: 'warm', url: 'http://localhost:5196/src/three/a.ts', lineNumber: 9 } },
            {
              id: 3,
              parent: 2,
              callFrame: { functionName: 'decode', url: 'http://localhost:5196/src/three/b.ts', lineNumber: 4 },
            },
            { id: 4, parent: 1, callFrame: { functionName: '(idle)' } },
          ],
          samples: [2, 3, 3, 4, 4],
          // Samples land at 45, 55, 65, 75 and 95 ms: the last is past the gap, the fourth is idle inside it.
        },
        timeDeltas: [ms(5), ms(10), ms(10), ms(10), ms(20)],
      },
    },
  },
];

describe('GH-3181: reading a frame-gap trace', () => {
  const frames = measuresOf(TRACE, 'gap:frame');
  const gaps = gapsOf(frames, 30);
  const slices = slicesOf(TRACE);

  it('finds the frames and the one long gap, and splits it at the end of frame()', () => {
    expect(frames.map((f) => f.start)).toEqual([0, 16700, 33400, 91400]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].index).toBe(2);
    expect(gaps[0].ms).toBeCloseTo(58, 5);
    expect(gaps[0].outsideMs).toBeCloseTo(54, 5);
    expect(marksOf(TRACE, 'gap:pointerdown')).toEqual([20000]);
    // A gap that ended before the mark is left out when asked.
    expect(gapsOf(frames, 10, 20000).map((g) => g.index)).toEqual([1, 2]);
    expect(gapsOf(frames, 10, 40000).map((g) => g.index)).toEqual([2]);
  });

  it('says what each thread did in the gap: busy time, nesting, and the slice notes', () => {
    const threads = threadsIn(slices, namesOf(TRACE), gaps[0].from, gaps[0].to, 1.5);
    const main = threads.find((t) => t.label === 'Renderer / CrRendererMain');
    const gpu = threads.find((t) => t.label === 'GPU Process / CrGpuMain');
    // The 30 ms task, counted once though three slices nest (a frame is a measure, not a slice).
    expect(main?.busyMs).toBeCloseTo(30, 5);
    expect(main?.rows.map((r) => [r.depth, r.name, Math.round(r.ms)])).toEqual([
      [0, 'RunTask', 30],
      [1, 'FunctionCall', 20],
      [2, 'MinorGC', 5],
    ]);
    expect(main?.rows[1].note).toBe('url=/src/three/a.ts functionName=warm');
    expect(gpu?.busyMs).toBeCloseTo(12.4, 5);
    // The 0.4 ms flush is under the floor: counted as busy, not listed.
    expect(gpu?.rows.map((r) => r.name)).toEqual(['TexImage2D']);
  });

  it('clips a slice that starts before the gap or ends after it', () => {
    const t = threadsIn(slices, namesOf(TRACE), 50000, 62000, 1.5).find((x) => x.label === 'Renderer / CrRendererMain');
    expect(t?.busyMs).toBeCloseTo(12, 5);
    expect(t?.rows.map((r) => Math.round(r.ms))).toEqual([12, 12, 5]);
  });

  it('adds up the sampled JS inside the gap by function, self and total, and leaves idle out of the sum', () => {
    const s = samplesIn(TRACE, PAGE, gaps[0].from, gaps[0].to);
    expect(s.sampledMs).toBeCloseTo(25, 5);
    const row = (name: string) => s.rows.find((r) => r.key.startsWith(name));
    expect(row('warm')).toMatchObject({ selfMs: 5, totalMs: 25 });
    expect(row('decode')).toMatchObject({ selfMs: 20, totalMs: 20, key: 'decode  three/b.ts:5' });
    // Idle inside the gap is listed, and is not JS: the 25 ms above does not hold its 10.
    expect(row('(idle)')).toMatchObject({ selfMs: 10 });
    expect(samplesIn(TRACE, GPU, gaps[0].from, gaps[0].to).sampledMs).toBe(0);
  });

  it('times a reading from the last press, and from the first frame when nothing was pressed', () => {
    expect(timeZero([], 1234)).toBe(1234);
    expect(timeZero([5000], 1234)).toBe(5000);
    // A page with a press on open ground before the order: the order is time 0.
    expect(timeZero([5000, 8700], 1234)).toBe(8700);
  });
});
