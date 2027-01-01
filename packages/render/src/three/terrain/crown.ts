/**
 * Crown summits: a tell's small `^` crown draws as a raised, smooth ROCK
 * summit instead of a flat terraced pad. Presentation only -- the sim's
 * elevation, `blocked` mask and sight are untouched. The lift lives in a
 * renderer-side copy of the levels, and the crown tiles leave the DRAW mask
 * only, so the ground builds them as a Catmull-Rom dome rather than a terrace.
 * That they still read as rock is `tileSurface`'s, `groundTone`'s and
 * `buildScatter`'s symbol keying (#635).
 *
 * **Why lift exactly 2.** The sim treats every `^` tile as `BLOCK_RISE` = 2
 * levels above its own ground for sight (`sim.ts`'s `losRay`). Mirrored over
 * every crown-crossing ray within 12 tiles on Milh Flats (3,930 rays) and Tel
 * Marum (5,876), and cross-checked ray for ray against the real `losRay`:
 * today's flat pad looks open on 73.9 % / 80.7 % of rays the sim blocks; a
 * lift of 1 on 1.6 % / 6.2 %; a lift of 2 on 0 / 0; a lift of 3 makes 10.6 %
 * of Tel Marum's rays look hidden while the sim sees straight through them.
 * At 2, at tile resolution, what the player sees is what blocks sight.
 * (`_coord/crown-summit/proposal.md`; `packages/app/src/crown-summit.test.ts`
 * pins the lift to `BLOCK_RISE`.)
 *
 * **What counts as a crown: a SUMMIT, not just a small cluster.** A
 * 4-connected `^` cluster of at most `CROWN_MAX_TILES` tiles whose every
 * 8-neighbour is open ground (blocked 0 in the sim) at or below the cluster's
 * LOWEST level. Size alone is not enough: of the 61 shipped clusters of 12
 * tiles or fewer, 41 are broken ridge segments (`qarn_hadid_3`), bits of
 * escarpment (`umm_zeitoun` 1-3), lone rocks in a wadi bed (`wadi_tarfan`)
 * or fortified hilltops -- a crown beside a shanty, a pump house or a
 * compound wall, whose building would sit at the dome's foot. Every one
 * touches another blocked tile or sits below a neighbour. The 20 that pass
 * are the bare crowns (`packages/app/src/crown-summit.test.ts`, against an
 * independent count).
 */
import { DECOR_RIDGE } from './shared';
import type { RoundStrength } from './cliff-round';
import type { HumpJoins, RidgeHumps } from './types';

/** Levels a crown's DRAWN height is raised by: the sim's `BLOCK_RISE`. */
export const CROWN_LIFT_LEVELS = 2;
/** A `^` cluster this small or smaller may be a crown; a longer run is a
 *  ridge WALL (Tel Marum, Qarn Hadid) and stays a cliff. */
export const CROWN_MAX_TILES = 12;

/**
 * 1 on every tile of every crown, 0 elsewhere. `blocked` is the SIM's mask
 * (a crown must touch no other blocked tile) and `levels` the RAW elevation
 * grid, `null` for a flat map.
 */
export function crownMask(
  decor: Uint8Array,
  blocked: Uint8Array,
  levels: Uint8Array | null,
  width: number,
  height: number
): Uint8Array {
  const mask = new Uint8Array(decor.length);
  const seen = new Uint8Array(decor.length);
  const level = (t: number): number => (levels ? (levels[t] as number) : 0);
  const stack: number[] = [];
  const cluster: number[] = [];
  for (let i = 0; i < decor.length; i++) {
    if (decor[i] !== DECOR_RIDGE || seen[i]) continue;
    stack.length = 0;
    cluster.length = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length > 0) {
      const j = stack.pop() as number;
      cluster.push(j);
      const x = j % width;
      const y = (j - x) / width;
      if (x > 0) visit(j - 1);
      if (x < width - 1) visit(j + 1);
      if (y > 0) visit(j - width);
      if (y < height - 1) visit(j + width);
    }
    if (cluster.length <= CROWN_MAX_TILES && isSummit(cluster)) for (const j of cluster) mask[j] = 1;
  }
  return mask;

  function visit(k: number): void {
    if (decor[k] === DECOR_RIDGE && !seen[k]) {
      seen[k] = 1;
      stack.push(k);
    }
  }

  function isSummit(tiles: readonly number[]): boolean {
    let top = Infinity;
    for (const t of tiles) top = Math.min(top, level(t));
    for (const t of tiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (decor[n] === DECOR_RIDGE && tiles.includes(n)) continue;
          if (blocked[n] !== 0) return false; // another ridge, a building, a hall
          if (level(n) > top) return false; // something around it stands higher
        }
      }
    }
    return true;
  }
}

