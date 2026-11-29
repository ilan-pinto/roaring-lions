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

/**
 * Stand the already-spawned bodies `ids` (one side's force, in spawn order) in the assembly layout facing `front`. Returns what each body was
 * given, index-aligned with `ids`. A body the template has no slot for takes the free spot; only if that finds nothing does it keep its spawn
 * position. Throws if the sim has ticked (`placeAtStart`).
 */
export function layOutForce(sim: Sim, ids: readonly number[], front: StartFront, reserved?: ReadonlySet<number>): StartPlacement[] {
  if (ids.length === 0) return [];
  // GH-1360 S4: `reserved` tiles (a versus room's camps and mode grounds, `versus-reserved.ts`) are closed to the layout, the slots AND the free
  // spot, by closing them in the sim's own masks for the duration of this call and putting every byte back before it returns.
  if (reserved !== undefined && reserved.size > 0) return withTilesClosed(sim, reserved, () => layOutForce(sim, ids, front));
  const st = sim.state;
  const skip = new Uint8Array(sim.capacity);
  for (const id of ids) skip[id] = 1;
  const placed = (o: StartPlacement): void => {
    if (skip[o.id] === 0) return;
    sim.placeAtStart(o.id, o.x, o.y, o.face);
    skip[o.id] = 0;
  };
  const faceFront = startFaceOf(front);
  // The tiles ground bodies stand on right now: every living ground body this call is not about to place (its own force's laid-out bodies, and the other
  // side's, which stand where they were spawned). `Sim.freeSpotNear` sees only bodies that have a footprint, and a foot team has none until S5c, so two foot
  // teams asking for a spot from the same crowded anchor would be handed the SAME tile; the walk below keeps them apart.
  const taken = (): Set<number> => {
    const out = new Set<number>();
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.alive[i] !== 1 || skip[i] !== 0 || sim.unitTypes[st.typeIdx[i]].isAir) continue;
      out.add((st.posY[i] >> 16) * sim.width + (st.posX[i] >> 16));
    }
    return out;
  };
  const freeSpot = (id: number, x: Fx, y: Fx, others: readonly StartPlacement[]): readonly [Fx, Fx] | null => {
    for (const o of others) placed(o);
    const typeIdx = st.typeIdx[id];
    const spot = sim.freeSpotNear(x, y, typeIdx, 0, START_FREE_SPOT_REACH, faceFront, skip);
    if (spot[0] === x && spot[1] === y) return null;
    const type = sim.unitTypes[typeIdx];
    if (type.isAir) return spot;
    const standing = taken();
    const w = sim.width;
    const h = sim.height;
    const tileOf = (p: Fx): number => p >> 16;
    if (!standing.has(tileOf(spot[1]) * w + tileOf(spot[0]))) return spot;
    // Walk Chebyshev rings out from the spot, row-major within a ring (the placer's own order): the first tile that is open on the body's own mask, has no
    // ground body on it, and that the free spot would hand back as it is (so it is clear of every hull).
    const mask = type.moveDomain === DOMAIN_VEHICLE ? sim.blockedVehicle : sim.blocked;
    const cx = tileOf(spot[0]);
    const cy = tileOf(spot[1]);
    for (let r = 1; r <= START_FREE_SPOT_REACH; r++) {
      for (let ty = cy - r; ty <= cy + r; ty++) {
        for (let tx = cx - r; tx <= cx + r; tx++) {
          if ((tx - cx < 0 ? cx - tx : tx - cx) !== r && (ty - cy < 0 ? cy - ty : ty - cy) !== r) continue;
          if (tx < 0 || ty < 0 || tx >= w || ty >= h || mask[ty * w + tx] !== 0 || standing.has(ty * w + tx)) continue;
          const px = ((tx << 16) + 32768) as Fx;
          const py = ((ty << 16) + 32768) as Fx;
          const back = sim.freeSpotNear(px, py, typeIdx, 0, 0, faceFront, skip);
          if (back[0] === px && back[1] === py) return [px, py];
        }
      }
    }
    return null;
  };
  const bodies: StartBody[] = ids.map((id) => {
    const t = sim.unitTypes[st.typeIdx[id]];
    const vehicle = !t.isAir && t.moveDomain === DOMAIN_VEHICLE;
    return { id, domain: vehicle ? 1 : 0, cls: t.fmClass, vehicle, air: t.isAir, x: st.posX[id], y: st.posY[id] };
  });
  const out = startLayout({ width: sim.width, height: sim.height, masks: [sim.blocked, sim.blockedVehicle], cover: sim.cover, front, bodies, freeSpot }, assemblyTemplate());
  for (const o of out) sim.placeAtStart(o.id, o.x, o.y, o.face);
  return out;
}

/** Run `body` with every tile of `tiles` closed in the sim's foot and wheeled masks (one array on a map with no boulders), then restore the masks byte for byte. */
function withTilesClosed<T>(sim: Sim, tiles: ReadonlySet<number>, body: () => T): T {
  const arrays = sim.blocked === sim.blockedVehicle ? [sim.blocked] : [sim.blocked, sim.blockedVehicle];
  const saved = arrays.map((a) => [...tiles].map((t) => a[t]));
  for (const a of arrays) for (const t of tiles) a[t] = 1;
  try {
    return body();
  } finally {
    arrays.forEach((a, k) => [...tiles].forEach((t, i) => { a[t] = saved[k][i]; }));
  }
}
