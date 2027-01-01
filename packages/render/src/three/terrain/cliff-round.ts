/**
 * GH-3187: rock whose outline curves (a map's `land.outline`).
 *
 * The cut cliffs (`cliff.ts`) and the one-tile ridges (`surface.ts`) both stand on tiles, so seen from above every edge ran along
 * a tile line and turned at a right angle. In the photographs the beds of a limestone hill bend round it like contour lines.
 *
 * So the finished rock is BENT, in one piece, by a field of small shifts: `W(p) = p + D(p)`. The field is worked out on the
 * rock's own outline and fades to nothing one tile either side of it. A block, the ledge under it and the joint between them
 * all pass through the same field, so every bed follows the curve and no seam can open between two tiles. Nothing is cut anew.
 *
 * THE OUTLINE. At each corner the line leaves one side and joins the next along one smooth curve (a quadratic one, its middle
 * control point the corner itself). How far back along each side the curve starts is its LEG: half the side at the most, so
 * the curves of a run of one-tile steps meet at the sides' middles and the steps read as one line. Between the curves a long
 * side takes a slow bend, inward alone. Across a thin rock the bend is one and the same, so the rock winds and keeps its
 * width.
 *
 * A RUN OF ONE-TILE STEPS, rock that crosses the tiles at 45 degrees, has sides too short for that. A curve takes half a side, so
 * it moves a step's corner by about 0.14 of a tile, and the corner stands 0.35 off the line through the sides' middles: three
 * fifths of every tooth is left. `swept` moves the whole side nearly onto that line instead (GH-3389).
 *
 * A LONG BEND is drawn on tiles as long treads and short risers. Rounding each step alone left a row of scallops, so along a
 * tread the face DRIFTS: from a little out of its tile line at the step's inner corner to well inside it at the outer one,
 * where the next tread takes over. The riser between them all but closes, and a tile wall of steps of 5, 4 and 3 is one sweep.
 *
 * WHAT THE PLAYER SEES STILL EQUALS WHAT THE SIM DOES, as near as half a tile allows:
 *  - inward, a face never leaves its tile line by more than `ROUND_IN` of a tile, less where the rock is thin;
 *  - outward, in an inner corner alone, never by more than `ROUND_OUT`: well short of a body at the open tile's middle;
 *  - no shift at all at the map's border, beside a building or a smooth summit, and where two rocks touch at a corner only.
 *    Units cannot pass between those two, and rounding both would draw a gap there.
 *
 * Presentation only. The sim's mask, elevation, sight and paths are not read back from here.
 */
import { tileHash } from '../../tile-hash';
import { DECOR_RIDGE } from './shared';

/** `swept`: `strong`, and a run of one-tile steps is drawn as one line (`ROUND_SWEEP_IN`). */
export type RoundStrength = 'gentle' | 'strong' | 'swept';

/** Points along the outline, and nodes of the field, to a tile. */
export const ROUND_STEPS = 8;
/** The most a corner's tip moves into its own tile, and out of it, in tiles: half a tile in is an arc of about 1.2 tiles' radius. */
export const ROUND_IN = 0.5;
export const ROUND_OUT = 0.28;
/** A face moves in by at most this share of the rock's own thickness there. */
export const ROUND_THIN_SHARE = 0.3;
/** The field ends this far from the outline: where the cut rock meets the plain rock behind it. */
export const ROUND_REACH = 1;
/** The shift fades out over this many tiles towards a place that may not move. */
export const ROUND_PIN_REACH = 0.9;
/** The longest leg of a corner's curve, and the depth of the slow bend, in tiles. */
export const ROUND_LEG: Readonly<Record<RoundStrength, number>> = { gentle: 0.7, strong: 1.6, swept: 1.6 };
export const ROUND_BEND: Readonly<Record<RoundStrength, number>> = { gentle: 0.16, strong: 0.3, swept: 0.3 };
/** Past the rock's own corner the bend sets in over this many tiles, and a side between two such corners shorter than `ROUND_END` has none: bent beside a corner, two sides met in a square corner a little further in. */
export const ROUND_BEND_IN = 1.5;
export const ROUND_END = 6;
/** How far a tread's face stands inside its tile line at the step's outer corner, and outside it at the inner one, in tiles. */
export const ROUND_DRIFT_IN: Readonly<Record<RoundStrength, number>> = { gentle: 0.16, strong: 0.32, swept: 0.32 };
export const ROUND_DRIFT_OUT: Readonly<Record<RoundStrength, number>> = { gentle: 0.08, strong: 0.16, swept: 0.16 };
/** What is left of a riser is averaged with this many points either side. More squeezes the rock inside the step's corner until it folds. */
export const ROUND_BLEND = 3;
/** A step's riser is at most this long, in tiles, and its tread at least twice the riser. */
export const ROUND_RISER = 2;
/** The bend's swells are about twice this long, in tiles. */
export const ROUND_BEND_PERIOD = 3.7;
/** `swept`: this share of a one-tile step's tooth is drawn level. At the whole of it the rock inside the step's corner all but folds. */
export const ROUND_SWEEP_SHARE = 0.9;
/**
 * The line a run of steps is drawn on lies this far inside the line through the sides' middles, in tiles. A step's inner corner
 * stands 0.354 outside that line, and 0.9 of that is 0.319: it may move out by `ROUND_OUT`, and this is the rest.
 */
