/**
 * GH-3158: two medics take hold of a fallen man and start to drag him, with no slide. The sim takes him aboard from up to
 * 0.35 tile (about 1 m) away, puts him on the medics' own position and walks off with him in the same tick. Drawn like that
 * he jumps the last metre. Instead the medics are drawn at HIS place: they kneel at his shoulders while he lies where he
 * fell (`reach`), then drag him from there (`pull`), a little faster than the sim walks, until they are where it has them.
 *
 * It runs to its end whatever the medic does next: one who already stands where he means to go drags for a single tick.
 * Presentation only, on the sim clock; the sim is read and never written.
 */
import { approachAngle, wrapAngle } from './squad-motion';

/** Taken from further off than this (the sim allows it for a man fallen inside a building, or after 5 s of trying to reach
 *  him), he is in their hands at once: figures drawn that far from the unit could be neither read nor picked. */
export const TAKE_HOLD_MAX_TILES = 0.5;
/** They kneel at his shoulders this long, and pull after the second at the latest, if a man cannot get to his place. */
export const HOLD_S = 0.4;
export const REACH_MAX_S = 1;
/** This near his place a medic has reached it, metres. */
export const REACHED_M = 0.2;
/** From kneeling beside him to the pull, seconds. */
export const RISE_S = 0.3;
/** The ground speed the `drag` clip is timed for: `rescue.drag_speed_mult` x `mobility.speed_tiles_s` (pinned by test). */
export const DRAG_TILES_S = 0.475;
/** How fast they swing his shoulders round to the way they go. */
export const PIVOT_RAD_S = 2.6;
/** The faster drag that makes up the distance: this much at least, more the further behind, and at most. */
const CATCH_UP = { least: 1.15, perTile: 1.5, most: 1.5 } as const;
/** How far from his hips the medics walk, metres: what a swing costs their feet. */
const PIVOT_ARM_M = 0.65;
const DRAG_M_S = DRAG_TILES_S * 3;

/** Each medic's place in the `drag` clip, metres in the team's frame (x forward, z right): `teams.ts`, pinned by test. */
export const DRAG_PLACES = [{ x: 0.44, z: 0.48 }, { x: 0.48, z: -0.48 }] as const;

export interface TakeHold {
  readonly medic: number;
  readonly man: number;
  phase: 'reach' | 'pull';
  /** Seconds into the phase, and since both medics were at his shoulders. */
  t: number;
  held: number;
  /** Where the team and the man are drawn: tiles, and the way his head points (three.js yaw). */
  x: number;
  y: number;
  yaw: number;
  /** How fast the `drag` clip plays, against its own time. */
  rate: number;
}

/** One frame. `at` is where the sim has the team and the way it faces; `reached` that both medics are at his shoulders.
 *  False when it is over: the team is where the sim has it. */
export function stepTakeHold(h: TakeHold, at: { x: number; y: number; yaw: number }, reached: boolean, dt: number): boolean {
  h.t += dt;
  if (h.phase === 'reach') {
    if (reached || h.held > 0) h.held += dt;
    if (h.held < HOLD_S && h.t < REACH_MAX_S) return true;
    h.phase = 'pull';
    h.t = 0;
    return true;
  }
  const dx = at.x - h.x;
  const dy = at.y - h.y;
  const lag = Math.hypot(dx, dy);
  const want = lag > 0.15 ? -Math.atan2(dy, dx) : at.yaw;
  const was = h.yaw;
  h.yaw = approachAngle(h.yaw, want, PIVOT_RAD_S * dt);
  // He is pulled by the shoulders, so they go nowhere until his head points roughly that way.
  const lead = Math.max(0, Math.cos(wrapAngle(want - h.yaw)));
  const step = Math.min(lag, DRAG_TILES_S * Math.min(CATCH_UP.most, CATCH_UP.least + CATCH_UP.perTile * lag) * lead * dt);
  if (lag > 0) {
    h.x += (dx / lag) * step;
    h.y += (dy / lag) * step;
  }
  h.rate = dt > 0 ? Math.max(step / dt / DRAG_TILES_S, (Math.abs(wrapAngle(h.yaw - was)) / dt) * (PIVOT_ARM_M / DRAG_M_S)) : 0;
  return lag - step > 0.005 || Math.abs(wrapAngle(at.yaw - h.yaw)) > 0.05;
}

/** What is left of a medic's way from where he knelt to his place in the clip, from 1 to 0 as he rises. */
export function riseLeft(t: number): number {
  const u = Math.min(1, Math.max(0, t / RISE_S));
  return 1 - u * u * (3 - 2 * u);
}