/**
 * GH-3187: the least a hump's summit stands over the higher ground beside it, in levels. A ridge a level over its
 * neighbours would stand 3 levels (2.3 m) with the crown's lift alone, no taller than a tank: at 5.3 its crest, which sags
 * by up to 26% along its run (`surface.ts` `HUMP_SAG`), stands 3.0 to 4.1 m. Drawing only: the sim's grid and its sight
 * are untouched, and they see such a ridge 2 levels over its own ground (lower than this draws it).
 */
export const HUMP_LEAST_LEVELS = 5.3;

/** What `ridgeHumps` finds: the humps themselves (`TerrainInput.humps`) and, for each hump tile, the level of the LOWER
 *  ground beside it, which the drawn elevation holds there (`lowerHumps`). */
export interface RidgeHumpsFound {
  readonly humps: RidgeHumps;
  readonly beside: Uint8Array;
  readonly count: number;
}

/**
 * GH-3187: the map's RIBS, drawn as humps. A rib is a `^` tile whose two neighbours across it (north and south, or west and
 * east) both lie a level or more lower and are not rock themselves: a ridge one tile wide, standing on open ground.
 * `crownMask` leaves such a ridge out on two counts (its run is longer than `CROWN_MAX_TILES`: tel_marum_2's are 3 to 48
 * tiles; and it may touch other blocked rock, where it meets a wide cliff), and cut into blocks it read as a palisade
 * (run 13). A tile `crown` already marks stays a crown.
 *
 * NOT a rib: a one-tile spine on top of a wider plateau, with `^` on both sides (tel_marum_3's row 17). A hump stands on
 * the ground beside it and comes down to that ground along its foot (`surface.ts`); a spine has rock beside it and no
 * ground to come down to, so it stays cut rock, a step on the plateau.
 *
 * A thin tile the rule leaves out, touching a rib by a side or a corner, goes on as a hump with it (GH-3389).
 *
 * The summit is the tile's own level and the crown's lift, `CROWN_LIFT_LEVELS`, or `HUMP_LEAST_LEVELS` over the higher of
 * the two neighbours where that is more. It is a float and is not clamped to 9: a ridge at level 9 stood no higher than
 * its own terrace under the crown's clamp (the 2.3 m humps of run 14).
 *
 * `levels` is the RAW grid. Null when the map has no rib (and for a flat map).
 */
export function ridgeHumps(crown: Uint8Array | null, decor: Uint8Array, levels: Uint8Array | null, width: number, height: number): RidgeHumpsFound | null {
  if (levels === null) return null;
  const mask = new Uint8Array(decor.length);
  const top = new Float32Array(decor.length);
  const beside = new Uint8Array(decor.length);
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if (decor[t] !== DECOR_RIDGE || (crown !== null && crown[t] !== 0)) continue;
      const own = levels[t] as number;
      // The two neighbours across, when both lie a level or more lower: [the higher, the lower], else null.
      const across = (ax: number, ay: number, bx: number, by: number): readonly [number, number] | null => {
        if (ax < 0 || ay < 0 || bx >= width || by >= height) return null;
        if (decor[ay * width + ax] === DECOR_RIDGE || decor[by * width + bx] === DECOR_RIDGE) return null;
        const a = levels[ay * width + ax] as number;
        const b = levels[by * width + bx] as number;
        return own - a >= 1 && own - b >= 1 ? [Math.max(a, b), Math.min(a, b)] : null;
      };
      const ns = across(x, y - 1, x, y + 1);
      const we = across(x - 1, y, x + 1, y);
      if (ns === null && we === null) continue;
      const higher = Math.max(ns !== null ? ns[0] : -Infinity, we !== null ? we[0] : -Infinity);
      const lower = Math.min(ns !== null ? ns[1] : Infinity, we !== null ? we[1] : Infinity);
      mask[t] = 1;
      top[t] = Math.max(own + CROWN_LIFT_LEVELS, higher + HUMP_LEAST_LEVELS);
      beside[t] = lower;
      count++;
    }
  }
  if (count === 0) return null;
  // GH-3389: a thin line of rock is one thing. Where a rib turns, or one side of it lies level with it, the rule above says no,
  // and the line broke there into humps and square blocks (qarn_hadid_3's ring). Such a tile goes on with the humps beside it.
  const near = (t: number, visit: (n: number) => void): void => {
    const x = t % width;
    const y = (t - x) / width;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if ((i !== 0 || j !== 0) && x + i >= 0 && y + j >= 0 && x + i < width && y + j < height) visit((y + j) * width + x + i);
  };
  const line: number[] = [];
  for (let t = 0; t < decor.length; t++) if (mask[t] !== 0) line.push(t);
  while (line.length > 0) {
    near(line.pop() as number, (t) => {
      if (mask[t] !== 0 || (crown !== null && crown[t] !== 0) || !thinRidge(decor, t, width, height)) return;
      const own = levels[t] as number;
      let higher = 0;
      let lower = own;
      const x = t % width;
      near(t, (n) => {
        if ((n % width !== x && Math.floor(n / width) !== Math.floor(t / width)) || decor[n] === DECOR_RIDGE) return;
        higher = Math.max(higher, levels[n] as number);
        lower = Math.min(lower, levels[n] as number);
      });
      mask[t] = 1;
      top[t] = Math.max(own + CROWN_LIFT_LEVELS, higher + HUMP_LEAST_LEVELS);
      beside[t] = lower;
      count++;
      line.push(t);
    });
  }
  // Rock that is not a hump: a wall to a hump's flank (`surface.ts` `humpShare`).
  const rock = new Uint8Array(decor.length);
  for (let t = 0; t < decor.length; t++) rock[t] = decor[t] === DECOR_RIDGE && mask[t] === 0 ? 1 : 0;
  const joins = humpJoins(mask, crown, decor, levels, width, height);
  return { humps: { mask, top, rock, ...(joins !== null ? { joins } : {}) }, beside, count };
}