export const ROUND_SWEEP_IN = 0.039;
/** The same line's slow bend, inward, in tiles. Deeper, a step's outer corner is drawn past `ROUND_IN` (`land-round.test.ts` holds it). */
export const ROUND_SWEEP_BEND = 0.16;
/** Where that bend is read, in tiles into the rock: near the middle of a band two or three tiles wide. */
export const ROUND_SWEEP_MID = 0.9;
/** Rock thinner than this winds; thicker rock swells and shrinks. In tiles. */
export const ROUND_THIN = 1.6;

export interface RoundField {
  readonly width: number;
  readonly height: number;
  /** `D` at each node, `ROUND_STEPS` to a tile, row by row; the grid has one node more than tiles x steps each way. */
  readonly dx: Float32Array;
  readonly dz: Float32Array;
  /** 1 on every tile where some node round it moves. */
  readonly live: Uint8Array;
  /** Whether the field was made `swept`. */
  readonly swept: boolean;
  /** What is worked out once a tile and kept with the field. */
  readonly bare: RoundBareTiles;
}

function ease(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

interface OutlinePoint {
  readonly x: number;
  readonly z: number;
  /** Into the rock. */
  readonly nx: number;
  readonly nz: number;
}

/** The closed outlines of `rock`, each walked with the rock on its right hand, `ROUND_STEPS` points a tile side. */
function outlines(rock: Uint8Array, width: number, height: number): OutlinePoint[][] {
  const at = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && rock[y * width + x] !== 0;
  // One entry a tile side: from corner, along `d`.
  const next = new Map<number, [number, number][]>();
  const id = (x: number, y: number): number => y * (width + 1) + x;
  const add = (x: number, y: number, dx: number, dy: number): void => {
    const list = next.get(id(x, y));
    if (list === undefined) next.set(id(x, y), [[dx, dy]]);
    else list.push([dx, dy]);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) add(x, y, 1, 0);
      if (!at(x + 1, y)) add(x + 1, y, 0, 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, -1, 0);
      if (!at(x - 1, y)) add(x, y + 1, 0, -1);
    }
  }
  const out: OutlinePoint[][] = [];
  for (const start of [...next.keys()].sort((a, b) => a - b)) {
    while ((next.get(start) ?? []).length > 0) {
      const loop: OutlinePoint[] = [];
      let here = start;
      let d: [number, number] | null = null;
      do {
        const list = next.get(here) as [number, number][];
        let pick = 0;
        // Where two rocks touch at a corner two sides leave it: turn right, round the rock in hand.
        if (list.length > 1 && d !== null) {
          const [px, py] = d;
          for (let i = 1; i < list.length; i++) {
            const a = list[i] as [number, number];
            const b = list[pick] as [number, number];
            if (px * a[1] - py * a[0] > px * b[1] - py * b[0]) pick = i;
          }
        }
        const [side] = list.splice(pick, 1);
        d = side as [number, number];
        const x = here % (width + 1);
        const y = (here - x) / (width + 1);
        for (let k = 0; k < ROUND_STEPS; k++) loop.push({ x: x + (d[0] * k) / ROUND_STEPS, z: y + (d[1] * k) / ROUND_STEPS, nx: -d[1], nz: d[0] });
        here = id(x + d[0], y + d[1]);
      } while (here !== start);
      out.push(loop);
    }
  }
  return out;
}

