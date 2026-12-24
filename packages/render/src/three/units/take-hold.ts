/**
 * GH-3158: two medics take hold of a fallen man and start to drag him, with no slide. The sim takes him aboard from up to
 * 0.35 tile (about 1 m) away, puts him on the medics' own position, stands still 0.4 s and drags him off. Drawn like that he
 * jumps the last metre. Instead the medics are drawn at HIS place: they kneel at his shoulders while he lies where he fell
 * (`reach`), rise as the sim sets off, and drag him from there (`pull`) a little faster than it walks, until that metre is made up.
 *
 * It runs to its end whatever the medic does next: one who already stands where he means to go drags for a single tick.
 * Presentation only, on the sim clock; the sim is read and never written.
 */
import { approachAngle, wrapAngle } from './squad-motion';

/** Taken from further off than this (the sim allows it for a man fallen inside a building, or after 5 s of trying to reach
 *  him), he is in their hands at once: figures drawn that far from the unit could be neither read nor picked. */
export const TAKE_HOLD_MAX_TILES = 0.5;
/** The sim stands still this long once they have hold of him (`DRAG_KNEEL_TICKS`, pinned by test): they kneel at his shoulders. */
export const KNEEL_S = 0.4;
/** This near his place a medic has reached it, metres. */
export const REACHED_M = 0.2;
/** From kneeling beside him to the pull, seconds. */
export const RISE_S = 0.3;
/** The ground speed the `drag` clip is timed for: `rescue.drag_speed_mult` x `mobility.speed_tiles_s` (pinned by test). */
export const DRAG_TILES_S = 0.475;
/** How fast they swing his shoulders round to the way they go. */
export const PIVOT_RAD_S = 2.6;
/** They drag him this much faster than the sim until they are where it has them. */
const CATCH_UP = 1.5;
/** ... and while they swing him round, at this part of it at least: his hips slide after his shoulders. */
const SWING_LEAD = 0.4;
/** How far from his hips the medics walk, metres: what a swing costs their feet. */
const PIVOT_ARM_M = 0.65;
const DRAG_M_S = DRAG_TILES_S * 3;

/** Each medic's place in the `drag` clip, metres in the team's frame (x forward, z right): `teams.ts`, pinned by test. */
export const DRAG_PLACES = [{ x: 0.44, z: 0.48 }, { x: 0.48, z: -0.48 }] as const;

export interface TakeHold {
  readonly medic: number;
  readonly man: number;
  phase: 'reach' | 'pull';
  /** Seconds into the phase. */
  t: number;
  /** Where the sim had the team when they took hold, tiles. */
  readonly fromX: number;
  readonly fromY: number;
  /** Where the team and the man are drawn: tiles, and the way his head points (three.js yaw). */
  x: number;
  y: number;
  yaw: number;
  /** How fast the `drag` clip plays, against its own time. */
  rate: number;
}

/** One frame. `at` is where the sim has the team and the way it faces. False when it is over: the team is where the sim has it. */
export function stepTakeHold(h: TakeHold, at: { x: number; y: number; yaw: number }, dt: number): boolean {
  h.t += dt;
  if (h.phase === 'reach') {
    // They rise as the sim sets off, whatever the speed of the clock; one who is to drag him nowhere never does.
    if (h.t < KNEEL_S + 0.05 && Math.hypot(at.x - h.fromX, at.y - h.fromY) < 0.002) return true;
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
  const lead = Math.max(SWING_LEAD, Math.cos(wrapAngle(want - h.yaw)));
  const step = Math.min(lag, DRAG_TILES_S * CATCH_UP * lead * dt);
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
