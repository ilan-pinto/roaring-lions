// GH-2292: the replay's achieved-speed meter, the one copy both replay screens call. The clock is injected; every oracle
// below is a literal worked by hand (ticks over wall ms, x 1000 / 20), never a figure recomputed from the module.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { createReplaySpeedMeter } from './replay-speed-meter';

function rig(startMs = 0): { clock: { ms: number }; meter: ReturnType<typeof createReplaySpeedMeter> } {
  const clock = { ms: startMs };
  return { clock, meter: createReplaySpeedMeter(() => clock.ms) };
}

describe('the replay speed meter', () => {
  it('reads nothing until a whole 1000 ms window has passed', () => {
    const { clock, meter } = rig(5000);
    meter.measure(0, 2, false); // opens the sample
    expect(meter.slowAt(2)).toBeNull();
    clock.ms = 5999; meter.measure(10, 2, false); // 999 ms: still inside the window
    expect(meter.slowAt(2)).toBeNull();
    clock.ms = 6000; meter.measure(20, 2, false); // 20 ticks in 1000 ms is 1x, asked 2x
    expect(meter.slowAt(2)).toBe(1);
  });

  it('reads slow under 90% of the speed asked, and not at or above it', () => {
    const { clock, meter } = rig();
    meter.measure(0, 2, false);
    clock.ms = 1000; meter.measure(35, 2, false); // 35 ticks a second is 1.75x: under 1.8
    expect(meter.slowAt(2)).toBe(1.8); // rounded to one decimal
    clock.ms = 2000; meter.measure(71, 2, false); // 36 ticks: 1.8x, exactly 90%, is not slow
    expect(meter.slowAt(2)).toBeNull();
    clock.ms = 3000; meter.measure(108, 2, false); // 37 ticks: 1.85x
    expect(meter.slowAt(2)).toBeNull();
    clock.ms = 4000; meter.measure(126, 2, false); // 18 ticks: 0.9x
    expect(meter.slowAt(2)).toBe(0.9);
  });

  it('measures over the wall time really elapsed, not over 1000 ms', () => {
    const { clock, meter } = rig();
    meter.measure(0, 4, false);
    clock.ms = 2500; meter.measure(100, 4, false); // 100 ticks in 2500 ms: 40 a second, 2x
    expect(meter.slowAt(4)).toBe(2);
  });

  it('compares with the speed asked when it is read', () => {
    const { clock, meter } = rig();
    meter.measure(0, 2, false);
    clock.ms = 1000; meter.measure(30, 2, false); // 1.5x
    expect(meter.slowAt(2)).toBe(1.5);
    expect(meter.slowAt(1)).toBeNull(); // asked 1x, 1.5x is fast enough
  });

  it('a change of the speed asked clears the reading and starts a new window', () => {
    const { clock, meter } = rig();
    meter.measure(0, 2, false);
    clock.ms = 1000; meter.measure(20, 2, false); // 1x at 2x: slow
    expect(meter.slowAt(2)).toBe(1);
    clock.ms = 1050; meter.measure(21, 4, false); // asked 4x now: reading cleared, sample restarts here
    expect(meter.slowAt(4)).toBeNull();
    clock.ms = 2000; meter.measure(60, 4, false); // only 950 ms since the restart
    expect(meter.slowAt(4)).toBeNull();
    clock.ms = 2050; meter.measure(81, 4, false); // 60 ticks in 1000 ms since tick 21: 3x
    expect(meter.slowAt(4)).toBe(3);
  });

  it('a pause clears the reading, and play starts a new window', () => {
    const { clock, meter } = rig();
    meter.measure(0, 2, false);
    clock.ms = 1000; meter.measure(20, 2, false);
    expect(meter.slowAt(2)).toBe(1);
    clock.ms = 1100; meter.measure(22, 2, true); // paused: a pause is not slowness
    expect(meter.slowAt(2)).toBeNull();
    clock.ms = 9000; meter.measure(22, 2, false); // resumed: opens a fresh sample, no reading across the pause
    expect(meter.slowAt(2)).toBeNull();
    clock.ms = 10000; meter.measure(62, 2, false); // 40 ticks in 1000 ms: 2x, not slow
    expect(meter.slowAt(2)).toBeNull();
  });

  it('the end clears the reading and keeps it cleared', () => {
    const { clock, meter } = rig();
    meter.measure(0, 1, false);
    clock.ms = 1000; meter.measure(5, 1, false); // 0.25x, shown rounded
    expect(meter.slowAt(1)).toBe(0.3);
    clock.ms = 1200; meter.measure(6, 1, true); // ended
    expect(meter.slowAt(1)).toBeNull();
    clock.ms = 5000; meter.measure(6, 1, true);
    expect(meter.slowAt(1)).toBeNull();
  });

  it('reads the clock once a call, stopped or not', () => {
    let reads = 0;
    const meter = createReplaySpeedMeter(() => { reads += 1; return 0; });
    meter.measure(0, 1, true);
    meter.measure(0, 1, false);
    meter.measure(0, 1, false);
    meter.slowAt(1);
    expect(reads).toBe(3);
  });
});

// The pin: both replay screens call the shared meter, and neither keeps its own copy. A source HEURISTIC (a renamed inline
// copy beside a real call would pass it), read by the
// TypeScript parser for the import and by the inline copy's own marks for the rest: the 1000 / 20 conversion, the 0.9
// factor and the `achieved` local that the old copies carried.
describe('both replay screens use the shared meter', () => {
  const CALLERS = ['replay-viewer.ts', 'arena-replay.ts'];
  for (const file of CALLERS) {
    it(`${file} imports and calls createReplaySpeedMeter, with no copy of its own`, () => {
      const text = readFileSync(join(__dirname, file), 'utf8');
      const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const imported = src.statements.some((s) =>
        ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === './replay-speed-meter'
        && s.importClause?.isTypeOnly !== true
        && s.importClause?.namedBindings !== undefined && ts.isNamedImports(s.importClause.namedBindings)
        && s.importClause.namedBindings.elements.some((e) => e.name.text === 'createReplaySpeedMeter' && !e.isTypeOnly));
      expect(imported).toBe(true);
      expect(text).toMatch(/createReplaySpeedMeter\(now\)/);
      expect(text).toMatch(/\.slowAt\(tr\.speed\)/);
      // The measure call and its `stopped` argument: a caller that drops `|| ended` would read 0x after the end (the review of
      // GH-2292), and nothing else in the screens' own specs sees it on the replay viewer.
      expect(text).toMatch(/meter\.measure\(tick, tr\.speed, tr\.paused \|\| ended\)/);
      expect(text).not.toMatch(/1000\s*\/\s*20/);
      expect(text).not.toMatch(/\*\s*0\.9\b/);
      expect(text).not.toMatch(/\bachieved\b/);
    });
  }
});
