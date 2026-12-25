import { describe, expect, it } from 'vitest';
import { busyStretches, byFile, callTree, stretchHas, type CpuProfile } from './frame-gap-cpu';

/** root > idle, program, gc, loop > (frame > (rebuildTerrain, render), stepFrames). */
const NODES: CpuProfile['nodes'] = [
  { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2, 3, 4, 9] },
  { id: 2, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 } },
  { id: 3, callFrame: { functionName: '(program)', url: '', lineNumber: -1 } },
  { id: 4, callFrame: { functionName: 'loop', url: 'http://localhost:5196/src/main.ts?t=1', lineNumber: 99 }, children: [5, 8] },
  { id: 5, callFrame: { functionName: 'frame', url: 'http://localhost:5196/@fs/x/ThreeRenderer.ts', lineNumber: 5000 }, children: [6, 7] },
  { id: 6, callFrame: { functionName: 'rebuildTerrain', url: 'http://localhost:5196/@fs/x/ThreeRenderer.ts', lineNumber: 18000 } },
  { id: 7, callFrame: { functionName: 'render', url: 'http://localhost:5196/node_modules/three.js', lineNumber: 7 } },
  { id: 8, callFrame: { functionName: 'stepFrames', url: 'http://localhost:5196/src/main.ts?t=1', lineNumber: 40 } },
  { id: 9, callFrame: { functionName: '(garbage collector)', url: '', lineNumber: -1 } },
];
/**
 * Idle, then frame A (the loop itself, the terrain 8 samples, the collector 2, the draw 4, the sim 2), a gap between tasks, frame B
 * (the draw 3), idle. A sample every 250 microseconds, but for one: the collector's first sample came 1000 after the terrain's last.
 */
const SAMPLES = [2, 2, 2, 2, 4, 6, 6, 6, 6, 6, 6, 6, 6, 9, 9, 7, 7, 7, 7, 8, 8, 3, 7, 7, 7, 2, 2];
const DELTAS = SAMPLES.map((_, i) => (i === 13 ? 1000 : 250));
const P: CpuProfile = { nodes: NODES, startTime: 1_000_000, endTime: 1_000_000 + DELTAS.reduce((a, b) => a + b, 0) + 250, samples: SAMPLES, timeDeltas: DELTAS };

describe('GH-3181: a sampled page, read as busy stretches', () => {
  it('a stretch ends between two tasks, and not in the garbage collector', () => {
    const s = busyStretches(P, 0.5);
    expect(s.map((x) => [x.fromMs, x.ms])).toEqual([
      [1.25, 5],
      [6.5, 0.75],
    ]);
  });

  it('keeps only the stretches of the length asked for', () => {
    expect(busyStretches(P, 1).length).toBe(1);
    expect(busyStretches(P, 6)).toEqual([]);
  });

  it('a sample stands for the time until the next one', () => {
    const [a] = busyStretches(P, 1);
    // The terrain's last sample waited 1000 microseconds for the next: 7 x 0.25 + 1.
    expect(a.self.get(6)).toBeCloseTo(2.75, 6);
    expect(a.self.get(9)).toBeCloseTo(0.5, 6);
  });

  it('a function is charged its own time and everything it called, heaviest child first', () => {
    const [a] = busyStretches(P, 1);
    expect(callTree(P, a, 0.4).map((l) => [l.depth, l.name, l.where, +l.ms.toFixed(2), +l.selfMs.toFixed(2)])).toEqual([
      [0, 'loop', 'main.ts:100', 4.5, 0.25],
      [1, 'frame', 'ThreeRenderer.ts:5001', 3.75, 0],
      [2, 'rebuildTerrain', 'ThreeRenderer.ts:18001', 2.75, 2.75],
      [2, 'render', 'three.js:8', 1, 1],
      [1, 'stepFrames', 'main.ts:41', 0.5, 0.5],
      [0, '(garbage collector)', '', 0.5, 0.5],
    ]);
  });

  it('leaves out the lines under the floor, and those too deep', () => {
    const [a] = busyStretches(P, 1);
    expect(callTree(P, a, 0.9).map((l) => l.name)).toEqual(['loop', 'frame', 'rebuildTerrain', 'render']);
    expect(callTree(P, a, 0.4, 1).map((l) => l.name)).toEqual(['loop', 'frame', 'stepFrames', '(garbage collector)']);
  });

  it('adds the own time up by file', () => {
    const [a] = busyStretches(P, 1);
    expect(byFile(P, a).map(([f, ms]) => [f, +ms.toFixed(2)])).toEqual([
      ['ThreeRenderer.ts', 2.75],
      ['three.js', 1],
      ['main.ts', 0.75],
      ['(garbage collector)', 0.5],
    ]);
  });

  it('finds a function anywhere on a stack', () => {
    const [a, b] = busyStretches(P, 0.5);
    expect([stretchHas(P, a, 'rebuildTerrain'), stretchHas(P, b, 'rebuildTerrain')]).toEqual([true, false]);
    expect([stretchHas(P, a, 'loop'), stretchHas(P, b, 'loop')]).toEqual([true, true]);
    expect(stretchHas(P, a, 'nothing')).toBe(false);
  });
});
