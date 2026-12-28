/**
 * GH-3313: what happens when a running mission throws.
 *
 * The frame loop re-arms itself before its body, so one bad sim or render step used to repeat on every frame: the picture
 * stopped, the error was raised sixty times a second, and nothing told the player. The first throw now ends the mission on
 * this page: it is reported once, no step runs again, play is held, and a card says so.
 *
 * Missions and free play only. A match (online, or against the computer), a spectated game and a replay are left exactly
 * as they were: leaving a room on an error makes it a surrender, which is a decision not yet taken.
 *
 * The sim is not touched and not saved. A step that threw may have left it half-updated, so it must never be written out.
 */
export interface MissionStopDeps {
  /** False where this does not apply (`errorStopCovers`): a throw then passes straight through, and nothing here runs. */
  readonly covers: boolean;
  /** The error, once. */
  report(err: unknown): void;
  /** Cancel the frame loop: nothing is stepped or drawn again. */
  stopFrames(): void;
  /** Speed 0, menus and dialogs closed, the mix held. */
  holdPlay(): void;
  showCard(): void;
  /** The battlefield is already torn down: there is nothing left to hold or to show a card over. */
  disposed(): boolean;
}

/** A mission or free play, run on this machine alone. */
export function errorStopCovers(screen: { online: boolean; versus: boolean; watching: boolean }): boolean {
  return !screen.online && !screen.versus && !screen.watching;
}

export interface MissionStop {
  /** True from the first throw on. */
  readonly stopped: boolean;
  /** Run one frame's work. A throw stops the mission; after that `step` is not run. */
  run(step: () => void): void;
}

export function missionStop(deps: MissionStopDeps): MissionStop {
  let stopped = false;
  /** Each part of stopping stands alone: the battlefield just failed, so any of them may fail too. */
  const attempt = (part: () => void): void => {
    try {
      part();
    } catch (err) {
      console.error('[lions] while stopping the mission:', err);
    }
  };
  return {
    get stopped(): boolean {
      return stopped;
    },
    run(step: () => void): void {
      if (stopped) return;
      if (!deps.covers) {
        step();
        return;
      }
      try {
        step();
      } catch (err) {
        stopped = true;
        attempt(() => deps.report(err));
        attempt(() => deps.stopFrames());
        if (deps.disposed()) return;
        attempt(() => deps.holdPlay());
        attempt(() => deps.showCard());
      }
    },
  };
}

/** The parts of `window` this needs. */
export interface ReportHost {
  reportError?(err: unknown): void;
  setTimeout(f: () => void, ms: number): unknown;
}

/**
 * A caught error, handed back to the window's own `error` event: the error ring (`feedback/errors.ts`) and telemetry's
 * `client_error` already listen there, and the browser prints it in the console. So a caught error reads like an uncaught one.
 */
export function reportUncaught(err: unknown, win: ReportHost = window): void {
  if (typeof win.reportError === 'function') {
    win.reportError(err);
    return;
  }
  win.setTimeout(() => {
    throw err;
  }, 0);
}
