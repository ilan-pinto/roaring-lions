/**
 * GH-3158: where two medics kneel to treat the man they have just put down. The sim holds one position for the team and
 * leaves him on it, so in their marching places they knelt ON him, both facing the way they had come. Each now steps to his
 * own side, level with the casualty's shoulders, and turns to him.
 *
 * Only for a man at their feet: a team that treats him from further off (the sim lets it, from up to 2 tiles) keeps its
 * places, since figures drawn that far from the unit's own position could not be picked or read. Presentation only.
 */
import { METRES_PER_TILE } from './squad-motion';

/** From the casualty's own origin, metres: towards his head, and out to either side. At 0.75 m neither man's foot or knee is
 *  in him and the hands are over his ribs, on every pair the GLBs can make (`mesh_rescue.test.ts` measures them). */
export const TEND_ALONG_M = 0.5;
export const TEND_SIDE_M = 0.75;
/** He lies at their feet. */
export const TEND_NEAR_TILES = 0.5;
/** A team walking up to a man this near means to take hold of him, and each goes to his own shoulder on the way. */
export const WALK_UP_TILES = 2;
/** How fast a man steps to his side, m/s: one who treats, and one who takes hold while the sim walks on. */
export const TEND_STEP_M_S = 1.2;
export const TAKE_STEP_M_S = 4.2;
/** The sim takes hold of him from this near (`DRAG_HOLD_REACH_SQ`, pinned by test). */
export const TAKE_REACH_TILES = 0.35;
/** On his way to take hold a man faces where he goes, and turns to the casualty this near his place, metres. */
export const TEND_TURN_M = 0.5;

/** A casualty on the ground, metres, and the way his head points (three.js yaw). */
export interface TendMan {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
}

/** Which side of him (x, z) is on: 1 his right, -1 his left. */
export function sideOf(man: TendMan, x: number, z: number): 1 | -1 {
  return (x - man.x) * Math.sin(man.yaw) + (z - man.z) * Math.cos(man.yaw) >= 0 ? 1 : -1;
}

/** The place on `side` of him, and the yaw that faces him from it. */
export function tendPlace(man: TendMan, side: 1 | -1): TendMan {
  const cos = Math.cos(man.yaw);
  const sin = Math.sin(man.yaw);
  return {
    x: man.x + TEND_ALONG_M * cos + side * TEND_SIDE_M * sin,
    z: man.z - TEND_ALONG_M * sin + side * TEND_SIDE_M * cos,
    yaw: man.yaw + (side * Math.PI) / 2,
  };
}

/** The same man from the sim's tiles. */
export function tendManAt(xTiles: number, yTiles: number, yaw: number): TendMan {
  return { x: xTiles * METRES_PER_TILE, z: yTiles * METRES_PER_TILE, yaw };
}
