/**
 * The replay's ACHIEVED-speed meter (GH-2292, part of GH-2062): the one copy shared by `replay-viewer.ts` and
 * `arena-replay.ts`, which each kept their own until now.
 *
 * The speed buttons name the speed ASKED for. A machine that cannot step the sim that fast is not hidden: once a
 * second of wall time the meter turns the ticks really run into a speed, in units of 20 ticks a second (the game's own
 * pace, 1x), and `slowAt` reads it back only when it is under 90% of the speed asked.
 *
 * - A pause or the end of the replay clears the sample and the reading: a stopped replay is not a slow one.
 * - A change of the speed asked starts a new sample and clears the reading, so no window straddles two speeds.
 * - `slowAt` compares against the speed asked WHEN IT IS READ, which the callers pass at paint time.
 *
 * Pure: no DOM, no `t()`, no timer. The clock is injected; `measure` reads it once a call, first, whatever follows.
 * The callers own the words (`replay.actual`, `arena.replay.actual`) and the element.
 */

/** The wall time one sample spans before it is turned into a reading. */
export const SPEED_WINDOW_MS = 1000;
/** Under this fraction of the speed asked, the replay reads as slow. */
export const SLOW_FRACTION = 0.9;
/** Ticks a second at 1x. */
const TICKS_PER_SECOND = 20;

export interface ReplaySpeedMeter {
  /**
   * One observation: the tick the replay has reached, the speed asked now, and whether the replay is stopped (paused
   * or ended). Reads the clock once, first.
   */
  measure(tick: number, asked: number, stopped: boolean): void;
  /**
   * The achieved speed, rounded to one decimal, when the last reading is under `SLOW_FRACTION` of `asked`; otherwise
   * `null` (no reading yet, or fast enough).
   */
  slowAt(asked: number): number | null;
}

export function createReplaySpeedMeter(now: () => number): ReplaySpeedMeter {
  let sample: { tick: number; ms: number; speed: number } | null = null;
  let achieved: number | null = null;
  return {
    measure(tick: number, asked: number, stopped: boolean): void {
      const at = now();
      if (stopped) { sample = null; achieved = null; return; }
      if (sample === null || sample.speed !== asked) { sample = { tick, ms: at, speed: asked }; achieved = null; return; }
      if (at - sample.ms < SPEED_WINDOW_MS) return;
      achieved = ((tick - sample.tick) / (at - sample.ms)) * 1000 / TICKS_PER_SECOND;
      sample = { tick, ms: at, speed: asked };
    },
    slowAt(asked: number): number | null {
      const slow = achieved !== null && achieved < asked * SLOW_FRACTION;
      return slow && achieved !== null ? Math.round(achieved * 10) / 10 : null;
    },
  };
}
