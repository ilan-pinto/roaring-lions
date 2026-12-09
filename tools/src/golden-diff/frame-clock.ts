/**
 * GH-2141: advancing a capture on the FRAME clock as well as the sim clock. One helper, shared by the gate's `captureScript`
 * and the hero sheet, so the rule is written once.
 *
 * THE DEFECT. `window.__lions.step(n)` runs n sim ticks and then renders ONE frame (`renderer.frame(1, lastFrameMs)`). Every
 * presentation clock that runs on the FRAME clock therefore sees a single small step however many ticks went by:
 *   - the flash lights (`flash-light.ts`) spawn from the events of all n ticks in one frame, none has aged, and a full pool of
 *     eight admits no later flash: the photograph shows the FIRST eight flashes of the whole fight at full strength, six white
 *     discs bigger than a tank, identical at ticks 300, 420 and 600 (measured on the hero sheet, GH-2057);
 *   - a building's collapse shroud (`COLLAPSE_SHROUD_DURATION_MS`, 2400) and its wreck swap hold (420 ms) have not run, so a
 *     collapsed house is still the standing house with debris frozen in the air, whatever the tick;
 *   - smoke, dust and the flipbook billows are the same.
 * The shipped loop renders a frame every tick, so none of that is how the game looks. A capture that steps through combat
 * or a collapse and takes its picture straight after `step(n)` photographs the artifact.
 *
 * THE FIX, here and not per call site: advance in chunks, with the frame clock run alongside the sim clock. Five ticks (250 ms
 * of sim time) then a frame of 250 ms; and the LAST ten ticks one by one, a frame of 50 ms each, so the flashes of the final
 * half second are the ones in the picture and they are as old as they would be in play. Nothing about the sim changes: the same
 * ticks run in the same order, and a scenario that does not opt in keeps its exact `step(n)` line.
 *
 * Not deterministic to the pixel on its own: `step()` ends with a frame at `lastFrameMs`, a time latched from the real loop that
 * differs process to process. That is the same reason a gated scenario avoids live effects (see `AFTERMATH_SCENARIO`), and it is
 * why only report-only captures opt in. `frameClockAdvanceStatements` is honest about it in the one place a reader looks.
 */

/** Sim ticks per chunk before the last stretch, and the frame-clock step run after each: 5 ticks = 250 ms of sim time. */
export const FRAME_CLOCK_CHUNK_TICKS = 5;
export const FRAME_CLOCK_CHUNK_MS = 250;
/** The last stretch is one tick at a time, so the final flashes are as old as the shipped loop would have made them. */
export const FRAME_CLOCK_TAIL_TICKS = 10;
export const FRAME_CLOCK_TAIL_MS = 50;

/**
 * Page statements (a block, no trailing `;` needed) that run the sim to the ABSOLUTE tick `targetTick` with the frame clock
 * running beside it. Same absolute-tick discipline as the gate's own `step(Math.max(0, target - tickCount))`: a page already
 * at or past the target runs nothing.
 */
export function frameClockAdvanceStatements(targetTick: number): string {
  const c = FRAME_CLOCK_CHUNK_TICKS;
  const t = FRAME_CLOCK_TAIL_TICKS;
  // A step that does not move the tick (a stalled or paused sim) would spin a `while` forever inside `page.evaluate`, which has no
  // timeout of its own: each loop reads the tick before and after its step and throws on no progress, naming where it stopped.
  const stall = `if (L.sim.tickCount <= b) throw new Error('frame-clock: the sim did not advance past tick ' + b + ' (target ' + T + ')');`;
  return (
    `{ const L = window.__lions; const T = ${targetTick}; ` +
    `while (L.sim.tickCount < T - ${t}) { const b = L.sim.tickCount; L.step(Math.min(${c}, T - ${t} - b)); ${stall} L.renderer.frame(1, ${FRAME_CLOCK_CHUNK_MS}); } ` +
    `while (L.sim.tickCount < T) { const b = L.sim.tickCount; L.step(1); ${stall} L.renderer.frame(1, ${FRAME_CLOCK_TAIL_MS}); } }`
  );
}

/**
 * Page statements that run `frames` frames of `ms` each with NO tick, for what has to finish on the frame clock after a one-off
 * sim event (a demolition's collapse shroud and wreck swap). 100 x 50 ms is 5 s, past the shroud (2.4 s) and the swap hold.
 */
export function frameClockSettleStatements(frames: number, ms: number): string {
  return `for (let k = 0; k < ${frames}; k++) window.__lions.renderer.frame(1, ${ms});`;
}