/** A slow wave over the map, in `[-1, 1]`: no two swells are of one length or one height. */
function wave(x: number, z: number): number {
  const u = x / ROUND_BEND_PERIOD + 0.37;
  const v = z / ROUND_BEND_PERIOD + 0.61;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const at = (a: number, b: number): number => tileHash(a + 6131, b + 4327);
  const fu = ease(u - i);
  const fv = ease(v - j);
  const n = (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
  return Math.max(-1, Math.min(1, (n - 0.5) * 3));
}

/** Whether two byte arrays hold the same. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The last few fields made: a map's ground, its scatter and its marks each ask for the same one. */
const MADE: { rock: Uint8Array; still: Uint8Array; width: number; strength: RoundStrength; field: RoundField | null; work: RoundWork | null }[] = [];

/**
 * The field for the tiles set in `rock`, or null when none of their outline may move. Nothing moves on a tile set in `still`,
 * on its lines, or on the map's border, and what stands near one moves less.
 */
export function buildRoundField(rock: Uint8Array, width: number, height: number, strength: RoundStrength, still: Uint8Array): RoundField | null {
  const had = MADE.find((m) => m.strength === strength && m.width === width && sameBytes(m.rock, rock) && sameBytes(m.still, still));
  if (had !== undefined) {
    // The next field starts from this one. From whichever was made last, its box ran from that one's building to the next's.
    LAST = had.work;
    return had.field;
  }
  const field = makeRoundField(rock, width, height, strength, still);
  MADE.unshift({ rock: rock.slice(), still: still.slice(), width, strength, field, work: LAST });
  MADE.length = Math.min(MADE.length, 4);
  return field;
}

export interface RidgeTiles {
  readonly decor: Uint8Array;
  /** 1 on a tile that stands as a terrace with its own walls. */
  readonly terrace: Uint8Array;
  /** The levels the ground is drawn at. */
  readonly levels: ArrayLike<number>;
  /** The one-tile mounds (`RidgeHumps`), or null. */
  readonly mounds: Uint8Array | null;
  readonly width: number;
  readonly height: number;
}

/** A slab at the foot of a scarp is ground to the outline when the rock beside it stands at least this far over it, in levels. */
export const ROUND_SLAB_UNDER = 2;

/**
 * The one field of a map's rock: its cut cliffs and its one-tile mounds, so the place where the two meet bends as one.
 *
 * What stays still: the map's border, a building, a smooth summit, plain rock behind the cliffs, and a side with no drop. A
 * plain slab lying level with the ground at a scarp's foot is ground here, or a row of them held the whole scarp straight.
 */
export function ridgeRoundField(r: RidgeTiles, strength: RoundStrength): RoundField | null {
  const { width, height } = r;
  const rock = new Uint8Array(width * height);
  const still = new Uint8Array(width * height);
  const level = (t: number): number => r.levels[t] as number;
  const mound = (t: number): boolean => r.mounds !== null && r.mounds[t] !== 0;
  const ridge = (t: number): boolean => r.decor[t] === DECOR_RIDGE;
  const stands = (t: number): boolean => ridge(t) && r.terrace[t] !== 0;
  // Whether `is` holds for a tile beside `t`, by a side or, where `diagonal`, by a corner too.
  const beside = (t: number, diagonal: boolean, is: (n: number) => boolean): boolean => {
    const x = t % width;
    const y = (t - x) / width;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        if ((i === 0 && j === 0) || (!diagonal && i !== 0 && j !== 0)) continue;
        if (x + i >= 0 && y + j >= 0 && x + i < width && y + j < height && is(t + j * width + i)) return true;
      }
    }
    return false;
  };
  for (let t = 0; t < rock.length; t++) {
    if (mound(t)) rock[t] = 1;
    else if (stands(t)) {
      const cut = beside(t, true, (n) => level(n) <= level(t) - 1);
      const slab = !cut && beside(t, false, (n) => !ridge(n) && level(n) === level(t)) && beside(t, false, (n) => stands(n) && level(n) >= level(t) + ROUND_SLAB_UNDER);
      if (slab) continue;
      rock[t] = 1;
      if (!cut) still[t] = 1;
    } else if (r.terrace[t] !== 0 || ridge(t)) still[t] = 1;
  }
  for (let t = 0; t < rock.length; t++) {
    if (rock[t] === 0 && beside(t, false, (n) => rock[n] !== 0 && !mound(n) && level(n) - level(t) < 1)) still[t] = 1;
  }
  return buildRoundField(rock, width, height, strength, still);
}

/** The outline's points and how far each would move with nothing holding it: read off the rock alone. */
interface RoundOutline {
  readonly px: number[];
  readonly pz: number[];
  readonly vx: number[];
  readonly vz: number[];
  /** Where two rocks touch at a corner alone. */
  readonly pins: readonly [number, number][];
}

/** The last outline made. A building that falls changes what holds the rock, never the rock, and its rebuild is a frame in play. */
let OUTLINE: { rock: Uint8Array; width: number; strength: RoundStrength; outline: RoundOutline } | null = null;

function outlineOf(rock: Uint8Array, width: number, height: number, strength: RoundStrength): RoundOutline {
  if (OUTLINE === null || OUTLINE.strength !== strength || OUTLINE.width !== width || !sameBytes(OUTLINE.rock, rock)) {
    OUTLINE = { rock: rock.slice(), width, strength, outline: makeOutline(rock, width, height, strength) };
  }
  return OUTLINE.outline;
}

