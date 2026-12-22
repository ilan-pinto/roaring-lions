/**
 * The battlefield console's stepping half: `__lions.step(n)` and, for the trailer's frame-stepped capture
 * (GH-1419, the trailer design's section 3.3), `__lions.step(n, { paint: false })` and `__lions.paint(alpha, dtMs)`.
 *
 * Why the trailer needs more than `step(n)`: `step(n)` ticks n times and then paints ONE frame at alpha 1 with
 * `lastFrameMs`, the wall-clock length of the last frame the live loop drew. Every clock that `frame()` advances by `dtMs`
 * (the smoke clock, the animation mixers, particle ages) therefore moves by however long the machine happened to take, so
 * two runs of the same capture do not paint the same picture. A capture instead ticks without painting and then paints
 * the tick itself: `frame(1/3, 16.67)`, `frame(2/3, 16.67)`, `frame(1, 16.67)` is 60 fps of interpolated presentation
 * whose clocks advance by exactly 50 ms a tick, run after run.
 *
 * Presentation only. Neither call writes sim state (invariant 4): the no-paint step is the same tick loop `step(n)` runs,
 * and `paint` is `renderer.frame`, which reads sim state and writes none. Neither exists in a versus room, where `main.ts`
 * leaves both `step` and `paint` out because the room's clock is the only clock.
 *
 * What a caller must do, and what this does not cover:
 *  - Freeze the live loop first (`__lions.freezeLoop(true)`). Otherwise the rAF loop keeps ticking and painting with
 *    `lastFrameMs` between console calls, and nothing above holds.
 *  - `paint` draws the WebGL frame only. The DOM HUD and the minimap are updated by the loop, not by `renderer.frame`,
 *    exactly as with `step(n)`; a capture hides them anyway.
 *  - A hit-stop holds the frame (`alpha` at its last value, `dtMs` 0) for its duration. That is deterministic under fixed
 *    50/3 ms paints, so a capture contains the same held frames every run.
 *
 * Pure of the DOM and the renderer so the contract is tested without a browser (`console-step.test.ts`).
 */

/** `main.ts` calls `endIntro()` FIRST in both console entries, before either of these (H3: a tool never sees a half
 *  transition; `ui/mission-intro.test.ts` pins that order off main.ts's source), so the intro is not this module's. */
export interface ConsoleStepDeps {
  /** Runs up to n ticks through the app's own tick body (`stepFrames`). */
  readonly stepFrames: (n: number) => number;
  /** Paints one frame: `renderer.frame(alpha, dtMs)`. */
  readonly frame: (alpha: number, dtMs: number) => void;
  /** The wall-clock length of the last frame the live loop drew, which `step(n)`'s own repaint has always used. */
  readonly lastFrameMs: () => number;
  /** The sim's tick count after the step. */
  readonly tickCount: () => number;
}

export interface StepOptions {
  /** `false`: tick only, draw nothing. Absent or `true`: today's behaviour, one repaint at alpha 1. */
  readonly paint?: boolean;
}

export interface ConsoleStep {
  step(n: number, opts?: StepOptions): number;
  paint(alpha: number, dtMs: number): number;
}

/** Refuses what would make a capture lie: an alpha outside [0, 1] interpolates past a tick, and a negative or non-finite
 *  frame time runs presentation clocks backwards or to NaN. */
function checkPaint(alpha: number, dtMs: number): void {
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) throw new RangeError(`__lions.paint: alpha must be in [0, 1], got ${alpha}`);
  if (!Number.isFinite(dtMs) || dtMs < 0) throw new RangeError(`__lions.paint: dtMs must be a finite number >= 0, got ${dtMs}`);
}

export function consoleStep(deps: ConsoleStepDeps): ConsoleStep {
  return {
    step(n: number, opts?: StepOptions): number {
      deps.stepFrames(n);
      if (opts?.paint !== false) deps.frame(1, deps.lastFrameMs());
      return deps.tickCount();
    },
    paint(alpha: number, dtMs: number): number {
      checkPaint(alpha, dtMs);
      deps.frame(alpha, dtMs);
      return deps.tickCount();
    },
  };
}
