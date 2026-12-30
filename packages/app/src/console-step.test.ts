import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { consoleStep, type ConsoleStepDeps } from './console-step';

/** A fake app: a tick counter, a record of every paint, and a wall-clock frame length the live loop would have measured. */
function fakeApp(lastFrameMs = 23.4): { deps: ConsoleStepDeps; frames: [number, number][]; calls: string[]; ticks: () => number } {
  let tick = 0;
  const frames: [number, number][] = [];
  const calls: string[] = [];
  const deps: ConsoleStepDeps = {
    stepFrames: (n) => {
      calls.push(`stepFrames(${n})`);
      tick += n;
      return n;
    },
    frame: (alpha, dtMs) => {
      calls.push('frame');
      frames.push([alpha, dtMs]);
    },
    lastFrameMs: () => lastFrameMs,
    tickCount: () => tick,
  };
  return { deps, frames, calls, ticks: () => tick };
}

describe('consoleStep', () => {
  it('step(n) with no option is unchanged: ticks n, then paints once at alpha 1 with the last frame length', () => {
    const app = fakeApp(23.4);
    expect(consoleStep(app.deps).step(5)).toBe(5);
    expect(app.calls).toEqual(['stepFrames(5)', 'frame']);
    expect(app.frames).toEqual([[1, 23.4]]);
  });

  it('step(n, { paint: true }) is the same as step(n)', () => {
    const app = fakeApp(16);
    consoleStep(app.deps).step(2, { paint: true });
    expect(app.frames).toEqual([[1, 16]]);
  });

  it('step(n, { paint: false }) ticks n times and draws nothing', () => {
    const app = fakeApp();
    expect(consoleStep(app.deps).step(3, { paint: false })).toBe(3);
    expect(app.ticks()).toBe(3);
    expect(app.frames).toEqual([]);
    expect(app.calls).toEqual(['stepFrames(3)']);
  });

  it('paint(alpha, dtMs) hands its alpha and frame time to the renderer unchanged, and ticks nothing', () => {
    const app = fakeApp(99);
    const c = consoleStep(app.deps);
    c.step(1, { paint: false });
    for (const a of [1 / 3, 2 / 3, 1]) c.paint(a, 1000 / 60);
    expect(app.ticks()).toBe(1);
    expect(app.frames).toEqual([
      [1 / 3, 1000 / 60],
      [2 / 3, 1000 / 60],
      [1, 1000 / 60],
    ]);
  });

  it('paint never reads lastFrameMs: twelve paints at 50/3 ms present exactly four ticks however long the live loop\'s last frame took', () => {
    const app = fakeApp(41.7);
    const c = consoleStep(app.deps);
    let presented = 0;
    for (let t = 0; t < 4; t++) {
      c.step(1, { paint: false });
      for (const a of [1 / 3, 2 / 3, 1]) c.paint(a, 50 / 3);
    }
    for (const [, dt] of app.frames) presented += dt;
    expect(app.frames).toHaveLength(12);
    expect(presented).toBeCloseTo(4 * 50, 9);
  });

  it('paint refuses an alpha outside [0, 1] and a negative or non-finite frame time, and draws nothing', () => {
    const app = fakeApp();
    const c = consoleStep(app.deps);
    for (const [a, dt] of [
      [-0.01, 16],
      [1.01, 16],
      [Number.NaN, 16],
      [0.5, -1],
      [0.5, Number.POSITIVE_INFINITY],
      [0.5, Number.NaN],
    ] as const) {
      expect(() => c.paint(a, dt)).toThrow(RangeError);
    }
    expect(app.frames).toEqual([]);
    expect(() => c.paint(0, 0)).not.toThrow();
    expect(() => c.paint(1, 0)).not.toThrow();
  });
});

/**
 * The wiring in `main.ts`, which no browser-free test can call: the console object must hand `renderer.frame` the caller's
 * alpha and frame time untouched, expose both calls in the single-player arm only, and route both through this module. A
 * source pin, as the other `*-wiring.test.ts` files are. That each entry calls `endIntro()` FIRST is pinned by
 * `ui/mission-intro.test.ts`, which reads the same arm.
 */
describe('main.ts wires consoleStep', () => {
  const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');
  const build = main.slice(main.indexOf('const consoleSteps = consoleStep({'), main.indexOf('});', main.indexOf('const consoleSteps = consoleStep({')) + 3);
  // The single-player arm of the console object: `step` and `paint` live here, and a room takes the other arm (`net()`).
  const armAt = main.indexOf('...(netSeat === null\n        ? {\n            step: (n: number, opts?: StepOptions) => {');
  const arm = main.slice(armAt, main.indexOf('\n          }\n        :', armAt));

  it('builds the console steps once, over the renderer and the app tick body', () => {
    expect(build.length).toBeGreaterThan(40);
    expect(build).toContain('frame: (alpha, dtMs) => renderer.frame(alpha, dtMs)');
    expect(build).toContain('lastFrameMs: () => lastFrameMs');
    expect(build).toContain('stepFrames,');
    expect(build).toContain('tickCount: () => sim.tickCount');
  });

  it('exposes step and paint in the single-player arm only, both through consoleSteps', () => {
    expect(armAt).toBeGreaterThan(0);
    // The end marker was found: otherwise the slice runs to the file's end and the checks below could match outside the arm.
    expect(arm.length).toBeLessThan(1500);
    expect(arm).toContain('return consoleSteps.step(n, opts);');
    expect(arm).toContain('paint: (alpha: number, dtMs: number) => {');
    expect(arm).toContain('return consoleSteps.paint(alpha, dtMs);');
  });
});