function makeOutline(rock: Uint8Array, width: number, height: number, strength: RoundStrength): RoundOutline {
  const at = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && rock[y * width + x] !== 0;
  const loops = outlines(rock, width, height);
  const px: number[] = [];
  const pz: number[] = [];
  const ox: number[] = [];
  const oz: number[] = [];
  const pins: [number, number][] = [];
  // Two rocks that touch at a corner alone stay joined there.
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const a = at(x - 1, y - 1);
      const b = at(x, y - 1);
      if (a === at(x, y) && b === at(x - 1, y) && a !== b) pins.push([x, y]);
    }
  }
  loops.forEach((loop) => {
    const n = loop.length;
    // The sides between corners: where each starts, in points, and its length in tiles.
    const corners: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = loop[i] as OutlinePoint;
      const before = loop[(i + n - 1) % n] as OutlinePoint;
      if (p.nx !== before.nx || p.nz !== before.nz) corners.push(i);
    }
    const m = corners.length;
    const gap = (c: number): number => ((((corners[(c + 1) % m] as number) - (corners[c] as number)) % n) + n) % n;
    // The rock's own corner turns into the rock; an inner corner turns out of it. The way on along the outline is (nz, -nx).
    const juts = corners.map((i): boolean => {
      const p = loop[i] as OutlinePoint;
      const q = loop[(i + n - 1) % n] as OutlinePoint;
      return q.nz * -p.nx - -q.nx * p.nz > 0;
    });
    // Where a long tread meets a short riser and the outline steps on the same way: the shift of that corner, along the
    // tread's normal. Null at every other corner.
    const drifts = corners.map((i, c): [number, number] | null => {
      const back = gap((c + m - 1) % m) / ROUND_STEPS;
      const on = gap(c) / ROUND_STEPS;
      if (Math.min(back, on) > ROUND_RISER || Math.max(back, on) < 2 * Math.min(back, on)) return null;
      const jut = juts[c] as boolean;
      if (juts[on < back ? (c + 1) % m : (c + m - 1) % m] === jut) return null;
      const tread = loop[on < back ? (i + n - 1) % n : i] as OutlinePoint;
      const by = jut ? ROUND_DRIFT_IN[strength] : -ROUND_DRIFT_OUT[strength];
      return [tread.nx * by, tread.nz * by];
    });
    // Each corner's two legs, back along the side before it and on along the side after it.
    const legs = corners.map((_, c): [number, number] => {
      if (drifts[c] !== null) return [0, 0];
      const reach = 4 * (juts[c] === true ? ROUND_IN : ROUND_OUT);
      let a = Math.min(ROUND_LEG[strength], gap((c + m - 1) % m) / ROUND_STEPS / 2);
      let b = Math.min(ROUND_LEG[strength], gap(c) / ROUND_STEPS / 2);
      // The curve passes the corner at a quarter of the legs' hypotenuse: shorten the longer leg, then both, until that fits.
      const even = reach / Math.SQRT2;
      if (Math.hypot(a, b) > reach) {
        if (a >= even && b >= even) a = b = even;
        else if (a > b) a = Math.sqrt(reach * reach - b * b);
        else b = Math.sqrt(reach * reach - a * a);
      }
      return [a, b];
    });
    const shift = new Float64Array(2 * n);
    for (let c = 0; c < m; c++) {
      const start = corners[c] as number;
      const count = gap(c);
      const length = count / ROUND_STEPS;
      const legA = (legs[c] as [number, number])[1];
      const legB = (legs[(c + 1) % m] as [number, number])[0];
      const prev = loop[(start + n - 1) % n] as OutlinePoint;
      const after = loop[(corners[(c + 1) % m] as number) % n] as OutlinePoint;
      // The bend: none on a short side, nothing at a corner and whole past its curve. It is averaged over a tile along the
      // side, so it does not jump where the rock behind grows thinner.
      const jutA = juts[c] as boolean;
      const jutB = juts[(c + 1) % m] as boolean;
      const driftA = drifts[c] as [number, number] | null;
      const driftB = drifts[(c + 1) % m] as [number, number] | null;
      const long = driftA !== null || driftB !== null || (jutA && jutB && length < ROUND_END) ? 0 : ease((length - 2) / 2);
      const past = (d: number, leg: number, jut: boolean): number => (jut ? ease((d - leg / 2) / ROUND_BEND_IN) : ease(d / Math.max(leg, 0.5)));
      const rolled: number[] = [];
      for (let k = 0; k < count; k++) {
        const p = loop[(start + k) % n] as OutlinePoint;
        const mx = p.x + p.nz / (2 * ROUND_STEPS);
        const mz = p.z - p.nx / (2 * ROUND_STEPS);
        let thick = 0;
        while (thick < 2 && at(Math.floor(mx + p.nx * (thick + 0.1)), Math.floor(mz + p.nz * (thick + 0.1)))) thick += 0.1;
        const w = wave(mx + (p.nx * thick) / 2, mz + (p.nz * thick) / 2);
        const side = p.nx + p.nz >= 0 ? 1 : -1;
        const deep = thick < ROUND_THIN ? Math.max(0, side * w) : 0.5 + 0.5 * wave(p.x + 31 * p.nx, p.z + 31 * p.nz);
        rolled.push(Math.min(ROUND_BEND[strength], ROUND_THIN_SHARE * thick) * deep);
      }
      const bends = rolled.map((_, k) => {
        let sum = 0;
        let of = 0;
        for (let q = Math.max(0, k - ROUND_STEPS / 2); q <= Math.min(count - 1, k + ROUND_STEPS / 2); q++) {
          sum += rolled[q] as number;
          of++;
        }
        return sum / of;
      });
      for (let k = 0; k < count; k++) {
        const p = loop[(start + k) % n] as OutlinePoint;
        const s = k / ROUND_STEPS;
        const ax = p.nz;
        const az = -p.nx;
        let vx = 0;
        let vz = 0;
        // On a corner's curve at `t`: B(t) - p, with the corner at the origin and p `d` from it along its own side.
        const onCurve = (d: number, leg: number, ux: number, uz: number, other: number, wx: number, wz: number): void => {
          const t = 0.5 * (1 - d / leg);
          const near = (1 - t) * (1 - t) * leg - d;
          vx += near * ux + t * t * other * wx;
          vz += near * uz + t * t * other * wz;
        };
        if (s < legA) onCurve(s, legA, ax, az, (legs[c] as [number, number])[0], -prev.nz, prev.nx);
        else if (length - s < legB) onCurve(length - s, legB, -ax, -az, (legs[(c + 1) % m] as [number, number])[1], after.nz, -after.nx);
        const free = past(s, legA, jutA) * past(length - s, legB, jutB);
        const bend = (bends[k] as number) * free * long;
        vx += p.nx * bend;
        vz += p.nz * bend;
        // Between a step's two corners the drift is a straight line. Away from a bend's crown, or from a plain corner, it starts slowly.
        const u = s / length;
        const even = driftA !== null && driftB !== null && jutA !== jutB;
        const shareA = even ? 1 - u : (1 - u) * (1 - u);
        const shareB = even ? u : u * u;
        vx += (driftA?.[0] ?? 0) * shareA + (driftB?.[0] ?? 0) * shareB;
        vz += (driftA?.[1] ?? 0) * shareA + (driftB?.[1] ?? 0) * shareB;
        const i = (start + k) % n;
        shift[2 * i] = vx;
        shift[2 * i + 1] = vz;
      }
    }
    if (strength === 'swept') sweepSteps(loop, corners, gap, juts, shift);
    // What is left of a riser is run out over the outline either side of it.
    const near = new Float64Array(n).fill(Infinity);
    corners.forEach((i, c) => {
      if (drifts[c] === null) return;
      for (let k = -2 * ROUND_STEPS; k <= 2 * ROUND_STEPS; k++) {
        const j = (((i + k) % n) + n) % n;
        near[j] = Math.min(near[j] as number, Math.abs(k) / ROUND_STEPS);
      }
    });
    const half = Math.min(ROUND_BLEND, Math.floor((n - 1) / 2));
    for (let i = 0; i < n; i++) {
      const p = loop[i] as OutlinePoint;
      let vx = shift[2 * i] as number;
      let vz = shift[2 * i + 1] as number;
      const share = ease(2 - (near[i] as number));
      if (share > 0) {
        let ax = 0;
        let az = 0;
        for (let k = -half; k <= half; k++) {
          const j = (i + k + n) % n;
          const q = loop[j] as OutlinePoint;
          ax += q.x - p.x + (shift[2 * j] as number);
          az += q.z - p.z + (shift[2 * j + 1] as number);
        }
        vx += (ax / (2 * half + 1) - vx) * share;
        vz += (az / (2 * half + 1) - vz) * share;
      }
      px.push(p.x);
      pz.push(p.z);
      ox.push(vx);
      oz.push(vz);
    }
  });
  return { px, pz, vx: ox, vz: oz, pins };
}

