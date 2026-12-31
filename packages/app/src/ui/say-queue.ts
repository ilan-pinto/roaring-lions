// GH-3061: the commander bar keeps a radio line up long enough to read before it shows the next one.
//
// Pure: no DOM and no clock of its own. The HUD hands it the frame clock from `onTick`, which does not run while the game is
// paused, and a gap between two ticks counts for at most `MAX_STEP_MS`: so paused time never counts as reading time. At 2x the
// game runs twice as fast and a player reads no faster, so this is real time and not the sim's. Display only.

/** A radio line, as `Hud.say` takes it. */
export interface SayLine {
  readonly speaker: string;
  readonly text: string;
}

/** Reading speed, characters a second: about the most a subtitle asks of an adult reader. The briefing's own dwell
 *  (`beatDwellMs`) is slower, 13: it decides when a beat nobody follows folds away, not how soon it may be replaced. */
export const SAY_CHARS_PER_S = 17;
/** The shortest a line is kept, ms: a short line still has to be noticed before it is read. */
export const SAY_MIN_MS = 4000;
/** The longest a line waits for its turn, ms. Later than this the moment it speaks of is over, and it is not shown. */
export const SAY_MAX_WAIT_MS = 12000;
/** The most one gap between two ticks may add, ms. */
const MAX_STEP_MS = 250;

/** How long a line is kept before the next one may replace it. */
export function sayHoldMs(text: string): number {
  return Math.max(SAY_MIN_MS, Math.round((text.length / SAY_CHARS_PER_S) * 1000));
}

export class SayQueue {
  /** Unpaused time seen, ms. */
  private clock = 0;
  private lastTick: number | null = null;
  /** When the line on the bar has had its reading time. */
  private heldUntil = 0;
  private waiting: { readonly line: SayLine; readonly since: number }[] = [];

  /** A line arrives. True: show it now. False: the one on the bar is still being read, and this one waits. */
  offer(line: SayLine): boolean {
    if (this.waiting.length === 0 && this.clock >= this.heldUntil) {
      this.heldUntil = this.clock + sayHoldMs(line.text);
      return true;
    }
    this.waiting.push({ line, since: this.clock });
    return false;
  }

  /** One HUD tick at `nowMs`: the waiting line whose turn it is, if any. */
  tick(nowMs: number): SayLine | null {
    if (this.lastTick !== null) this.clock += Math.min(MAX_STEP_MS, Math.max(0, nowMs - this.lastTick));
    this.lastTick = nowMs;
    return this.clock >= this.heldUntil ? this.next() : null;
  }

  /** The player dismissed the line on the bar: the next waiting one, if any, takes its place now. */
  dismiss(): SayLine | null {
    this.heldUntil = this.clock;
    return this.next();
  }

  /** The mission is over: nothing waits any longer. The newest line, if it arrived since the last tick (a closing line said on
   *  the deciding tick), is handed back to be shown, as it has nothing after it to wait for. */
  finish(): SayLine | null {
    const last = this.waiting[this.waiting.length - 1];
    this.clear();
    return last !== undefined && last.since === this.clock ? last.line : null;
  }

  clear(): void {
    this.waiting = [];
  }

  private next(): SayLine | null {
    this.waiting = this.waiting.filter((w) => this.clock - w.since <= SAY_MAX_WAIT_MS);
    const first = this.waiting.shift();
    if (first === undefined) return null;
    this.heldUntil = this.clock + sayHoldMs(first.line.text);
    return first.line;
  }
}
