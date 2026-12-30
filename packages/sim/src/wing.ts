// The geometry of fixed-wing flight (GH-3260, GH-57 E2; docs/design/f35-strike.md 2.4): which way an aircraft that cannot stop, spin or
// reverse turns to reach a point. Pure integer functions over raw Q16.16 values, no state and no random draw: `Sim.flyWing` is the only
// caller. Nothing here is saved. The choice is made afresh every tick from the position, the heading and the goal, all three already hashed.
//
// Two facts carry it. An aircraft turning at its full rate flies a circle, so a goal INSIDE that circle can never be turned onto: it goes
// round it for ever. And its two circles, left and right, touch only at the aircraft, so a goal inside one is outside the other: turning the
// other way always gets there.

import { fx, HALF, ONE, QUARTER_TURN, THREE_QUARTER_TURN, HALF_TURN, type Fx } from './fixed';

/** Angle units (65536 to a turn) in one radian, to the nearest whole: 65536 / (2 x pi). */
const ANGLE_PER_RADIAN = 10430;

/** The widest turning circle the loader takes, 12 tiles (a quarter of the smallest shipped map), and the tightest, this many ticks' flight.
 *  Outside them the rule breaks: a radius of more than half the map has no room to come about (searched: some legs never end, and on a map 32 across some landings from 8 tiles), and one of
 *  a step or two is a spin. They also keep every square below inside an int32. */
export const WING_RADIUS_MAX = 12 * ONE;
export const WING_RADIUS_STEPS = 4;

/** The turning circle's radius: the step over the turn, in tiles, rounded up. Integer divide by the tree's idiom (`fixed.ts`). It wraps
 *  only for a step over 3 tiles, and no answer passes the loader's two bounds for one of those: four such steps are over 12 tiles. */
export function wingRadius(stepPerTick: Fx, turnPerTick: Fx): Fx {
  const n = stepPerTick * ANGLE_PER_RADIAN + turnPerTick - 1;
  return ((n - (n % turnPerTick)) / turnPerTick) | 0;
}

/** Squared length by the sim's own rule (`distSqFx`): eight bits a side. Asked only of lengths under `WING_RADIUS_MAX` a side. */
function lenSq(dx: Fx, dy: Fx): Fx {
  const x = dx >> 8;
  const y = dy >> 8;
  return (x * x + y * y) | 0;
}

/** How far past the map's edge (half a tile in from the border, as `clampX`) a turn of `arc` in direction `s` (1 or -1) from (x, y) at
 *  `heading` would carry it, 0 when it stays inside. A circle reaches farthest toward each edge where it runs along it, so only the four
 *  headings along the edges are asked, and only those the turn passes through. */
export function wingTurnOut(x: Fx, y: Fx, heading: Fx, s: number, arc: Fx, radius: Fx, hiX: Fx, hiY: Fx): Fx {
  const cx = fx.sub(x, s * fx.mul(radius, fx.sin(heading)));
  const cy = fx.add(y, s * fx.mul(radius, fx.cos(heading)));
  let out = 0;
  // Heading 0 is +x, a quarter turn is +y. At heading h the circle is at centre + s * radius * (sin h, -cos h).
  if (((s * -heading) & 0xffff) <= arc) out = fx.max(out, s > 0 ? HALF - (cy - radius) : cy + radius - hiY);
  if (((s * (QUARTER_TURN - heading)) & 0xffff) <= arc) out = fx.max(out, s > 0 ? cx + radius - hiX : HALF - (cx - radius));
  if (((s * (HALF_TURN - heading)) & 0xffff) <= arc) out = fx.max(out, s > 0 ? cy + radius - hiY : HALF - (cy - radius));
  if (((s * (THREE_QUARTER_TURN - heading)) & 0xffff) <= arc) out = fx.max(out, s > 0 ? HALF - (cx - radius) : cx + radius - hiX);
  return out;
}

/** How short of room it is to turn about: how far out the better of its two half turns would carry it, 0 when one of them fits. */
export function wingShort(x: Fx, y: Fx, heading: Fx, radius: Fx, hiX: Fx, hiY: Fx): Fx {
  const a = wingTurnOut(x, y, heading, 1, HALF_TURN, radius, hiX, hiY);
  return a === 0 ? 0 : fx.min(a, wingTurnOut(x, y, heading, -1, HALF_TURN, radius, hiX, hiY));
}