/**
 * A run of one-tile steps, each turning back what the last one turned: its points are moved onto one line along the run, straight
 * across it, in place of the corners' own curves. On the run's last side at either end the corner's curve takes over again.
 */
function sweepSteps(loop: readonly OutlinePoint[], corners: readonly number[], gap: (c: number) => number, juts: readonly boolean[], shift: Float64Array): void {
  const n = loop.length;
  const m = corners.length;
  const step = corners.map((_, c) => gap(c) === ROUND_STEPS && juts[c] !== juts[(c + 1) % m]);
  for (let c = 0; c < m; c++) {
    const before = step[(c + m - 1) % m] as boolean;
    const after = step[(c + 1) % m] as boolean;
    if (step[c] !== true || !(before || after)) continue;
    const own = loop[corners[c] as number] as OutlinePoint;
    const other = loop[corners[(c + (after ? 1 : m - 1)) % m] as number] as OutlinePoint;
    // Into the rock, straight across the run.
    const nx = (own.nx + other.nx) * Math.SQRT1_2;
    const nz = (own.nz + other.nz) * Math.SQRT1_2;
    for (let k = 0; k < ROUND_STEPS; k++) {
      const i = ((corners[c] as number) + k) % n;
      const p = loop[i] as OutlinePoint;
      const u = k / ROUND_STEPS;
      const off = (0.5 - (juts[c] === true ? u : 1 - u)) * Math.SQRT1_2;
      const [lx, lz] = [p.x + nx * off, p.z + nz * off];
      // One bend for both sides of a band, read near its middle: in on one side where the other stands on its line, so it winds.
      const deep = Math.max(0, (nx > 0 ? 1 : -1) * wave(lx + nx * ROUND_SWEEP_MID, lz + nz * ROUND_SWEEP_MID));
      const by = off * ROUND_SWEEP_SHARE + ROUND_SWEEP_IN + ROUND_SWEEP_BEND * deep;
      const share = before && after ? 1 : ease(after ? u : 1 - u);
      shift[2 * i] = (shift[2 * i] as number) * (1 - share) + nx * by * share;
      shift[2 * i + 1] = (shift[2 * i + 1] as number) * (1 - share) + nz * by * share;
    }
  }
}

/** The offsets, in nodes, within `ROUND_REACH` of an outline point, row by row, and each one's weight and squared distance. */
const KERNEL = ((): { reach: number; j: Int32Array; k: Int32Array; w: Float64Array; d2: Float64Array } => {
  const reach = ROUND_REACH * ROUND_STEPS;
  const at: [number, number, number][] = [];
  for (let j = -reach; j <= reach; j++) {
    for (let k = -reach; k <= reach; k++) {
      const d2 = (k * k + j * j) / (ROUND_STEPS * ROUND_STEPS);
      if (d2 < ROUND_REACH * ROUND_REACH) at.push([j, k, d2]);
    }
  }
  return { reach, j: Int32Array.from(at, (a) => a[0]), k: Int32Array.from(at, (a) => a[1]), w: Float64Array.from(at, (a) => 1 / ((a[2] + 1e-4) * (a[2] + 1e-4))), d2: Float64Array.from(at, (a) => a[2]) };
})();