/** A `^` tile inside the map's rim that is part of no two-by-two of rock: a line one tile wide passes through it. */
function thinRidge(decor: Uint8Array, t: number, width: number, height: number): boolean {
  const x = t % width;
  const y = (t - x) / width;
  if (decor[t] !== DECOR_RIDGE || x === 0 || y === 0 || x === width - 1 || y === height - 1) return false;
  for (const j of [-width, width]) for (const i of [-1, 1]) if (decor[t + i] === DECOR_RIDGE && decor[t + j] === DECOR_RIDGE && decor[t + i + j] === DECOR_RIDGE) return false;
  return true;
}

/** Where a hump touches a hump or cut rock at a corner alone (`HumpJoins`). A smooth summit is not joined: it touches no rock. */
function humpJoins(mask: Uint8Array, crown: Uint8Array | null, decor: Uint8Array, levels: Uint8Array, width: number, height: number): HumpJoins | null {
  const corner = new Uint8Array((width + 1) * (height + 1));
  const under = new Uint8Array(corner.length);
  let any = false;
  const rock = (t: number): boolean => decor[t] === DECOR_RIDGE && (crown === null || crown[t] === 0);
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const nw = (y - 1) * width + x - 1;
      const [ne, sw, se] = [nw + 1, nw + width, nw + width + 1];
      const falling = rock(nw) && rock(se) && decor[ne] !== DECOR_RIDGE && decor[sw] !== DECOR_RIDGE;
      const rising = rock(ne) && rock(sw) && decor[nw] !== DECOR_RIDGE && decor[se] !== DECOR_RIDGE;
      if (!falling && !rising) continue;
      const [a, b] = falling ? [nw, se] : [ne, sw];
      if (mask[a] === 0 && mask[b] === 0) continue;
      const c = y * (width + 1) + x;
      corner[c] = falling ? 1 : 2;
      if (mask[a] === 0) under[c] = levels[a] as number;
      else if (mask[b] === 0) under[c] = levels[b] as number;
      any = true;
    }
  }
  return any ? { corner, under } : null;
}

/**
 * Copy of `levels` with every hump tile at the level of the lower ground beside it. The drawn surface fills a hump's tile
 * from the open ground round it whatever this holds (`surface.ts`); what reads the integer there is the cut cliff, which
 * decides from it that a standing block beside a hump has a face to draw down to that ground.
 */
export function lowerHumps(levels: Uint8Array, found: RidgeHumpsFound): Uint8Array {
  const out = new Uint8Array(levels);
  for (let i = 0; i < out.length; i++) if (found.humps.mask[i] !== 0) out[i] = found.beside[i] as number;
  return out;
}

/** What a map that cuts its cliffs draws its ribs from: the humps, and the levels and the draw mask the terrain builds on. */
export interface DrawnRidges {
  /** Null on a map that has no rib and only stands its rock (`standRock`). */
  readonly humps: RidgeHumps | null;
  /** `lowerHumps` of the elevation asked with, and `standRock` of that where the map asks for it. */
  readonly levels: Uint8Array;
  readonly count: number;
}

