/**
 * GH-1360 S4: the sandbox and versus forces stand in the assembly layout (design 2026-11-15-unit-spacing-design.md, section 3.2), as a mission's
 * starting force does (`MissionRuntime.layStartingForce`, S3b). The tables (`sandbox-force.ts`, `versus-force.ts`) keep their membership and
 * their order, so entity ids, every per-entity RNG stream and the mesh roster do not change: the bodies are spawned at the table's offsets
 * exactly as before (`placeOnOpen`), then this moves them (`Sim.placeAtStart`: a position and a facing, nothing else) before the first tick.
 *
 * The free spot is `Sim.freeSpotNear` at the start reach with every body this call has not placed yet skipped (it still stands at its table
 * offset and must not block the spots handed out), and an answer equal to the request read as "no spot", as in the mission path.
 */
import { assemblyLayout } from '@lions/data';
import {
  DOMAIN_VEHICLE,
  START_FREE_SPOT_REACH,
  compileFormation,
  frontToward,
  startFaceOf,
  startLayout,
  type CompiledFormation,
  type Fx,
  type FormationJson,
  type Sim,
  type StartBody,
  type StartFront,
  type StartPlacement,
} from '@lions/sim';
import type { Point } from './sandbox-anchors';

/** What a foot team keeps clear of a hull, in tiles, beyond the hull's broad-phase radius: the census's default foot radius (0.45) and a margin. */
const FOOT_CLEARANCE = 0.6;

let compiled: CompiledFormation | undefined;
/** `data/layouts/assembly.json`, compiled once: a layout is never registered with a sim (`main.ts` compiles the same file for a mission). */
export function assemblyTemplate(): CompiledFormation {
  compiled ??= compileFormation(assemblyLayout as unknown as FormationJson);
  return compiled;
}

/** The front a force standing at `from` faces to look at `toward`: an axis, ties to x (`frontToward`, tile coordinates). */
export function frontOf(from: Point, toward: Point): StartFront {
  return frontToward(from[0], from[1], toward[0], toward[1]);
}

/** The unit vector a force facing `front` looks along (tile coordinates, y down). */
function forwardOf(front: StartFront): readonly [number, number] {
  if (front === 'N') return [0, -1];
  if (front === 'S') return [0, 1];
  if (front === 'W') return [-1, 0];
  return [1, 0];
}

/**
 * The Chebyshev ring walk's order WITHIN a ring, in the force's own frame: forward first, then to the left of its front. Row-major order (the placer's and
 * `Sim.snapOpenTile`'s) is not preserved by a half-turn, so a tie broken by it hands a force and its twin DIFFERENT tiles; a tie broken by (forward, lateral)
 * is, because a half-turn takes a front to the opposite front and keeps every body's forward and lateral coordinates (the review of PR 1893).
 */
function ringTiles(cx: number, cy: number, r: number, front: StartFront): [number, number][] {
  const [fxv, fyv] = forwardOf(front);
  const out: [number, number][] = [];
  for (let ty = cy - r; ty <= cy + r; ty++) {
    for (let tx = cx - r; tx <= cx + r; tx++) {
      if ((tx - cx < 0 ? cx - tx : tx - cx) !== r && (ty - cy < 0 ? cy - ty : ty - cy) !== r) continue;
      out.push([tx, ty]);
    }
  }
  const fwd = (t: readonly [number, number]): number => (t[0] - cx) * fxv + (t[1] - cy) * fyv;
  const lat = (t: readonly [number, number]): number => -(t[0] - cx) * fyv + (t[1] - cy) * fxv;
  return out.sort((a, b) => fwd(b) - fwd(a) || lat(a) - lat(b));
}

/**
 * Stand the already-spawned bodies `ids` (one side's force, in spawn order) in the assembly layout facing `front`. Returns what each body was
 * given, index-aligned with `ids`. A body the template has no slot for takes the free spot; only if that finds nothing does it keep its spawn
 * position. Throws if the sim has ticked (`placeAtStart`).
 *
 * `reserved` (tile indices, a versus room's camps and mode grounds, `versus-reserved.ts`) is ground no ground body may stand on. The sim's masks are
 * NEVER written (invariant 4): the layout runs on them as they are, and a ground body whose slot or free spot falls on a reserved tile is moved to the
 * nearest tile that is open on its own mask, not reserved, not stood on, and clear of every hull, by a ring walk in the force's own frame
 * (`ringTiles`), so a symmetric map hands the two ends exact half-turn twins.
 */