function makeRoundField(rock: Uint8Array, width: number, height: number, strength: RoundStrength, still: Uint8Array): RoundField | null {
  const stays = (x: number, y: number): boolean => x < 0 || y < 0 || x >= width || y >= height || still[y * width + x] !== 0;
  const outline = outlineOf(rock, width, height, strength);
  const { px, pz, vx, vz, pins } = outline;
  const sx = new Float64Array(px.length);
  const sz = new Float64Array(px.length);
  for (let i = 0; i < px.length; i++) {
    const p = { x: px[i] as number, z: pz[i] as number };
    let hold = 1;
    for (const [qx, qz] of pins) hold = Math.min(hold, ease(Math.hypot(qx - p.x, qz - p.z) / ROUND_PIN_REACH));
    const tx = Math.floor(p.x);
    const ty = Math.floor(p.z);
    for (let j = ty - 1; j <= ty + 1; j++) {
      for (let q = tx - 1; q <= tx + 1; q++) {
        if (!stays(q, j)) continue;
        const d = Math.hypot(Math.max(q - p.x, 0, p.x - q - 1), Math.max(j - p.z, 0, p.z - j - 1));
        hold = Math.min(hold, ease(d / ROUND_PIN_REACH));
      }
    }
    sx[i] = (vx[i] as number) * hold;
    sz[i] = (vz[i] as number) * hold;
  }

  const cols = width * ROUND_STEPS + 1;
  const rows = height * ROUND_STEPS + 1;
  // What moved since the last field of this same outline: in play one building's tiles, and only the nodes round them are redone.
  const had = LAST !== null && LAST.outline === outline ? LAST : null;
  let j0 = 0;
  let j1 = rows - 1;
  let k0 = 0;
  let k1 = cols - 1;
  if (had !== null) {
    [j0, j1, k0, k1] = [Infinity, -Infinity, Infinity, -Infinity];
    const take = (ja: number, jb: number, ka: number, kb: number): void => {
      j0 = Math.min(j0, ja);
      j1 = Math.max(j1, jb);
      k0 = Math.min(k0, ka);
      k1 = Math.max(k1, kb);
    };
    for (let t = 0; t < still.length; t++) {
      if (still[t] === had.still[t]) continue;
      const k = (t % width) * ROUND_STEPS;
      const j = Math.floor(t / width) * ROUND_STEPS;
      take(j, j + ROUND_STEPS, k, k + ROUND_STEPS);
    }
    for (let i = 0; i < px.length; i++) {
      if (sx[i] === had.sx[i] && sz[i] === had.sz[i]) continue;
      const k = (px[i] as number) * ROUND_STEPS;
      const j = (pz[i] as number) * ROUND_STEPS;
      take(j, j, k, k);
    }
    // A point reaches `reach` nodes, and each of the two softening passes one more.
    const grow = KERNEL.reach + 2;
    j0 = Math.max(0, j0 - grow);
    j1 = Math.min(rows - 1, j1 + grow);
    k0 = Math.max(0, k0 - grow);
    k1 = Math.min(cols - 1, k1 + grow);
  }
  const dx = had === null ? new Float32Array(cols * rows) : had.dx.slice();
  const dz = had === null ? new Float32Array(cols * rows) : had.dz.slice();
  if (j0 <= j1) spreadShifts(outline, sx, sz, still, width, cols, rows, dx, dz, j0, j1, k0, k1, strength === 'swept');
  // A tile is live when a node of its square moves, its border's nodes included. Only a tile that touches the redone box can change.
  const live = had === null ? new Uint8Array(width * height) : had.live.slice();
  for (let y = Math.max(0, Math.ceil(j0 / ROUND_STEPS) - 1); y <= Math.min(height - 1, Math.floor(j1 / ROUND_STEPS)); y++) {
    for (let x = Math.max(0, Math.ceil(k0 / ROUND_STEPS) - 1); x <= Math.min(width - 1, Math.floor(k1 / ROUND_STEPS)); x++) {
      let moves = 0;
      for (let j = y * ROUND_STEPS; j <= (y + 1) * ROUND_STEPS && moves === 0; j++) {
        for (let k = x * ROUND_STEPS; k <= (x + 1) * ROUND_STEPS; k++) {
          if (Math.abs(dx[j * cols + k] as number) + Math.abs(dz[j * cols + k] as number) < 1e-6) continue;
          moves = 1;
          break;
        }
      }
      live[y * width + x] = moves;
    }
  }
  // What was worked out for a tile on the last field holds on this one, away from the nodes redone (GH-3389).
  const bare: RoundBareTiles = { mask: had === null ? null : had.bare.mask, tiles: new Map() };
  if (had !== null) {
    // The box redone is wider than what came out different.
    let [ja, jb, ka, kb] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let j = j0; j <= j1; j++) {
      for (let k = k0; k <= k1; k++) {
        const n = j * cols + k;
        if (dx[n] === had.dx[n] && dz[n] === had.dz[n]) continue;
        ja = Math.min(ja, j);
        jb = Math.max(jb, j);
        ka = Math.min(ka, k);
        kb = Math.max(kb, k);
      }
    }
    const m = ROUND_BARE_MARGIN * ROUND_STEPS;
    for (const [t, state] of had.bare.tiles) {
      const k = (t % width) * ROUND_STEPS;
      const j = Math.floor(t / width) * ROUND_STEPS;
      if (k + ROUND_STEPS < ka - m || k > kb + m || j + ROUND_STEPS < ja - m || j > jb + m) bare.tiles.set(t, state);
    }
  }
  LAST = { outline, still: still.slice(), sx, sz, dx, dz, live, bare };
  return live.includes(1) ? { width, height, dx, dz, live, swept: strength === 'swept', bare } : null;
}