/** Is the goal inside the circle it would fly turning in direction `s`? */
function insideTurn(x: Fx, y: Fx, heading: Fx, s: number, gx: Fx, gy: Fx, radius: Fx): boolean {
  const cx = fx.sub(x, s * fx.mul(radius, fx.sin(heading)));
  const cy = fx.add(y, s * fx.mul(radius, fx.cos(heading)));
  const dx = gx - cx;
  const dy = gy - cy;
  if (dx > radius || dx < -radius || dy > radius || dy < -radius) return false; // and a goal across the map is never squared
  return lenSq(dx, dy) < fx.mul(radius, radius);
}

/** Which way to turn for the goal, 1 or -1: the short way, unless the goal is inside that circle or that turn leaves the map and the long way
 *  does neither; when neither way is clean, the one that leaves the map by less. `turn` is one tick's turn: the circle is flown in steps, a
 *  many-sided figure whose centre lies square to the nose half a tick's turn from now, and read from there the centre stays put as it goes
 *  round. Read from the nose as it is, the centre wanders by half a step, and a goal on the rim is inside one tick and outside the next. */
export function wingTurnWay(x: Fx, y: Fx, heading: Fx, gx: Fx, gy: Fx, radius: Fx, turn: Fx, hiX: Fx, hiY: Fx): number {
  const half = turn >> 1;
  const da = fx.angleDiff(fx.atan2(gy - y, gx - x), heading);
  const s = da < 0 ? -1 : 1;
  const arc = da < 0 ? -da : da;
  const short = wingTurnOut(x, y, heading, s, arc, radius, hiX, hiY);
  if (short === 0 && !insideTurn(x, y, heading + s * half, s, gx, gy, radius)) return s;
  const long = wingTurnOut(x, y, heading, -s, ONE - arc, radius, hiX, hiY);
  if (long === 0 && !insideTurn(x, y, heading - s * half, -s, gx, gy, radius)) return -s;
  return long < short ? -s : s;
}

/** Would a turn in direction `s`, flown until the nose is on the goal, leave it at least `reach` away? The straight run left then is the tangent
 *  from the goal to the circle, whose square is the goal's squared distance to the centre less the radius squared, and it stays what it is all
 *  the way round. The centre is read half a tick's turn on, as in `wingTurnWay`. */
function runsIn(x: Fx, y: Fx, heading: Fx, s: number, gx: Fx, gy: Fx, radius: Fx, reach: Fx): boolean {
  const cx = fx.sub(x, s * fx.mul(radius, fx.sin(heading)));
  const cy = fx.add(y, s * fx.mul(radius, fx.cos(heading)));
  const dx = gx - cx;
  const dy = gy - cy;
  const far = fx.add(radius, reach);
  if (dx > far || dx < -far || dy > far || dy < -far) return true; // and a goal across the map is never squared
  return lenSq(dx, dy) >= fx.add(fx.mul(radius, radius), fx.mul(reach, reach));
}

/** Which way to turn to come in to land on the goal with a straight run of `reach` before it: 1, -1, or 0 to fly straight on. The short way if it
 *  leaves that run inside the map, else the long way if it does. When neither does it flies on: past the goal and away from it both runs grow,
 *  and from `reach` out one is always long enough. With no room left ahead it turns away from the edge, whichever way its nose leaves it by less
 *  (the short way on a tie): that is asked of the nose, so each tick of the turn makes the next choose the same. Asked of the goal, the choice flipped every tick at
 *  a wall and it hung there (44 of 5,980 random flights). */
export function wingLandWay(x: Fx, y: Fx, heading: Fx, gx: Fx, gy: Fx, radius: Fx, turn: Fx, reach: Fx, room: Fx, hiX: Fx, hiY: Fx): number {
  const half = turn >> 1;
  const da = fx.angleDiff(fx.atan2(gy - y, gx - x), heading);
  const s = da < 0 ? -1 : 1;
  const arc = da < 0 ? -da : da;
  const near = runsIn(x, y, heading + s * half, s, gx, gy, radius, reach);
  if (near && wingTurnOut(x, y, heading, s, arc, radius, hiX, hiY) === 0) return s;
  const wide = runsIn(x, y, heading - s * half, -s, gx, gy, radius, reach);
  if (wide && wingTurnOut(x, y, heading, -s, ONE - arc, radius, hiX, hiY) === 0) return -s;
  const left = wingTurnOut(x, y, heading, 1, HALF_TURN, room, hiX, hiY);
  const right = wingTurnOut(x, y, heading, -1, HALF_TURN, room, hiX, hiY);
  if (left === 0 || right === 0) return 0;
  return left === right ? s : left < right ? 1 : -1;
}