export function layOutForce(sim: Sim, ids: readonly number[], front: StartFront, reserved?: ReadonlySet<number>): StartPlacement[] {
  if (ids.length === 0) return [];
  const st = sim.state;
  const w = sim.width;
  const h = sim.height;
  const skip = new Uint8Array(sim.capacity);
  for (const id of ids) skip[id] = 1;
  const placed = (o: StartPlacement): void => {
    if (skip[o.id] === 0) return;
    sim.placeAtStart(o.id, o.x, o.y, o.face);
    skip[o.id] = 0;
  };
  const faceFront = startFaceOf(front);
  const tileOf = (p: Fx): number => p >> 16;
  const isReserved = (tx: number, ty: number): boolean => reserved !== undefined && reserved.has(ty * w + tx);
  // The tiles ground bodies stand on right now, bar the ones `except` names. `Sim.freeSpotNear` sees only bodies that have a footprint, and a foot team has
  // none until S5c, so two foot teams asking for a spot from the same crowded anchor would be handed the SAME tile; the walk below keeps them apart.
  const standing = (except: (i: number) => boolean): Set<number> => {
    const out = new Set<number>();
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.alive[i] !== 1 || except(i) || sim.unitTypes[st.typeIdx[i]].isAir) continue;
      out.add(tileOf(st.posY[i]) * w + tileOf(st.posX[i]));
    }
    return out;
  };
  /** The first tile on the ring walk from (cx, cy) that is open on `typeIdx`'s mask, free of `taken` and of the reserved ground, and that the free spot would hand back as it is. */
  const walk = (cx: number, cy: number, typeIdx: number, taken: ReadonlySet<number>, skipIds: Uint8Array): readonly [Fx, Fx] | null => {
    const type = sim.unitTypes[typeIdx];
    const mask = type.moveDomain === DOMAIN_VEHICLE ? sim.blockedVehicle : sim.blocked;
    // `Sim.freeSpotNear` treats a foot team as a point until S5c, so it will hand one a spot a hull's own body reaches over, and its hull-against-hull test
    // is only as tight as the census's (a pair 0.0200043 tile deep passed it). A candidate keeps every other body that is not a pair of foot teams (a hull's
    // broad-phase radius, or a foot team's `FOOT_CLEARANCE`) plus its own (the same) between its tile centre and that body's centre: a circle that holds the
    // capsule, so it can only be stricter.
    const hulls: [number, number, number][] = [];
    const own = type.sepHalfWid === 0 ? FOOT_CLEARANCE : type.sepBound / 65536;
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.alive[i] !== 1 || skipIds[i] !== 0) continue;
      const t = sim.unitTypes[st.typeIdx[i]];
      if (t.isAir || (t.sepHalfWid === 0 && type.sepHalfWid === 0)) continue;
      const reach = (t.sepHalfWid === 0 ? FOOT_CLEARANCE : t.sepBound / 65536) + own;
      hulls.push([st.posX[i] / 65536, st.posY[i] / 65536, reach * reach]);
    }
    for (let r = 1; r <= START_FREE_SPOT_REACH; r++) {
      for (const [tx, ty] of ringTiles(cx, cy, r, front)) {
        if (tx < 0 || ty < 0 || tx >= w || ty >= h || mask[ty * w + tx] !== 0 || taken.has(ty * w + tx) || isReserved(tx, ty)) continue;
        // Squares by multiplication, never `**`: this runs on every lockstep client, and `**` is only approximately specified.
        if (hulls.some(([hx, hy, reach2]) => { const dx = hx - tx - 0.5; const dy = hy - ty - 0.5; return dx * dx + dy * dy < reach2; })) continue;
        const px = ((tx << 16) + 32768) as Fx;
        const py = ((ty << 16) + 32768) as Fx;
        const back = sim.freeSpotNear(px, py, typeIdx, 0, 0, faceFront, skipIds);
        if (back[0] === px && back[1] === py) return [px, py];
      }
    }
    return null;
  };
  const freeSpot = (id: number, x: Fx, y: Fx, others: readonly StartPlacement[]): readonly [Fx, Fx] | null => {
    for (const o of others) placed(o);
    const typeIdx = st.typeIdx[id];
    const spot = sim.freeSpotNear(x, y, typeIdx, 0, START_FREE_SPOT_REACH, faceFront, skip);
    if (spot[0] === x && spot[1] === y) return null;
    if (sim.unitTypes[typeIdx].isAir) return spot;
    // Every living ground body this call is not about to place: its own force's laid-out bodies, and the other side's, which stand where they were spawned.
    const taken = standing((i) => skip[i] !== 0);
    if (!taken.has(tileOf(spot[1]) * w + tileOf(spot[0])) && !isReserved(tileOf(spot[0]), tileOf(spot[1]))) return spot;
    return walk(tileOf(spot[0]), tileOf(spot[1]), typeIdx, taken, skip);
  };
  const bodies: StartBody[] = ids.map((id) => {
    const t = sim.unitTypes[st.typeIdx[id]];
    const vehicle = !t.isAir && t.moveDomain === DOMAIN_VEHICLE;
    return { id, domain: vehicle ? 1 : 0, cls: t.fmClass, vehicle, air: t.isAir, x: st.posX[id], y: st.posY[id] };
  });
  const out = startLayout({ width: w, height: h, masks: [sim.blocked, sim.blockedVehicle], cover: sim.cover, front, bodies, freeSpot }, assemblyTemplate());
  for (const o of out) sim.placeAtStart(o.id, o.x, o.y, o.face);
  if (reserved === undefined || reserved.size === 0) return out;
  // A slot on reserved ground: the body moves to the nearest tile off it. In ids order, so a force and its twin move their bodies in the same order.
  const taken = standing(() => false);
  for (let k = 0; k < out.length; k++) {
    const o = out[k];
    const typeIdx = st.typeIdx[o.id];
    if (sim.unitTypes[typeIdx].isAir) continue;
    const tx = tileOf(o.x);
    const ty = tileOf(o.y);
    if (!isReserved(tx, ty)) continue;
    const mine = new Uint8Array(sim.capacity);
    mine[o.id] = 1;
    taken.delete(ty * w + tx);
    const spot = walk(tx, ty, typeIdx, taken, mine);
    if (spot === null) {
      taken.add(ty * w + tx);
      continue;
    }
    sim.placeAtStart(o.id, spot[0], spot[1], o.face);
    taken.add(tileOf(spot[1]) * w + tileOf(spot[0]));
    out[k] = { ...o, x: spot[0], y: spot[1] };
  }
  return out;
}