/** Which points of each cut tile the rock has moved off (`cliff-bend.ts` `bareStates`), and the cut they were read for. */
export interface RoundBareTiles {
  mask: Uint8Array | null;
  readonly tiles: Map<number, Uint8Array | null>;
}
/** A tile's points are undone (`roundFrom`) from at most a tile away: past this many tiles from a redone node nothing of it moved. */
const ROUND_BARE_MARGIN = 2;

/** A field worked out, and what it was worked out from. */
interface RoundWork {
  readonly outline: RoundOutline;
  readonly still: Uint8Array;
  readonly sx: Float64Array;
  readonly sz: Float64Array;
  readonly dx: Float32Array;
  readonly dz: Float32Array;
  readonly live: Uint8Array;
  readonly bare: RoundBareTiles;
}

/** The field the next one starts from. */
let LAST: RoundWork | null = null;

/** Forget the kept fields and the kept outline (`forgetLandWork`, cliff.ts). They are worked out again when asked for. */
export function forgetRoundWork(): void {
  MADE.length = 0;
  OUTLINE = null;
  LAST = null;
}

/**
 * From the outline to the nodes round it: the nearest points' shifts, faded out over `ROUND_REACH`. Writes the nodes
 * `j0..j1`, `k0..k1` of `dx` and `dz`, each the number a pass over the whole map gives it.
 */
function spreadShifts(outline: RoundOutline, sx: Float64Array, sz: Float64Array, still: Uint8Array, width: number, cols: number, rows: number, dx: Float32Array, dz: Float32Array, j0: number, j1: number, k0: number, k1: number, swept: boolean): void {
  const { px, pz, pins } = outline;
  // The softening reads one node round it, twice: work on a box two nodes wider.
  const ja = Math.max(0, j0 - 2);
  const jb = Math.min(rows - 1, j1 + 2);
  const ka = Math.max(0, k0 - 2);
  const kb = Math.min(cols - 1, k1 + 2);
  const wide = kb - ka + 1;
  const size = wide * (jb - ja + 1);
  const at = (j: number, k: number): number => (j - ja) * wide + k - ka;
  const best = new Float64Array(size).fill(Infinity);
  const weight = new Float64Array(size);
  const ax = new Float64Array(size);
  const az = new Float64Array(size);
  const { reach } = KERNEL;
  for (let i = 0; i < px.length; i++) {
    // An outline point is a node: a whole number of steps.
    const gx = (px[i] as number) * ROUND_STEPS;
    const gz = (pz[i] as number) * ROUND_STEPS;
    if (gx < ka - reach || gx > kb + reach || gz < ja - reach || gz > jb + reach) continue;
    const mx = sx[i] as number;
    const mz = sz[i] as number;
    for (let q = 0; q < KERNEL.w.length; q++) {
      const j = gz + (KERNEL.j[q] as number);
      const k = gx + (KERNEL.k[q] as number);
      if (j < ja || k < ka || j > jb || k > kb) continue;
      const node = (j - ja) * wide + k - ka;
      const w = KERNEL.w[q] as number;
      weight[node] = (weight[node] as number) + w;
      ax[node] = (ax[node] as number) + w * mx;
      az[node] = (az[node] as number) + w * mz;
      const d2 = KERNEL.d2[q] as number;
      if (d2 < (best[node] as number)) best[node] = d2;
    }
  }
  for (let node = 0; node < size; node++) {
    const w = weight[node] as number;
    if (w === 0) continue;
    // Straight, not eased (`swept` corners move more, and a fade that starts at once folded their tips, so there it starts slowly): an eased fade is half as steep again in its middle, and squeezed the ledges there.
    const far = Math.sqrt(best[node] as number) / ROUND_REACH;
    const fade = (1 - (swept ? far * far : far)) / w;
    ax[node] = (ax[node] as number) * fade;
    az[node] = (az[node] as number) * fade;
  }
  // A right angle bent into an arc closes up at its tip, a node wide. One pass over the nodes beside each other opens it, so
  // no spot is folded and `roundFrom` always has an answer. The pins stay where they are.
  const soften = (from: Float64Array): Float32Array => {
    const to = new Float32Array(size);
    for (let j = Math.max(1, ja + 1); j <= Math.min(rows - 2, jb - 1); j++) {
      for (let k = Math.max(1, ka + 1); k <= Math.min(cols - 2, kb - 1); k++) {
        const n = at(j, k);
        const a = n - wide;
        const b = n + wide;
        const above = (from[a - 1] as number) + 2 * (from[a] as number) + (from[a + 1] as number);
        const here = (from[n - 1] as number) + 2 * (from[n] as number) + (from[n + 1] as number);
        const below = (from[b - 1] as number) + 2 * (from[b] as number) + (from[b + 1] as number);
        to[n] = (above + 2 * here + below) / 16;
      }
    }
    for (const [x, z] of pins) {
      const j = z * ROUND_STEPS;
      const k = x * ROUND_STEPS;
      if (j >= ja && j <= jb && k >= ka && k <= kb) to[at(j, k)] = 0;
    }
    for (let ty = Math.max(0, Math.ceil(ja / ROUND_STEPS) - 1); ty <= Math.min((rows - 1) / ROUND_STEPS - 1, Math.floor(jb / ROUND_STEPS)); ty++) {
      for (let tx = Math.max(0, Math.ceil(ka / ROUND_STEPS) - 1); tx <= Math.min(width - 1, Math.floor(kb / ROUND_STEPS)); tx++) {
        if (still[ty * width + tx] === 0) continue;
        const from0 = Math.max(ka, tx * ROUND_STEPS);
        const to0 = Math.min(kb, (tx + 1) * ROUND_STEPS);
        for (let j = Math.max(ja, ty * ROUND_STEPS); j <= Math.min(jb, (ty + 1) * ROUND_STEPS); j++) to.fill(0, at(j, from0), at(j, to0) + 1);
      }
    }
    return to;
  };
  // The pass blunts the arcs' own tips a little. What the outline lost is asked for once more on top, and passed again.
  for (const [from, out, want] of [[ax, dx, sx], [az, dz, sz]] as const) {
    const once = soften(from);
    for (let i = 0; i < px.length; i++) {
      const k = (px[i] as number) * ROUND_STEPS;
      const j = (pz[i] as number) * ROUND_STEPS;
      if (j < ja || j > jb || k < ka || k > kb) continue;
      const n = at(j, k);
      from[n] = (want[i] as number) + ((want[i] as number) - (once[n] as number));
    }
    const twice = soften(from);
    for (let j = j0; j <= j1; j++) out.set(twice.subarray(at(j, k0), at(j, k1) + 1), j * cols + k0);
  }
}

