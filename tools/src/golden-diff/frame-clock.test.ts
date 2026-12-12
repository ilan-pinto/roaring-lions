/**
 * GH-2141: the frame-clock advance. Run the very statements a capture injects against a fake `window.__lions`, so what is asserted
 * is what the page does: the sim reaches the ABSOLUTE target tick, the frame clock runs alongside it (a frame of the sim time that
 * went by), and the last ten ticks render one at a time so the final flashes are as old as the shipped loop makes them.
 */
import { describe, expect, it } from 'vitest';
import { isGated, specFor } from './baseline';
import { COMBAT_SCENARIO, SCENARIOS, captureScript } from './capture-protocol';
import {
  FRAME_CLOCK_CHUNK_MS,
  FRAME_CLOCK_CHUNK_TICKS,
  FRAME_CLOCK_TAIL_MS,
  FRAME_CLOCK_TAIL_TICKS,
  frameClockAdvanceStatements,
  frameClockSettleStatements,
} from './frame-clock';

interface Log {
  steps: number[];
  frames: number[];
  /** Every call in order: `step:n` then, as `step` itself renders, its own frame is NOT listed; explicit frames are `frame:ms`. */
  order: string[];
  tick: number;
}

/** A `window.__lions` that counts: `step(n)` advances n ticks and renders ONE frame at `lastFrameMs` (16), as `main.ts` does. */
function run(statements: string, startTick: number, advance = true): Log {
  const log: Log = { steps: [], frames: [], order: [], tick: startTick };
  const lions = {
    sim: {
      get tickCount() {
        return log.tick;
      },
    },
    step(n: number) {
      log.steps.push(n);
      log.order.push(`step:${n}`);
      if (advance) log.tick += n;
      log.frames.push(16);
      return log.tick;
    },
    renderer: {
      frame(_a: number, ms: number) {
        log.frames.push(ms);
        log.order.push(`frame:${ms}`);
      },
    },
  };
  new Function('window', statements)({ __lions: lions });
  return log;
}

describe('frameClockAdvanceStatements (GH-2141)', () => {
  it('reaches the absolute target tick from any start, and runs nothing from a page already there', () => {
    expect(run(frameClockAdvanceStatements(600), 20).tick).toBe(600);
    expect(run(frameClockAdvanceStatements(600), 597).tick).toBe(600);
    const there = run(frameClockAdvanceStatements(600), 600);
    expect(there.steps).toEqual([]);
    expect(there.frames).toEqual([]);
  });

  it('runs the frame clock beside the sim clock: the explicit frames add up to the sim time that went by', () => {
    const log = run(frameClockAdvanceStatements(600), 20);
    // 580 ticks = 29,000 ms of sim time at 50 ms a tick. The explicit frames (those that are not step's own 16 ms) carry it.
    const explicit = log.frames.filter((ms) => ms !== 16).reduce((a, b) => a + b, 0);
    expect(explicit).toBe(580 * 50);
  });

  it('renders the last ten ticks one at a time, 50 ms each, and never steps a chunk past the tail', () => {
    const log = run(frameClockAdvanceStatements(600), 20);
    expect(log.steps.slice(-FRAME_CLOCK_TAIL_TICKS)).toEqual(Array(FRAME_CLOCK_TAIL_TICKS).fill(1));
    expect(Math.max(...log.steps.slice(0, -FRAME_CLOCK_TAIL_TICKS))).toBe(FRAME_CLOCK_CHUNK_TICKS);
    expect(FRAME_CLOCK_CHUNK_MS).toBe(FRAME_CLOCK_CHUNK_TICKS * 50);
    expect(FRAME_CLOCK_TAIL_MS).toBe(50);
  });

  it('each step is followed by its frame, never the other way: chunks run step 5 then frame 250, the tail step 1 then frame 50', () => {
    const log = run(frameClockAdvanceStatements(600), 20);
    const chunks = (600 - FRAME_CLOCK_TAIL_TICKS - 20) / FRAME_CLOCK_CHUNK_TICKS;
    const expected: string[] = [];
    for (let i = 0; i < chunks; i++) expected.push(`step:${FRAME_CLOCK_CHUNK_TICKS}`, `frame:${FRAME_CLOCK_CHUNK_MS}`);
    for (let i = 0; i < FRAME_CLOCK_TAIL_TICKS; i++) expected.push('step:1', `frame:${FRAME_CLOCK_TAIL_MS}`);
    expect(log.order).toEqual(expected);
  });

  it('a sim that does not advance throws with the tick it stalled at, in the chunk loop and in the tail loop, and never spins', () => {
    expect(() => run(frameClockAdvanceStatements(600), 20, false)).toThrow(/did not advance past tick 20 \(target 600\)/);
    expect(() => run(frameClockAdvanceStatements(600), 595, false)).toThrow(/did not advance past tick 595 \(target 600\)/);
  });

  it('settle frames are n frames of ms and no tick', () => {
    const log = run(frameClockSettleStatements(100, 50), 140);
    expect(log.tick).toBe(140);
    expect(log.frames).toEqual(Array(100).fill(50));
  });
});

