/**
 * GH-2141: the frame-clock advance. Run the very statements a capture injects against a fake `window.__lions`, so what is asserted
 * is what the page does: the sim reaches the ABSOLUTE target tick, the frame clock runs alongside it (a frame of the sim time that
 * went by), and the last ten ticks render one at a time so the final flashes are as old as the shipped loop makes them.
 */
import { describe, expect, it } from 'vitest';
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
  tick: number;
}

/** A `window.__lions` that counts: `step(n)` advances n ticks and renders ONE frame at `lastFrameMs` (16), as `main.ts` does. */
function run(statements: string, startTick: number): Log {
  const log: Log = { steps: [], frames: [], tick: startTick };
  const lions = {
    sim: {
      get tickCount() {
        return log.tick;
      },
    },
    step(n: number) {
      log.steps.push(n);
      log.tick += n;
      log.frames.push(16);
      return log.tick;
    },
    renderer: {
      frame(_a: number, ms: number) {
        log.frames.push(ms);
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

  it('combat injects the frame-clock advance; a scenario that does not opt in keeps its exact step line', () => {
    expect(captureScript(COMBAT_SCENARIO)).toContain(frameClockAdvanceStatements(600));
    for (const sc of SCENARIOS.filter((s) => s.frameClock !== true && s.targetTick !== undefined)) {
      const script = captureScript(sc);
      expect(script, sc.id).toContain(`const _cur = window.__lions.sim.tickCount; const tick = window.__lions.step(Math.max(0, ${sc.targetTick} - _cur));`);
      expect(script, sc.id).not.toContain('renderer.frame(1, 250)');
    }
  });

  it('refuses frameClock without a targetTick', () => {
    expect(() => captureScript({ ...COMBAT_SCENARIO, targetTick: undefined })).toThrow(/frameClock without a targetTick/);
  });
});