/** `D` at `(x, z)`: between the four nodes round it. Off the map it is the border's, which is nothing. */
export function roundShift(f: RoundField, x: number, z: number): [number, number] {
  readShift(f, x, z);
  return [SHIFT[0] as number, SHIFT[1] as number];
}

/** What `readShift` read last. A fallen building asks tens of thousands of times, and an array for each was the most of it (GH-3389). */
export const SHIFT = new Float64Array(2);

/** `roundShift` into `SHIFT`. */
export function readShift(f: RoundField, x: number, z: number): void {
  const cols = f.width * ROUND_STEPS + 1;
  const gx = Math.min(f.width * ROUND_STEPS, Math.max(0, x * ROUND_STEPS));
  const gz = Math.min(f.height * ROUND_STEPS, Math.max(0, z * ROUND_STEPS));
  const i = Math.min(f.width * ROUND_STEPS - 1, Math.floor(gx));
  const j = Math.min(f.height * ROUND_STEPS - 1, Math.floor(gz));
  const u = gx - i;
  const v = gz - j;
  const n = j * cols + i;
  const { dx, dz } = f;
  SHIFT[0] = ((dx[n] as number) * (1 - u) + (dx[n + 1] as number) * u) * (1 - v) + ((dx[n + cols] as number) * (1 - u) + (dx[n + cols + 1] as number) * u) * v;
  SHIFT[1] = ((dz[n] as number) * (1 - u) + (dz[n + 1] as number) * u) * (1 - v) + ((dz[n + cols] as number) * (1 - u) + (dz[n + cols + 1] as number) * u) * v;
}

/** Where the rock at `(x, z)` is drawn. */
export function roundTo(f: RoundField, x: number, z: number): [number, number] {
  const [dx, dz] = roundShift(f, x, z);
  return [x + dx, z + dz];
}

/** The rock drawn at `(x, z)`: `roundTo` undone, by Newton's steps with the field's own slope. */
export function roundFrom(f: RoundField, x: number, z: number): [number, number] {
  readShift(f, x, z);
  const fx = SHIFT[0] as number;
  const fz = SHIFT[1] as number;
  if (fx === 0 && fz === 0) return [x, z];
  let qx = x - fx;
  let qz = z - fz;
  const e = 0.25 / ROUND_STEPS;
  for (let k = 0; k < 32; k++) {
    readShift(f, qx, qz);
    const dx = SHIFT[0] as number;
    const dz = SHIFT[1] as number;
    const ex = x - dx - qx;
    const ez = z - dz - qz;
    if (Math.abs(ex) + Math.abs(ez) < 1e-7) break;
    readShift(f, qx + e, qz);
    const xa = SHIFT[0] as number;
    const za = SHIFT[1] as number;
    readShift(f, qx, qz + e);
    const xb = SHIFT[0] as number;
    const zb = SHIFT[1] as number;
    const a = 1 + (xa - dx) / e;
    const b = (xb - dx) / e;
    const c = (za - dz) / e;
    const d = 1 + (zb - dz) / e;
    const det = a * d - b * c;
    // Late steps are halved, so two nodes' slopes cannot pass one point back and forth for ever.
    const s = (k < 8 ? 1 : 0.5) / Math.max(det, 0.15);
    qx += (d * ex - b * ez) * s;
    qz += (a * ez - c * ex) * s;
  }
  return [qx, qz];
}