describe('the gate scenarios (GH-2141)', () => {
  it('a scenario that fights advances on the frame clock: every scenario with an attackMove order opts in', () => {
    for (const sc of SCENARIOS) {
      const fights = (sc.orders?.commands ?? []).some((c) => c.includes("kind: 'attackMove'") || c.includes('kind: "attackMove"'));
      if (fights) expect(sc.frameClock, `${sc.id} orders an attack-move and steps through the fight`).toBe(true);
    }
    expect(COMBAT_SCENARIO.frameClock).toBe(true);
  });

  it('every scenario that opts into the frame clock is report-only: a gated scenario with an attack-move is not silently moved onto it', () => {
    const optedIn = SCENARIOS.filter((s) => s.frameClock === true);
    expect(optedIn.map((s) => s.id)).toContain('combat');
    for (const sc of optedIn) expect(isGated(specFor(sc.id)), `${sc.id} sets frameClock but is gated`).toBe(false);
  });

  it('combat injects the frame-clock advance; a scenario that does not opt in keeps its exact step line', () => {
    expect(captureScript(COMBAT_SCENARIO)).toContain(frameClockAdvanceStatements(600));
    for (const sc of SCENARIOS.filter((s) => s.frameClock !== true && s.targetTick !== undefined)) {
      const script = captureScript(sc);
      expect(script, sc.id).toContain(`const _cur = window.__lions.sim.tickCount; const tick = window.__lions.step(Math.max(0, ${sc.targetTick} - _cur));`);
      expect(script, sc.id).not.toContain('renderer.frame(1, 250)');
    }
  });

  it('the WebGPU arm keeps the plain step line (run 48114205224: ~125 frames at seconds each, three failed settles, a job timeout); legacy and webgl2 advance on the frame clock', () => {
    const advance = frameClockAdvanceStatements(600);
    const plain = 'const _cur = window.__lions.sim.tickCount; const tick = window.__lions.step(Math.max(0, 600 - _cur));';
    expect(captureScript(COMBAT_SCENARIO, 'webgpu')).not.toContain('renderer.frame(1, 250)');
    expect(captureScript(COMBAT_SCENARIO, 'webgpu')).toContain(plain);
    for (const arm of ['legacy', 'webgl2'] as const) {
      expect(captureScript(COMBAT_SCENARIO, arm), arm).toContain(advance);
      expect(captureScript(COMBAT_SCENARIO, arm), arm).not.toContain(plain);
    }
  });

  it('refuses frameClock without a targetTick', () => {
    expect(() => captureScript({ ...COMBAT_SCENARIO, targetTick: undefined })).toThrow(/frameClock without a targetTick/);
  });
});
