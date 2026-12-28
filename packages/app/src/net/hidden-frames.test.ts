// GH-2958: the hidden-tab driver runs the room's frames from their arrival while the tab is hidden, and only then.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HiddenFrames } from './hidden-frames';

describe('HiddenFrames (GH-2958)', () => {
  it('runs a batch at each arrival while wanted, and none while not', () => {
    let hidden = false;
    let runs = 0;
    const h = new HiddenFrames(() => hidden, () => { runs++; });
    h.onFrame();
    expect(runs).toBe(0);   // visible: the frame loop runs it
    hidden = true;
    h.onFrame();
    h.onFrame();
    expect(runs).toBe(2);
    hidden = false;
    h.onFrame();
    expect(runs).toBe(2);
  });

  it('is never re-entered: an arrival during a batch (a synchronous transport) starts no second batch', () => {
    let runs = 0;
    const h: HiddenFrames = new HiddenFrames(() => true, () => { runs++; h.onFrame(); });
    h.onFrame();
    expect(runs).toBe(1);
    h.onFrame();
    expect(runs).toBe(2);   // the guard is released after the batch, even past a throw below
  });

  it('a batch that throws releases the guard, and the error reaches the caller', () => {
    let runs = 0;
    const h = new HiddenFrames(() => true, () => { runs++; if (runs === 1) throw new Error('boom'); });
    expect(() => h.onFrame()).toThrow('boom');
    h.onFrame();
    expect(runs).toBe(2);
  });

  it('runs nothing once disposed', () => {
    let runs = 0;
    const h = new HiddenFrames(() => true, () => { runs++; });
    h.dispose();
    h.onFrame();
    expect(runs).toBe(0);
  });
});

describe('main.ts wires the hidden-tab driver (GH-2958)', () => {
  // A source pin: the battlefield cannot boot under vitest, and the browser proof is the long run on real engines.
  const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  const wiring = main.slice(main.indexOf('const hiddenFrames = new HiddenFrames('), main.indexOf('onDispose(() => hiddenFrames.dispose());') + 60);
  const loop = main.slice(main.indexOf('const loop = (): void => {'), main.indexOf('rafId = requestAnimationFrame(loop);\n  // GH-2958'));

  it('runs only while the tab is hidden and the match on this screen is not over, and runs the batch quiet', () => {
    expect(wiring).toContain("() => document.visibilityState === 'hidden' && netEnd === null,");
    // GH-3313: the same quiet batch, through the mission's error stop.
    expect(wiring).toContain('() => missionError.run(() => runRoomFrames(performance.now(), true)),');
    expect(wiring).toContain('room.setHooks({ onFrame: () => hiddenFrames.onFrame() });');
  });

  it('only a seat in a live room: never a spectator or a replay, which ack nothing', () => {
    const gate = main.slice(main.indexOf('// GH-2958: a hidden tab gets no animation frames'), main.indexOf('const hiddenFrames = new HiddenFrames('));
    expect(gate).toContain('if (room !== null && netSeat !== null && !spectating && replay === undefined) {');
  });

  it('the frame loop runs the same batch, not quiet', () => {
    expect(loop).toContain('runRoomFrames(now, false);');
    const batch = main.slice(main.indexOf('const runRoomFrames = (now: number, hidden: boolean): void => {'), main.indexOf('const loop = (): void => {'));
    expect(batch).toContain('stepFrames(cap === undefined ? room1 : Math.max(0, Math.min(room1, cap - sim.tickCount)), hidden);');
  });
});