/**
 * GH-3389: how far a map's rock is drawn over its own ground where its block says so (`land.level_rock: "stands"`), in levels.
 *
 * The cut needs a drop (`cliffContext`). A band of rock that runs along a contour has none: it lies level with the ground on
 * both sides, and was drawn as a flat slab, while the bands that cross the slope beside it were cut cliffs (long_crest: 178 of
 * its 310 rock tiles). All of the map's rock is raised and not those bands alone: raised alone, they stood a step over the cut
 * rock they run into.
 *
 * One level, 0.77 m, the height of the cut rock on the slope. The sim sees every blocked tile two levels over its own ground
 * (`BLOCK_RISE`), so what is drawn stays under what blocks sight and hides nothing the sim can see.
 */
export const LEVEL_ROCK_RISE = 1;

/** Copy of `levels` with every `^` tile `LEVEL_ROCK_RISE` higher, but a crown (it has its own lift) and a hump. At most 9. */
export function standRock(levels: Uint8Array, decor: Uint8Array, crown: Uint8Array | null, humps: RidgeHumps | null): Uint8Array {
  const out = new Uint8Array(levels);
  for (let i = 0; i < out.length; i++) {
    if (decor[i] !== DECOR_RIDGE || (crown !== null && crown[i] !== 0) || (humps !== null && humps.mask[i] !== 0)) continue;
    out[i] = Math.min(9, (out[i] as number) + LEVEL_ROCK_RISE);
  }
  return out;
}

const DRAWN_RIDGES = new WeakMap<Uint8Array, { decor: Uint8Array; bend: RoundStrength | undefined; stands: boolean; summits: Uint8Array | null; drawn: DrawnRidges | null }>();

function sameMask(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * GH-3187: the ONE place that decides whether a map draws humps, for the renderer's own surface (what a mark stands on) and
 * for the terrain build alike. `cliffs` is `TerrainTones.cliffs`: only a map that cuts its cliffs into blocks (`land.cliffs`)
 * has them, so every other map is untouched. `elevation` is the grid the terrain builds on, crown lift included (a rib never
 * stands beside a crown: every neighbour of a crown is open ground). `stands` is `TerrainTones.levelRockStands`
 * (`standRock`). Null where the map has no hump and does not stand its rock.
 *
 * `summits` is the map's crown summits (`crownMask`) whether they are DRAWN or not: with the `crown` debug layer hidden a
 * summit is today's terraced pad, never a hump.
 *
 * Remembered against `elevation`: the same grid, decor and summits give back the SAME object, so a rebuild's levels are the
 * last build's by reference and a collapse still splices (`changedTerrainTiles`).
 */
export function drawnRidges(cliffs: boolean, decor: Uint8Array | null, elevation: Uint8Array | null, summits: Uint8Array | null, width: number, height: number, bend?: RoundStrength, stands = false): DrawnRidges | null {
  if (!cliffs || decor === null || elevation === null) return null;
  const held = DRAWN_RIDGES.get(elevation);
  if (held !== undefined && held.decor === decor && held.bend === bend && held.stands === stands && sameMask(held.summits, summits)) return held.drawn;
  const found = ridgeHumps(summits, decor, elevation, width, height);
  const humps = found === null ? null : bend === undefined ? found.humps : { ...found.humps, bend };
  const lowered = found === null ? elevation : lowerHumps(elevation, found);
  // The ribs are found first, on the map's own levels: a band two tiles wide, raised, would read as a run of them.
  const drawn = found === null && !stands ? null : { humps, levels: stands ? standRock(lowered, decor, summits, humps) : lowered, count: found?.count ?? 0 };
  DRAWN_RIDGES.set(elevation, { decor, bend, stands, summits: summits === null ? null : Uint8Array.from(summits), drawn });
  return drawn;
}

/** Copy of `levels` (all 0 when `null`) with every crown tile raised by `lift`, clamped to 9. */
export function liftCrowns(levels: Uint8Array | null, crown: Uint8Array, lift: number = CROWN_LIFT_LEVELS): Uint8Array {
  const out = levels ? new Uint8Array(levels) : new Uint8Array(crown.length);
  for (let i = 0; i < out.length; i++) if (crown[i]) out[i] = Math.min(9, (out[i] as number) + lift);
  return out;
}

/** The mask the DRAWN surface terraces on, crown tiles cleared so a crown
 *  draws as a smooth summit. A copy: the sim's own mask is never written. */
export function unterraceCrowns(blocked: Uint8Array, crown: Uint8Array): Uint8Array {
  const out = new Uint8Array(blocked);
  for (let i = 0; i < out.length; i++) if (crown[i]) out[i] = 0;
  return out;
}

/** True when the mask marks no tile at all -- the renderer then leaves every
 *  input exactly as it was, so a map with no crown is untouched. */
export function crownIsEmpty(crown: Uint8Array): boolean {
  for (let i = 0; i < crown.length; i++) if (crown[i]) return false;
  return true;
}
