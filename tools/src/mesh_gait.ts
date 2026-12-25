/**
 * Does a mesh unit's `move` clip actually WALK, or does it slide?
 *
 * Issue #145: `mortar_team` drew a Meshy asset whose rig had thirteen joints
 * and no leg bones at all, so `move` was a torso bob while the unit crossed
 * 1.30 m of ground per cycle. Nothing in the test suite could see that --
 * `validate:meshes` checks palette, silhouette and the role vocabulary, and
 * `mesh-unit.test.ts` checks the loader against a hand-authored fixture. Both
 * pass on a legless rig. This module is the missing instrument: it reads a
 * shipped `art/meshes/*.glb`, skins its `boot` mesh with its own animated
 * joints, and reports how far the boots actually travel in one `move` cycle.
 *
 * ## Why the `boot` role and not the root
 *
 * A root bob is exactly what a slide looks like from the root. The boots are
 * the only geometry whose motion the eye reads as a gait, and they are the
 * one role every infantry GLB in this tree carries.
 *
 * ## What "travel" means here, precisely
 *
 * Per vertex, over `SAMPLES` evenly spaced instants of the clip: the
 * per-axis range (max - min), taken as a vector, then its norm. Reported as
 * the MAX over the mesh's vertices (the leading foot) and the MEDIAN (the
 * whole mesh, so one stray vertex cannot carry a claim). The frame is the
 * model's own -- the renderer translates the root across the world, so a
 * walking foot moves BACKWARD in this frame during stance and forward during
 * swing, and one full gait cycle displaces it by the ground the unit covers.
 * That is why the target below is the ground distance itself and not some
 * fraction of it.
 *
 * No three.js here on purpose. `GLTFLoader` wants a DOM-ish environment and
 * `SkinnedMesh` skins on the GPU; this reads the bytes and does the four-
 * influence blend in TypeScript, which is both testable in `environment:
 * 'node'` and independent of the runtime it is meant to catch bugs in.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Sim ticks are 20 Hz and the clip is real time; both numbers below come
 *  from the shipped data rather than from this file. */
export const MESH_UNITS_PER_TILE = 3.0;

/** How many instants of the clip are sampled. Two per exported frame at the
 *  16-frame `move` length every team in this tree uses. */
export const SAMPLES = 40;

type Gltf = {
  nodes?: { name?: string; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; mesh?: number; skin?: number; extras?: Record<string, unknown> }[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number }[]; extras?: Record<string, unknown> }[];
  skins?: { joints: number[]; inverseBindMatrices?: number }[];
  animations?: { name?: string; channels: { sampler: number; target: { node?: number; path: string } }[]; samplers: { input: number; output: number; interpolation?: string }[] }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  materials?: unknown[];
  /** The baked skin of a Meshy-cut team: one embedded image (`mesh_figures.ts` reads its texels). */
  images?: { bufferView?: number; mimeType?: string }[];
  /** `pnpm gait:meshes` writes `rl_gait` onto the scene's own extras, and
   *  the renderer reads it from there (`parseGaitExtras`). Declared here so
   *  a node-side gate can read the SHIPPED declaration rather than a
   *  re-measurement of it -- the whole point of the declared-vs-measured
   *  check being that those two can disagree. */
  scene?: number;
  scenes?: { extras?: Record<string, unknown> }[];
};

export interface GlbFile {
  readonly json: Gltf;
  readonly bin: Uint8Array;
}

/** Least / greatest of a list, by a loop: `Math.min(...xs)` spreads every element onto the call stack, and a skinned
 *  figure's boots over 65 instants (81,000 values, the Meshy inf_squad, 9 Nov) overflow it with a RangeError. */
export function minOf(xs: ArrayLike<number>): number {
  let m = Infinity;
  for (let i = 0; i < xs.length; i++) if (xs[i] < m) m = xs[i];
  return m;
}
export function maxOf(xs: ArrayLike<number>): number {
  let m = -Infinity;
  for (let i = 0; i < xs.length; i++) if (xs[i] > m) m = xs[i];
  return m;
}

/** Splits a `.glb` into its JSON chunk and its binary chunk. */
export function readGlb(path: string): GlbFile {
  // Memoised per path and per process (GH-344): a file's clips and tests all
  // read the same bytes. Nothing mutates a `GlbFile`; a vitest worker
  // isolates modules per spec file, so a re-export is never seen stale.
  let hit = GLB_CACHE.get(path);
  if (!hit) { hit = readGlbUncached(path); GLB_CACHE.set(path, hit); }
  return hit;
}
const GLB_CACHE = new Map<string, GlbFile>();
const ACCESSOR_CACHE = new WeakMap<GlbFile, Map<number, { data: Float64Array; components: number; count: number }>>();

function readGlbUncached(path: string): GlbFile {
  const buf = readFileSync(path);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error(`${path}: not a GLB`);
  let off = 12;
  let json: Gltf | null = null;
  let bin: Uint8Array | null = null;
  while (off + 8 <= buf.byteLength) {
    const len = dv.getUint32(off, true);
    const kind = dv.getUint32(off + 4, true);
    const body = new Uint8Array(buf.buffer, buf.byteOffset + off + 8, len);
    if (kind === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)) as Gltf;
    else if (kind === 0x004e4942) bin = body;
    off += 8 + len + ((4 - (len % 4)) % 4);
  }
  if (!json || !bin) throw new Error(`${path}: missing JSON or BIN chunk`);
  return { json, bin };
}

const COMPONENT_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COUNT: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** One accessor, flattened to a `Float64Array` of `count * components`.
 *  Integer component types come back unnormalised, which is what joint
 *  indices want; weights in this tree are always FLOAT. */
export function readAccessor(glb: GlbFile, index: number): { data: Float64Array; components: number; count: number } {
  let per = ACCESSOR_CACHE.get(glb);
  if (!per) { per = new Map(); ACCESSOR_CACHE.set(glb, per); }
  let hit = per.get(index);
  if (!hit) { hit = readAccessorUncached(glb, index); per.set(index, hit); }
  return hit;
}

function readAccessorUncached(glb: GlbFile, index: number): { data: Float64Array; components: number; count: number } {
  const acc = glb.json.accessors?.[index];
  if (!acc) throw new Error(`accessor ${index} missing`);
  const comps = TYPE_COUNT[acc.type];
  const size = COMPONENT_SIZE[acc.componentType];
  const out = new Float64Array(acc.count * comps);
  if (acc.bufferView === undefined) return { data: out, components: comps, count: acc.count };
  const bv = glb.json.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`bufferView ${acc.bufferView} missing`);
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? size * comps;
  const dv = new DataView(glb.bin.buffer, glb.bin.byteOffset, glb.bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < comps; c++) {
      const at = base + i * stride + c * size;
      let v: number;
      switch (acc.componentType) {
        case 5126: v = dv.getFloat32(at, true); break;
        case 5125: v = dv.getUint32(at, true); break;
        case 5123: v = dv.getUint16(at, true); break;
        case 5122: v = dv.getInt16(at, true); break;
        case 5121: v = dv.getUint8(at); break;
        default: v = dv.getInt8(at); break;
      }
      out[i * comps + c] = v;
    }
  }
  return { data: out, components: comps, count: acc.count };
}

export type Mat4 = Float64Array;

/** Column-major, glTF's own convention, so a `matrix` array can be used raw. */
function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

function compose(t: number[], q: number[], s: number[]): Mat4 {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const m = new Float64Array(16);
  m[0] = (1 - (yy + zz)) * s[0]; m[1] = (xy + wz) * s[0]; m[2] = (xz - wy) * s[0];
  m[4] = (xy - wz) * s[1]; m[5] = (1 - (xx + zz)) * s[1]; m[6] = (yz + wx) * s[1];
  m[8] = (xz + wy) * s[2]; m[9] = (yz - wx) * s[2]; m[10] = (1 - (xx + yy)) * s[2];
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
  return m;
}

function slerp(a: number[], b: number[], t: number): number[] {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (d < 0) { bb = [-b[0], -b[1], -b[2], -b[3]]; d = -d; }
  if (d > 0.9995) {
    const o = [a[0] + (bb[0] - a[0]) * t, a[1] + (bb[1] - a[1]) * t, a[2] + (bb[2] - a[2]) * t, a[3] + (bb[3] - a[3]) * t];
    const n = Math.hypot(o[0], o[1], o[2], o[3]) || 1;
    return [o[0] / n, o[1] / n, o[2] / n, o[3] / n];
  }
  const th = Math.acos(d);
  const s0 = Math.sin((1 - t) * th) / Math.sin(th);
  const s1 = Math.sin(t * th) / Math.sin(th);
  return [a[0] * s0 + bb[0] * s1, a[1] * s0 + bb[1] * s1, a[2] * s0 + bb[2] * s1, a[3] * s0 + bb[3] * s1];
}

export interface Track {
  readonly times: Float64Array;
  readonly values: Float64Array;
  readonly components: number;
  readonly step: boolean;
}

/** Every animated node property of one clip, keyed `${node}:${path}`. */
export function readClip(glb: GlbFile, name: string): { tracks: Map<string, Track>; start: number; end: number } {
  const anim = glb.json.animations?.find((a) => a.name === name);
  if (!anim) throw new Error(`clip "${name}" not in file`);
  const tracks = new Map<string, Track>();
  let start = Infinity;
  let end = -Infinity;
  for (const ch of anim.channels) {
    if (ch.target.node === undefined) continue;
    const s = anim.samplers[ch.sampler];
    const input = readAccessor(glb, s.input);
    const output = readAccessor(glb, s.output);
    start = Math.min(start, input.data[0]);
    end = Math.max(end, input.data[input.count - 1]);
    tracks.set(`${ch.target.node}:${ch.target.path}`, {
      times: input.data,
      values: output.data,
      components: output.components,
      step: s.interpolation === 'STEP',
    });
  }
  return { tracks, start, end };
}

function sampleTrack(tr: Track, t: number): number[] {
  const n = tr.times.length;
  let i = 0;
  while (i < n - 1 && tr.times[i + 1] < t) i++;
  const j = Math.min(i + 1, n - 1);
  const t0 = tr.times[i];
  const t1 = tr.times[j];
  const u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
  const c = tr.components;
  const a: number[] = [];
  const b: number[] = [];
  for (let k = 0; k < c; k++) { a.push(tr.values[i * c + k]); b.push(tr.values[j * c + k]); }
  if (tr.step || u === 0) return a;
  if (c === 4) return slerp(a, b, u);
  return a.map((v, k) => v + (b[k] - v) * u);
}

/** World matrix per node at clip time `t`, resolved through the whole
 *  hierarchy (a joint's parent may itself be animated -- reading a joint's
 *  own channel alone is the classic way to under-report a limb). */
export function nodeWorlds(glb: GlbFile, tracks: Map<string, Track>, t: number): Mat4[] {
  const nodes = glb.json.nodes ?? [];
  const local: Mat4[] = nodes.map((n, i) => {
    if (n.matrix && !tracks.has(`${i}:translation`) && !tracks.has(`${i}:rotation`) && !tracks.has(`${i}:scale`)) {
      return Float64Array.from(n.matrix);
    }
    const tr = tracks.get(`${i}:translation`);
    const rt = tracks.get(`${i}:rotation`);
    const sc = tracks.get(`${i}:scale`);
    const T = tr ? sampleTrack(tr, t) : (n.translation ?? [0, 0, 0]);
    const R = rt ? sampleTrack(rt, t) : (n.rotation ?? [0, 0, 0, 1]);
    const S = sc ? sampleTrack(sc, t) : (n.scale ?? [1, 1, 1]);
    return compose(T, R, S);
  });
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) parent[c] = i; });
  const world: (Mat4 | null)[] = nodes.map(() => null);
  const resolve = (i: number): Mat4 => {
    const cached = world[i];
    if (cached) return cached;
    const p = parent[i];
    const m = p < 0 ? local[i] : multiply(resolve(p), local[i]);
    world[i] = m;
    return m;
  };
  return nodes.map((_, i) => resolve(i));
}

export type Accessor = ReturnType<typeof readAccessor>;

/**
 * World * inverse-bind per skin joint, in the skin's own joint order.
 * Shared by every skinning consumer in this file (`measureRoleTravel`'s
 * travel measurement and `measureFacing`'s per-figure centroid) so this
 * step has exactly one implementation.
 */
export function computeSkinMats(skin: { joints: number[] }, worlds: Mat4[], ibm: Accessor | null): Mat4[] {
  return skin.joints.map((jointNode, skinIndex) => {
    const w = worlds[jointNode];
    if (!ibm) return w;
    const inv = new Float64Array(16);
    for (let k = 0; k < 16; k++) inv[k] = ibm.data[skinIndex * 16 + k];
    return multiply(w, inv);
  });
}

/**
 * The four-influence skinning blend for one vertex, against skin matrices
 * already resolved by `computeSkinMats`. Shared for the same reason as
 * `computeSkinMats` above -- see the module docstring's "no three.js here"
 * note for why this is hand-rolled at all. A second copy of this blend is
 * the exact failure mode this project has been bitten by before: behaviour
 * in two places, so neither copy can be broken alone.
 */
export function skinPoint(pos: Accessor, joints: Accessor, weights: Accessor, v: number, skinMats: Mat4[]): [number, number, number] {
  const px = pos.data[v * 3], py = pos.data[v * 3 + 1], pz = pos.data[v * 3 + 2];
  let ox = 0, oy = 0, oz = 0;
  for (let k = 0; k < 4; k++) {
    const w = weights.data[v * 4 + k];
    if (w === 0) continue;
    const m = skinMats[joints.data[v * 4 + k]];
    ox += w * (m[0] * px + m[4] * py + m[8] * pz + m[12]);
    oy += w * (m[1] * px + m[5] * py + m[9] * pz + m[13]);
    oz += w * (m[2] * px + m[6] * py + m[10] * pz + m[14]);
  }
  return [ox, oy, oz];
}

/**
 * One role mesh's skinning inputs, resolved once.
 *
 * Extracted because there are now FOUR readers of the same eleven lines
 * (`measureRoleTravel`, `measureRoleFootprint`, `measureFacing`,
 * `measureWeaponAxis`) and a fourth hand copy is how the role-lookup rule
 * -- match the NODE name or the MESH name, whichever the exporter wrote --
 * drifts between them. `need` is appended to the two error messages so each
 * caller still says what it wanted the role for.
 */
interface SkinnedRole {
  readonly glb: GlbFile;
  readonly pos: Accessor;
  readonly joints: Accessor;
  readonly weights: Accessor;
  readonly skin: { joints: number[]; inverseBindMatrices?: number };
  readonly ibm: Accessor | null;
}

function loadSkinnedRole(path: string, role: string, need = ''): SkinnedRole {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const nodeIndex = nodes.findIndex(
    (n) => n.mesh !== undefined && (n.name === role || meshes[n.mesh]?.name === role)
  );
  if (nodeIndex < 0) throw new Error(`${path}: no mesh node named "${role}"${need}`);
  const node = nodes[nodeIndex];
  const prim = meshes[node.mesh as number].primitives[0];
  const skin = glb.json.skins?.[node.skin as number];
  if (!skin) throw new Error(`${path}: mesh "${role}" is not skinned`);
  const ibmAcc = skin.inverseBindMatrices;
  return {
    glb,
    pos: readAccessor(glb, prim.attributes.POSITION),
    joints: readAccessor(glb, prim.attributes.JOINTS_0),
    weights: readAccessor(glb, prim.attributes.WEIGHTS_0),
    skin,
    ibm: ibmAcc === undefined ? null : readAccessor(glb, ibmAcc),
  };
}

export interface GaitMeasurement {
  /** Metres the mesh's own boots travel, peak to peak, worst vertex. */
  readonly maxTravelM: number;
  /** The same, at the median vertex. */
  readonly medianTravelM: number;
  /** Clip length in seconds, read from the file's own sampler times. */
  readonly clipSeconds: number;
  readonly vertexCount: number;
}

/**
 * Skins the mesh node named `role` with the clip's own animated joints and
 * measures how far its vertices move. Throws when the file has no such role
 * or no such clip -- an absent `boot` mesh is a contract failure, not a
 * measurement of zero.
 */
export function measureRoleTravel(path: string, role: string, clip: string): GaitMeasurement {
  const { glb, pos, joints, weights, skin, ibm } = loadSkinnedRole(path, role);

  const { tracks, start, end } = readClip(glb, clip);
  const n = pos.count;
  const lo = new Float64Array(n * 3).fill(Infinity);
  const hi = new Float64Array(n * 3).fill(-Infinity);

  for (let s = 0; s < SAMPLES; s++) {
    const t = start + ((end - start) * s) / SAMPLES;
    const worlds = nodeWorlds(glb, tracks, t);
    const skinMats = computeSkinMats(skin, worlds, ibm);
    for (let v = 0; v < n; v++) {
      const o = skinPoint(pos, joints, weights, v, skinMats);
      for (let a = 0; a < 3; a++) {
        if (o[a] < lo[v * 3 + a]) lo[v * 3 + a] = o[a];
        if (o[a] > hi[v * 3 + a]) hi[v * 3 + a] = o[a];
      }
    }
  }

  const travel = new Float64Array(n);
  for (let v = 0; v < n; v++) {
    travel[v] = Math.hypot(hi[v * 3] - lo[v * 3], hi[v * 3 + 1] - lo[v * 3 + 1], hi[v * 3 + 2] - lo[v * 3 + 2]);
  }
  const sorted = Array.from(travel).sort((a, b) => a - b);
  return {
    maxTravelM: sorted[sorted.length - 1],
    medianTravelM: sorted[Math.floor(sorted.length / 2)],
    clipSeconds: end - start,
    vertexCount: n,
  };
}

export interface RoleFootprint {
  /** Peak-to-peak travel of the worst vertex, split per axis: glTF
   *  `[x, y, z]` with **y up** and `+x` the contract's forward. */
  readonly axisTravelM: readonly [number, number, number];
  /** The highest the LOWEST *moving* vertex of the role ever gets, over the
   *  clip.
   *
   *  On a `boot` role this is the gait's FLOAT: a walker whose swing is
   *  longer than its hips can reach for has both feet off the ground at
   *  mid-stride, because a straight leg swung `theta` off vertical
   *  shortens its own reach to `L * cos(theta)` and nothing in this rig
   *  drops the hips to compensate. It is the one bound on stride growth
   *  that is a measurement rather than a matter of taste, which is why it
   *  is reported separately from `maxTravelM` rather than folded into it.
   *
   *  **"Moving" is load-bearing and was measured, not assumed.** Every rig
   *  in this tree that has a `down`/`wreck` clip carries a SECOND, prone
   *  copy of its boots in the same `boot` mesh, hidden during `move` by
   *  keying its own root's scale to zero (`rig.py`'s `death_root`,
   *  `import_meshy_mortar_team.py`'s two postures). Collapsed geometry is
   *  not absent geometry: it lands on its bone's own head, which on
   *  `rig.py`'s rigs is exactly z=0 and on the Meshy mortar team is
   *  -0.3875. Taken over ALL vertices this field therefore reads that
   *  collapsed point on every file and measures nothing at all. */
  readonly floatM: number;
  /** The lowest any moving vertex ever gets -- below 0 the role is under
   *  the ground plane. Same `activeFraction` filter as `floatM`. */
  readonly sinkM: number;
  /** How many of the role's vertices cleared the travel filter. */
  readonly activeVertexCount: number;
  readonly clipSeconds: number;
  /**
   * The single tracked vertex's own forward (`+x`) and height (`y`)
   * position at each of the `SAMPLES` sampled instants, in clip order.
   * Free -- the same skinning pass already visits this vertex once per
   * sample to build `axisTravelM`; this just keeps what it saw instead of
   * only the running min/max. Exists for a periodicity check: peak-to-peak
   * travel over a whole clip cannot tell a clip that bakes ONE gait cycle
   * from one that bakes two, and `gait-pass.ts`'s declared `cycleS` assumes
   * one. Not reported per-figure or per-vertex beyond the one already
   * selected as `axisTravelM`'s own vertex, which is deliberate: it is the
   * vertex with the most to say about the gait, and adding every vertex's
   * trace here would multiply this return value by the mesh's vertex count
   * for a check that needs exactly one representative signal.
   */
  readonly bestVertexTrace: {
    readonly forwardM: readonly number[];
    readonly heightM: readonly number[];
  };
}

/** A vertex counts as part of the gait when its own peak-to-peak travel is
 *  at least this fraction of the worst vertex's. Hidden collapsed geometry
 *  travels exactly zero, so any positive threshold excludes it; half is
 *  chosen so that the planted sole -- which travels the full stride in the
 *  model frame and is the vertex the float question is actually about --
 *  cannot fall out of the set. */
export const ACTIVE_TRAVEL_FRACTION = 0.5;

/**
 * The same skinning pass `measureRoleTravel` makes, reported as geometry
 * rather than as one distance: where the role's travel actually goes (a
 * long step and a high heel kick are the same number to `maxTravelM`, and
 * they do not look the same), and how far off the ground it floats.
 *
 * Deliberately a second REPORT over the one skinning implementation, never
 * a second implementation -- see `skinPoint`'s own note.
 */
export interface FigureTravel {
  /** The figure's own root joint -- the top-most ancestor of its bones that
   *  is itself a joint of this skin. `mil0_root`, `f1_Hips`, `Hips`. */
  readonly root: string;
  /** The joints under that root which dominantly own any of the role's
   *  vertices, sorted, for a message that names what was read. */
  readonly joints: readonly string[];
  readonly vertexCount: number;
  /** Peak-to-peak FORWARD (`+x`) travel of this figure's own worst vertex, in
   *  metres -- the quantity `RoleFootprint.axisTravelM[0]` reports for the
   *  pooled role, scoped to one figure. */
  readonly forwardTravelM: number;
  /** Every joint under this root stays collapsed for the whole clip, so this
   *  figure is not on screen. Each `rig.py` team hides a second, prone copy
   *  of its boots under a `death_root` during `move`, and
   *  `meshy_mortar_team` hides a whole kneeling tableau; without this flag
   *  the minimum over figures would be a permanent zero on thirteen files. */
  readonly hiddenInClip: boolean;
}

/**
 * The same skinning pass as `measureRoleFootprint`, reported PER FIGURE
 * instead of pooled -- a third report over the one skinning implementation,
 * never a second implementation (see `skinPoint`'s own note).
 *
 * ## Why this exists, and it is the defect GH-145 was raised about
 *
 * `measureRoleFootprint` takes `axisTravelM` from the single WORST vertex of
 * the whole `boot` role, and a team file pools two or three figures into that
 * one mesh. So a file where ONE rifleman's legs stop moving -- exactly the
 * legless-rig defect this module was written for -- reports the same number
 * as a file where nobody's do. Measured: stripping one of `militia_cell`'s
 * two figures of its hip, thigh, shin and pelvis channels leaves
 * `axisTravelM[0]` **identical at 1.4673**, and the whole gate green.
 * Thirteen of the fifteen gaited files carry more than one figure.
 *
 * ## Figures are found from the SKELETON, not from the names
 *
 * A vertex belongs to whichever joint dominantly influences it
 * (`WEIGHTS_0 > 0.5`); that joint belongs to whichever figure root it hangs
 * under, found by walking node parents while the parent is still a joint of
 * this skin. No name parsing, which matters because the three rig families
 * prefix their bones `demo_a_`, `mil0_` and `f0_` and the civilians not at
 * all, and because `meshy_mortar_team` carries TWO skeletons per figure
 * (`f0_root` kneeling and `f0_st_root` standing) that a prefix rule would
 * merge and that this correctly keeps apart.
 */
export function measureRoleTravelByFigure(
  path: string,
  role: string,
  clip: string
): FigureTravel[] {
  const { glb, pos, joints, weights, skin, ibm } = loadSkinnedRole(path, role);
  const nodes = glb.json.nodes ?? [];
  const { tracks, start, end } = readClip(glb, clip);

  // node index -> skin joint index, so "is my parent also a joint?" is O(1).
  const skinIndexOfNode = new Map<number, number>();
  skin.joints.forEach((nodeIndex, skinIndex) => skinIndexOfNode.set(nodeIndex, skinIndex));
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) parent[c] = i; });
  const rootOf = skin.joints.map((nodeIndex) => {
    let cur = nodeIndex;
    for (;;) {
      const p = parent[cur];
      if (p < 0 || !skinIndexOfNode.has(p)) return cur;
      cur = p;
    }
  });

  const owner = new Int32Array(pos.count).fill(-1);
  for (let v = 0; v < pos.count; v++) {
    for (let k = 0; k < 4; k++) {
      if (weights.data[v * 4 + k] > 0.5) {
        owner[v] = joints.data[v * 4 + k];
        break;
      }
    }
  }

  const lo = new Float64Array(pos.count).fill(Infinity);
  const hi = new Float64Array(pos.count).fill(-Infinity);
  const live = new Uint8Array(skin.joints.length);
  for (let s = 0; s < SAMPLES; s++) {
    const t = start + ((end - start) * s) / SAMPLES;
    const worlds = nodeWorlds(glb, tracks, t);
    const skinMats = computeSkinMats(skin, worlds, ibm);
    for (let j = 0; j < skin.joints.length; j++) {
      if (jointScale(worlds[skin.joints[j]]) > HIDDEN_SCALE) live[j] = 1;
    }
    for (let v = 0; v < pos.count; v++) {
      if (owner[v] < 0) continue;
      const x = skinPoint(pos, joints, weights, v, skinMats)[0];
      if (x < lo[v]) lo[v] = x;
      if (x > hi[v]) hi[v] = x;
    }
  }

  const byRoot = new Map<number, { joints: Set<string>; count: number; worst: number; live: boolean }>();
  for (let v = 0; v < pos.count; v++) {
    const j = owner[v];
    if (j < 0) continue;
    const root = rootOf[j];
    const entry = byRoot.get(root) ?? { joints: new Set<string>(), count: 0, worst: 0, live: false };
    entry.joints.add(nodes[skin.joints[j]]?.name ?? `joint${j}`);
    entry.count++;
    const span = hi[v] - lo[v];
    if (span > entry.worst) entry.worst = span;
    if (live[j] === 1) entry.live = true;
    byRoot.set(root, entry);
  }

  return [...byRoot.entries()]
    .map(([root, e]) => ({
      root: nodes[root]?.name ?? `node${root}`,
      joints: [...e.joints].sort(),
      vertexCount: e.count,
      forwardTravelM: e.worst,
      hiddenInClip: !e.live,
    }))
    .sort((a, b) => a.root.localeCompare(b.root));
}

export interface RootTravel {
  readonly root: string;
  /** Largest horizontal (x/z) distance from the first sample, metres. */
  readonly horizontalM: number;
  readonly startY: number;
  readonly endY: number;
  readonly liveAtStart: boolean;
}

/** The parentless joints of skin 0 -- one per figure on every shipped rig. */
function skinRoots(glb: GlbFile): number[] {
  const nodes = glb.json.nodes ?? [];
  const skin = glb.json.skins?.[0];
  if (!skin) throw new Error('no skin');
  const jointSet = new Set(skin.joints);
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) parent[c] = i; });
  return skin.joints.filter((j) => parent[j] < 0 || !jointSet.has(parent[j]));
}

/** Where each figure's root joint goes over `clip`: the fall gate's
 *  "no horizontal root motion, starts standing, ends prone" instrument.
 *
 *  On a supplied Meshy biped the skin root IS the hips. On a rig.py figure
 *  it is `<p>_root`, a ground-level bone whose height says nothing about
 *  standing or lying, so the HIPS are read from its `<p>_pelvis` child
 *  (2026-10-05, when the captured falls came back onto rig.py figures; the
 *  hidden/live classification still reads the root, whose scale is the
 *  switch). */
export function measureRootTravel(path: string, clip: string): RootTravel[] {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const { tracks, start, end } = readClip(glb, clip);
  const roots = skinRoots(glb);
  const hips = roots.map((r) => {
    const pelvis = (nodes[r]?.children ?? []).find((c) => /_pelvis$/.test(nodes[c]?.name ?? ''));
    return pelvis ?? r;
  });
  const first = nodeWorlds(glb, tracks, start);
  const out = roots.map((r, i) => ({
    root: nodes[r]?.name ?? `node${r}`,
    x0: first[hips[i]][12], y0: first[hips[i]][13], z0: first[hips[i]][14],
    liveAtStart: jointScale(first[r]) > HIDDEN_SCALE,
    horizontalM: 0, endY: first[hips[i]][13],
  }));
  for (let s = 1; s <= SAMPLES; s++) {
    const t = start + ((end - start) * s) / SAMPLES;
    const worlds = nodeWorlds(glb, tracks, t);
    roots.forEach((_r, i) => {
      const m = worlds[hips[i]];
      const o = out[i];
      o.horizontalM = Math.max(o.horizontalM, Math.hypot(m[12] - o.x0, m[14] - o.z0));
      o.endY = m[13];
    });
  }
  return out.map((o) => ({ root: o.root, horizontalM: o.horizontalM, startY: o.y0, endY: o.endY, liveAtStart: o.liveAtStart }));
}

export function clipSeconds(path: string, clip: string): number {
  const glb = readGlb(path);
  const { start, end } = readClip(glb, clip);
  return end - start;
}

export interface JointPose {
  readonly name: string;
  readonly translation: [number, number, number];
  /** Unit quaternion (x, y, z, w) of the world rotation, scale removed. */
  readonly rotation: [number, number, number, number];
  readonly scale: number;
}

function quatFromMat(m: Mat4, scale: number): [number, number, number, number] {
  const s = scale > 0 ? 1 / scale : 0;
  const m00 = m[0] * s, m01 = m[4] * s, m02 = m[8] * s;
  const m10 = m[1] * s, m11 = m[5] * s, m12 = m[9] * s;
  const m20 = m[2] * s, m21 = m[6] * s, m22 = m[10] * s;
  const trace = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (trace > 0) {
    const k = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / k; x = (m21 - m12) * k; y = (m02 - m20) * k; z = (m10 - m01) * k;
  } else if (m00 > m11 && m00 > m22) {
    const k = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / k; x = 0.25 * k; y = (m01 + m10) / k; z = (m02 + m20) / k;
  } else if (m11 > m22) {
    const k = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / k; x = (m01 + m10) / k; y = 0.25 * k; z = (m12 + m21) / k;
  } else {
    const k = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / k; x = (m02 + m20) / k; y = (m12 + m21) / k; z = 0.25 * k;
  }
  return [x, y, z, w];
}

/** Every skin-0 joint's world pose at the first or last frame of `clip`. */
export function measureJointPoses(path: string, clip: string, at: 'start' | 'end'): JointPose[] {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const skin = glb.json.skins?.[0];
  if (!skin) throw new Error(`${path}: no skin`);
  const { tracks, start, end } = readClip(glb, clip);
  const worlds = nodeWorlds(glb, tracks, at === 'start' ? start : end);
  return skin.joints.map((j) => {
    const m = worlds[j];
    const scale = jointScale(m);
    return {
      name: nodes[j]?.name ?? `node${j}`,
      translation: [m[12], m[13], m[14]],
      rotation: quatFromMat(m, scale),
      scale,
    };
  });
}

/** Every NODE's world pose at the first or last frame of `clip` -- the
 *  skinless twin of `measureJointPoses`, for a vehicle's rigid parts. */
export function measureNodePoses(path: string, clip: string, at: 'start' | 'end'): JointPose[] {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const { tracks, start, end } = readClip(glb, clip);
  const worlds = nodeWorlds(glb, tracks, at === 'start' ? start : end);
  return nodes.map((n, j) => {
    const m = worlds[j];
    const scale = jointScale(m);
    return { name: n.name ?? `node${j}`, translation: [m[12], m[13], m[14]], rotation: quatFromMat(m, scale), scale };
  });
}

/** Angle between two unit quaternions, degrees, sign-agnostic. */
export function rotationDeltaDeg(a: readonly number[], b: readonly number[]): number {
  const d = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return (2 * Math.acos(d) * 180) / Math.PI;
}

export function measureRoleFootprint(path: string, role: string, clip: string): RoleFootprint {
  const { glb, pos, joints, weights, skin, ibm } = loadSkinnedRole(path, role);

  const { tracks, start, end } = readClip(glb, clip);
  const n = pos.count;
  const lo = new Float64Array(n * 3).fill(Infinity);
  const hi = new Float64Array(n * 3).fill(-Infinity);
  const sampleAt = (s: number) => {
    const t = start + ((end - start) * s) / SAMPLES;
    return computeSkinMats(skin, nodeWorlds(glb, tracks, t), ibm);
  };

  for (let s = 0; s < SAMPLES; s++) {
    const skinMats = sampleAt(s);
    for (let v = 0; v < n; v++) {
      const o = skinPoint(pos, joints, weights, v, skinMats);
      for (let a = 0; a < 3; a++) {
        if (o[a] < lo[v * 3 + a]) lo[v * 3 + a] = o[a];
        if (o[a] > hi[v * 3 + a]) hi[v * 3 + a] = o[a];
      }
    }
  }

  const travel = new Float64Array(n);
  let best = 0;
  for (let v = 0; v < n; v++) {
    travel[v] = Math.hypot(hi[v * 3] - lo[v * 3], hi[v * 3 + 1] - lo[v * 3 + 1], hi[v * 3 + 2] - lo[v * 3 + 2]);
    if (travel[v] > travel[best]) best = v;
  }
  const gate = travel[best] * ACTIVE_TRAVEL_FRACTION;
  const active: number[] = [];
  for (let v = 0; v < n; v++) if (travel[v] >= gate) active.push(v);

  let floatM = -Infinity;
  let sinkM = Infinity;
  // `bestForwardM`/`bestHeightM`: the same `best` vertex `axisTravelM` is
  // built from, sampled at every instant rather than reduced to a min/max --
  // free here, since `skinMats` for this instant is already in hand for the
  // float/sink pass above.
  const bestForwardM: number[] = [];
  const bestHeightM: number[] = [];
  for (let s = 0; s < SAMPLES; s++) {
    const skinMats = sampleAt(s);
    let lowestNow = Infinity;
    for (const v of active) {
      const y = skinPoint(pos, joints, weights, v, skinMats)[1];
      if (y < lowestNow) lowestNow = y;
    }
    if (lowestNow > floatM) floatM = lowestNow;
    if (lowestNow < sinkM) sinkM = lowestNow;

    const o = skinPoint(pos, joints, weights, best, skinMats);
    bestForwardM.push(o[0]);
    bestHeightM.push(o[1]);
  }

  return {
    axisTravelM: [hi[best * 3] - lo[best * 3], hi[best * 3 + 1] - lo[best * 3 + 1], hi[best * 3 + 2] - lo[best * 3 + 2]],
    floatM,
    sinkM,
    activeVertexCount: active.length,
    clipSeconds: end - start,
    bestVertexTrace: { forwardM: bestForwardM, heightM: bestHeightM },
  };
}

/** The fraction of a trace's own peak-to-trough span a sample must fall to
 *  or below before `countTracePeaks` is willing to count a later rise as a
 *  NEW peak, and the fraction it must rise to or above to BE counted.
 *  Deliberately two thresholds rather than one -- noise sitting near a
 *  single threshold would otherwise cross it back and forth and inflate the
 *  count; a peak has to clear the high band and a trough has to clear the
 *  low band before either counts. 0.3/0.7 is not a fitted number: it is the
 *  midpoint of a comfortable working range, found by widening from a
 *  tighter band until the false positives below stopped appearing and
 *  stopping well short of a band so wide it would miss a real second
 *  cycle. */
export const CYCLE_PEAK_LOW_FRACTION = 0.3;
export const CYCLE_PEAK_HIGH_FRACTION = 0.7;

/**
 * How many times a sampled trace rises from near its minimum to near its
 * maximum -- built to answer exactly one question: does a `move`/`moveFire`
 * clip bake ONE gait cycle or more than one? Peak-to-peak travel
 * (`axisTravelM`, `measureRoleTravel`'s `maxTravelM`) cannot answer this --
 * it is invariant to how many cycles the sampled window contains, while the
 * ground distance a stride like that implies is not: two cycles baked into
 * one clip halve the true per-cycle distance without moving that number at
 * all.
 *
 * **Phase-aligned before counting, and that is not optional.** A looping
 * clip's sample window can start at any point in its own cycle -- mid-swing
 * as often as at a trough -- so a naive left-to-right scan either splits one
 * real peak across the array boundary (undercounting) or treats an
 * already-elevated starting sample as a free peak (overcounting). Rotating
 * the trace to start at its own global minimum before scanning removes both
 * failure modes, because a genuine single cycle then starts exactly where a
 * linear scan needs it to.
 *
 * **Calibrated against every rigged locomotion clip in this tree
 * (2026-09-16), on the `forward` axis of `RoleFootprint.bestVertexTrace`:
 * reads exactly 1 for all seventeen clips this branch's own gait-pass
 * declares a gait for**, and a synthetic concatenation of one of those
 * traces with itself reads exactly 2 (three copies, 3) -- the positive
 * control that proves this is measuring periodicity and not just returning
 * 1 by construction. The `height` axis was tried first and rejected: it
 * double-counts a genuine single cycle on two of the seventeen
 * (`at_team`, `meshy_mortar_team`) from a secondary bounce the forward
 * sweep does not have, which is why `gait-pass.ts` reads this off
 * `bestVertexTrace.forwardM` and not `.heightM`.
 */
export function countTracePeaks(
  trace: readonly number[],
  lowFraction: number = CYCLE_PEAK_LOW_FRACTION,
  highFraction: number = CYCLE_PEAK_HIGH_FRACTION
): number {
  if (trace.length === 0) return 0;
  const min = Math.min(...trace);
  const max = Math.max(...trace);
  const span = max - min;
  if (span <= 0) return 0;
  const lowT = min + span * lowFraction;
  const highT = min + span * highFraction;

  let minIdx = 0;
  for (let i = 1; i < trace.length; i++) if (trace[i] < trace[minIdx]) minIdx = i;
  const rotated = [...trace.slice(minIdx), ...trace.slice(0, minIdx)];

  let peaks = 0;
  let armed = false;
  for (const v of rotated) {
    if (!armed && v <= lowT) armed = true;
    else if (armed && v >= highT) {
      peaks++;
      armed = false;
    }
  }
  return peaks;
}

/**
 * Which way round is this gait? Mean height of the tracked boot vertex while
 * it is travelling FORWARD, minus its mean height while travelling BACK, as a
 * fraction of its own height span.
 *
 * ## Why a direction check needs this and not the obvious things
 *
 * Every other number this module reports is **invariant under time
 * reversal**: `axisTravelM` is `hi - lo` per axis, `countTracePeaks` scans a
 * rotated trace for peaks, and a bearing is a pose. So a `move` clip exported
 * backwards -- a figure moonwalking -- clears the multiplier band, the
 * cadence ceiling, declared-versus-measured, the cycle count and the entire
 * facing sweep, with nothing anywhere going red.
 *
 * The duty factor does not help either, and that was measured rather than
 * assumed: the fraction of samples spent travelling backward is **0.46-0.51
 * on sixteen of the seventeen shipped locomotion clips**, because `rig.py`
 * authors its swing as a pure sinusoid and a reversed sine is a phase-shifted
 * sine. There is no asymmetry there to read.
 *
 * What IS chiral is the relationship between the two axes: a foot lifts to
 * swing forward and plants to drag back, so it is higher while moving forward
 * than while moving back. Reversing the clip swaps which half is which, so
 * this quantity is **exactly negated** -- it cannot be fooled by phase.
 *
 * Measured 2026-09-16 on all seventeen: +0.113 (`meshy_mortar_team`) to
 * +0.470 (`civilian_woman`) -- and `sniper_team` at **-0.065**, the one file
 * in the tree whose boot is higher while it travels backward. See
 * `mesh_gait.test.ts` for the exemption and the diagnosis.
 *
 * **It is probably not a PURE chirality signal, and the exemption is where
 * that is argued.** The tracked vertex is a toe, and on both rig families the
 * boot is bound rigidly to the shin with NO foot bone (confirmed), so it
 * pivots at the KNEE: a toe `d` metres forward of the bone's tail would gain
 * height on the FORWARD swing in proportion to `d`, against the heel lift the
 * knee bend gives at the back. A 2-D model says that term wins at a small
 * stride scale, and `sniper_team` -- the slowest unit in the game, with
 * photogrammetry boots -- is the only shipped rig in that corner. The model
 * is a hypothesis with gaps, spelled out at `SWING_LIFT_OUTLIERS` in
 * `mesh_gait.test.ts`; do not quote it as settled. A clip exported backwards
 * is still exactly the negation of its forward self, so the check does what
 * it was built for; it is the small readings either side of zero that should
 * not be over-read.
 *
 * Returns `NaN` when the trace never moves in one of the two directions, or
 * has no height span at all -- a crew-served rig, where the question is
 * meaningless rather than answered zero.
 */
export function swingLiftFraction(
  forwardM: readonly number[],
  heightM: readonly number[]
): number {
  let up = 0, upCount = 0, down = 0, downCount = 0;
  for (let i = 1; i < forwardM.length && i < heightM.length; i++) {
    const d = forwardM[i] - forwardM[i - 1];
    const y = (heightM[i] + heightM[i - 1]) / 2;
    if (d > 0) { up += y; upCount++; } else if (d < 0) { down += y; downCount++; }
  }
  if (upCount === 0 || downCount === 0) return NaN;
  const span = Math.max(...heightM) - Math.min(...heightM);
  if (!(span > 0)) return NaN;
  return (up / upCount - down / downCount) / span;
}

export interface FigureFacing {
  /** The head joint's own node name, e.g. `mil0_head` or `f0_Head`. */
  readonly joint: string;
  /** Circular mean of the sampled bearings -- see `circularMeanDeg`. */
  readonly meanDeg: number;
  /** The sample with the smallest signed deviation from `meanDeg` (wrapped
   *  to (-180, 180], then added back), NOT the smallest raw bearing. */
  readonly minDeg: number;
  /** The sample with the largest signed deviation from `meanDeg`, by the
   *  same convention as `minDeg`. */
  readonly maxDeg: number;
  /** This joint's own world scale is zero for the WHOLE clip, so nothing it
   *  drives is on screen and `meanDeg` is a bearing of geometry the player
   *  never sees.
   *
   *  **Not a corner case -- it is how every two-posture rig in this tree
   *  works.** `rig.py` hides a figure's prone `death_root` during
   *  `idle`/`move`/`fire` and its living `root` during `down`/`wreck` by
   *  keying the other one's scale to 0, and
   *  `import_meshy_mortar_team.py` hides a whole kneeling tableau during
   *  `move` the same way. Collapsed is not absent: the joint still has a
   *  position, its vertices still skin to it, and this function still
   *  returns a confident-looking angle for it.
   *
   *  That is exactly what happened to `meshy_mortar_team.glb`. Its `move`
   *  posture is a SEPARATE standing rig whose bones are `f<N>_st_*` and
   *  which has no head bone at all (`STAND_CHAIN` is root/pelvis/chest plus
   *  the leg columns), so `HEAD_JOINT_RE` matches only the hidden KNEELING
   *  heads and the +84 degrees the gait design recorded for that clip is a
   *  reading of a rig scaled to nothing. Pinned by `mesh_gait.test.ts`. */
  readonly hiddenInClip: boolean;
  /**
   * Mean length, in metres, of the ground-plane lever this bearing is taken
   * over: `|head joint -> its own face centroid|` projected onto the ground,
   * averaged across the sampled instants.
   *
   * **This is the instrument's own error bar and it varies TENFOLD across
   * the roster**, which is why it is reported rather than assumed. The
   * bearing is an `atan2` of a difference, so the angular noise a fixed
   * amount of skinning wobble produces goes as `1 / leverM`. Measured in
   * bind pose when Task 3 took its baseline: `sarim_rifles` 0.0813,
   * `office_worker` 0.0692, `farm_worker` 0.0639, `meshy_soldier` 0.0582,
   * `civilian_child` 0.0505 -- and `civilian_woman` **0.0160**, whose
   * `face` vertices sit almost symmetrically around her own head joint. At
   * 16 mm she reads a 78.7 deg spread on a STANDING `idle` where the same
   * rig's own `Head`->`headfront` marker reads 5.83.
   *
   * A gate can therefore ask whether this reading is worth believing before
   * believing it, instead of widening a band until the shortest lever in
   * the tree fits inside it -- which would take the band past the defects
   * it exists to catch. `mesh_gait.test.ts` does exactly that.
   */
  readonly leverM: number;
}

/** `kit.py` rigs suffix a head bone `_head`; the Meshy TEAM rigs suffix
 *  `_Head` (`f0_`/`f1_`/`f2_`, one prefix per figure in the file). Both
 *  pipelines are in this tree and this instrument must read both.
 *
 *  The leading `(?:^|_)` is not cosmetic. A SINGLE-figure GLB carries no
 *  figure prefix at all -- `art/meshes/civilians/*.glb` name the bone plainly
 *  `Head` -- so a bare `/_(head|Head)$/` matched nothing there and
 *  `measureFacing` returned an EMPTY array for all four civilians rather than
 *  raising. Measured 2026-09-16 while taking Task 3's baseline: every civilian
 *  clip read as zero figures, and the `for (const f of figs)` shape every
 *  caller uses turns that into a silent pass. Hence the `headJoints.length`
 *  guard in `measureFacing` as well -- the regex fix alone would have left the
 *  next unprefixed rig failing the same silent way. */
const HEAD_JOINT_RE = /(?:^|_)(head|Head)$/;

/** Largest mean axis scale a joint may carry and still count as hidden. The
 *  two-posture rigs in this tree key the inactive side's root scale to a
 *  literal 0, so anything above a rounding error is live. */
const HIDDEN_SCALE = 1e-6;

/** Mean length of a world matrix's three basis vectors -- the joint's own
 *  scale, whatever rotation it carries. */
function jointScale(m: Mat4): number {
  const sx = Math.hypot(m[0], m[1], m[2]);
  const sy = Math.hypot(m[4], m[5], m[6]);
  const sz = Math.hypot(m[8], m[9], m[10]);
  return (sx + sy + sz) / 3;
}

/** `deg` wrapped into `(-180, 180]`. Assumes `|deg| < 360`, which every
 *  caller here satisfies (a difference of two already-wrapped bearings). */
function wrapDeg(deg: number): number {
  if (deg > 180) return deg - 360;
  if (deg <= -180) return deg + 360;
  return deg;
}

/**
 * Circular mean of a list of bearings in degrees, plus a min/max that stays
 * meaningful across the +/-180 wrap.
 *
 * A plain arithmetic mean of angles is wrong at exactly the place this
 * instrument most needs to be right: two samples at +179 deg and -179 deg
 * -- two degrees apart on the circle -- average to 0 deg, which reads as
 * "facing forward" for a figure that is actually facing backward. The
 * defects `measureFacing` exists to catch (KDF rifleman firing at -156 deg,
 * a suppressed figure going to ground at -163 deg) cluster at exactly this
 * discontinuity, so a silent collapse to ~0 deg would be the one failure
 * mode that lets a broken clip through the very gate built to catch it.
 *
 * The fix is the standard one: treat each bearing as a unit vector
 * `(cos, sin)`, average the vectors, and `atan2` the result back to an
 * angle. `minDeg`/`maxDeg` cannot be a plain min/max of the wrapped degrees
 * either -- e.g. the pair above has a naive "min" of -179 and "max" of +179,
 * a reported 358 deg spread for two samples that are 2 deg apart. Instead
 * each sample is expressed as its signed deviation from the circular mean
 * (wrapped to `(-180, 180]` via `wrapDeg`), and `minDeg`/`maxDeg` are the
 * mean plus the smallest/largest of those deviations -- so the reported
 * range is always the true, compact window around the mean, and may read
 * outside `(-180, 180]` itself (e.g. a mean of 170 deg with a deviation of
 * +15 deg reports as 185 deg) rather than wrap a second time and hide the
 * spread again.
 */
export function circularMeanDeg(bearingsDeg: readonly number[]): {
  readonly meanDeg: number;
  readonly minDeg: number;
  readonly maxDeg: number;
} {
  if (bearingsDeg.length === 0) throw new Error('circularMeanDeg: no bearings');
  let sx = 0, sy = 0;
  for (const deg of bearingsDeg) {
    const rad = (deg * Math.PI) / 180;
    sx += Math.cos(rad);
    sy += Math.sin(rad);
  }
  const meanDeg = (Math.atan2(sy, sx) * 180) / Math.PI;
  let minDev = Infinity, maxDev = -Infinity;
  for (const deg of bearingsDeg) {
    const dev = wrapDeg(deg - meanDeg);
    if (dev < minDev) minDev = dev;
    if (dev > maxDev) maxDev = dev;
  }
  return { meanDeg, minDeg: meanDeg + minDev, maxDeg: meanDeg + maxDev };
}

/**
 * Which way does each figure in `path` face during `clip`, in degrees of
 * ground-plane bearing?
 *
 * ## Method
 *
 * For each head joint on the rig (matched by `HEAD_JOINT_RE`, above), take
 * the `face` role mesh's own vertices whose dominant skin influence --
 * `JOINTS_0` equal to that joint's index WITHIN THE SKIN'S OWN `joints`
 * array, `WEIGHTS_0 > 0.5` -- is that joint. Skin those vertices through the
 * live clip exactly the way `measureRoleTravel` skins the `boot` mesh (same
 * `computeSkinMats`/`skinPoint` blend, same `SAMPLES`-instant sampling), and
 * centroid them per instant. The bearing at that instant is `atan2(dz, dx)`
 * of (centroid − the head joint's own world position), read in the GLB's own
 * frame where the mesh-unit contract's forward is `+X` -- so `0` means
 * "facing forward" and positive is the figure's LEFT. `meanDeg`/`minDeg`/
 * `maxDeg` are `circularMeanDeg` of those sampled bearings (see its own doc
 * comment for why a plain arithmetic mean is wrong here), so a clip that
 * sweeps (an `idle` turning in place) is visible as a wide min-max spread
 * and not just averaged away.
 *
 * ## Why this is a per-figure head-joint reading and not a whole-mesh one
 *
 * The obvious rig-agnostic alternative -- the `face` mesh's own centroid
 * against the `uniform` mesh's own centroid, needing no bone names at all --
 * was implemented and measured, and it does NOT measure facing. It is
 * dominated by pack, keffiyeh and weapon-side asymmetry: it reports
 * `inf_squad`'s CORRECT `move` at **−86°** against its true **−5°**, and
 * `sarim_rifles`'s `moveFire` at **+148°** against its true **+42°**
 * (`docs/superpowers/specs/2026-09-15-infantry-gait-design.md` §3.5). Do not
 * re-derive that negative result -- it is recorded here so the next reader
 * does not pay for it twice.
 *
 * Both of those numbers are of the clips as they stood when the comparison
 * was made, and re-measuring today will not reproduce the second one:
 * `sarim_rifles`'s `moveFire` was rebuilt on 2026-09-16 (it bound a 0.2 m/s
 * walk-and-shoot and is now the run's legs under the same firing upper body)
 * and its face reads **+15.5**. The negative result is about the METHOD and
 * stands regardless; the pair of numbers is a snapshot.
 *
 * ## `jointPattern`, and the rig this instrument could not read
 *
 * The default is `HEAD_JOINT_RE`, which is what every caller wants and what
 * every rig in this tree but one carries. `meshy_mortar_team.glb` is the
 * exception: its `move` posture is a SECOND, standing rig whose bones are
 * `f<N>_st_*` and which has no head bone at all, so the default matches only
 * that file's hidden KNEELING heads and returns a bearing of geometry the
 * player never sees. Pass `/_st_chest$/` to read the rig that is actually on
 * screen. `hiddenInClip` is what makes the difference visible rather than
 * having to be known.
 *
 * Throws when `path` has no `face` mesh, no clip named `clip`, or no joint
 * `jointPattern` recognises -- a rig missing the role, the clip or the
 * joint this instrument reads is a contract failure, not a facing of zero.
 * The third of those was added 2026-09-16: an unrecognised head joint used to
 * return `[]`, which every caller in this tree spells as a `for` loop over the
 * result and therefore reads as "measured, and fine".
 */
export function measureFacing(path: string, clip: string, jointPattern: RegExp = HEAD_JOINT_RE): FigureFacing[] {
  const role = 'face';
  const { glb, pos, joints, weights, skin, ibm } = loadSkinnedRole(
    path,
    role,
    ' -- measureFacing needs it'
  );
  const nodes = glb.json.nodes ?? [];

  let clipData: { tracks: Map<string, Track>; start: number; end: number };
  try {
    clipData = readClip(glb, clip);
  } catch {
    throw new Error(`${path}: no clip "${clip}" -- measureFacing needs it`);
  }
  const { tracks, start, end } = clipData;

  const headJoints = skin.joints
    .map((jointNode, skinIndex) => ({ jointNode, skinIndex, name: nodes[jointNode]?.name ?? '' }))
    .filter((j) => jointPattern.test(j.name));
  if (headJoints.length === 0) {
    throw new Error(
      `${path}: no joint matching ${jointPattern} in the skin that drives "${role}" -- ` +
        `measureFacing needs one per figure (have ${skin.joints.length} joints)`
    );
  }

  const vertsForSkinIndex = new Map<number, number[]>();
  for (const { skinIndex } of headJoints) vertsForSkinIndex.set(skinIndex, []);
  for (let v = 0; v < pos.count; v++) {
    for (let k = 0; k < 4; k++) {
      if (weights.data[v * 4 + k] <= 0.5) continue;
      vertsForSkinIndex.get(joints.data[v * 4 + k])?.push(v);
    }
  }

  // The SECOND route to an empty return, and it has to be closed here rather
  // than left to the caller. The throw above catches a rig with no head JOINT;
  // this catches a rig whose head joint owns no dominant `face` VERTEX -- a
  // future rig that weights the face to `neck`, say. Skipping such a joint
  // silently and returning `[]` is the exact shape that made this function
  // blind to all four civilians while every caller's `for (const f of figs)`
  // passed in 0 ms. Measured across all 82 shipped GLBs: no head joint owns
  // zero dominant face vertices, so this is unreachable today and is here so
  // it stays that way.
  const empty = headJoints.filter((j) => (vertsForSkinIndex.get(j.skinIndex) ?? []).length === 0);
  if (empty.length === headJoints.length) {
    throw new Error(
      `${path}: every head joint (${empty.map((j) => j.name).join(', ')}) owns no "${role}" ` +
        `vertex weighted above 0.5 -- measureFacing cannot read a bearing without one`
    );
  }

  const results: FigureFacing[] = [];
  for (const { jointNode, skinIndex, name } of headJoints) {
    const verts = vertsForSkinIndex.get(skinIndex) ?? [];
    if (verts.length === 0) continue;
    const bearings: number[] = [];
    let hiddenInClip = true;
    let leverSum = 0;
    for (let s = 0; s < SAMPLES; s++) {
      const t = start + ((end - start) * s) / SAMPLES;
      const worlds = nodeWorlds(glb, tracks, t);
      const skinMats = computeSkinMats(skin, worlds, ibm);
      // Ground-plane centroid: y (height) plays no part in a bearing.
      let cx = 0, cz = 0;
      for (const v of verts) {
        const [ox, , oz] = skinPoint(pos, joints, weights, v, skinMats);
        cx += ox; cz += oz;
      }
      cx /= verts.length; cz /= verts.length;
      const headWorld = worlds[jointNode];
      const dx = cx - headWorld[12];
      const dz = cz - headWorld[14];
      bearings.push((Math.atan2(dz, dx) * 180) / Math.PI);
      leverSum += Math.hypot(dx, dz);
      if (hiddenInClip && jointScale(headWorld) > HIDDEN_SCALE) hiddenInClip = false;
    }
    results.push({
      joint: name,
      hiddenInClip,
      leverM: leverSum / SAMPLES,
      ...circularMeanDeg(bearings),
    });
  }
  return results;
}

/** The Meshy-derived rigs carry a `headfront` marker bone hanging off each
 *  `Head`. It exists so the import scripts can read a heading without a mesh,
 *  and it is the SECOND, independent facing instrument this tree has. */
const HEAD_MARKER_RE = /(?:^|_)headfront$/;

export interface MarkerFacing {
  /** The marker bone read, e.g. `f0_headfront`. */
  readonly marker: string;
  /** Its parent -- the head joint the bearing is taken from. */
  readonly joint: string;
  readonly meanDeg: number;
  readonly minDeg: number;
  readonly maxDeg: number;
  readonly hiddenInClip: boolean;
}

/**
 * The same question `measureFacing` answers, asked of the RIG instead of the
 * MESH: the ground-plane bearing from a head joint to its own `headfront`
 * marker bone, sampled across the clip.
 *
 * **It exists to be disagreed with.** Task 2 built a pose that passed every
 * build-time check and was still wrong -- an aim distributed through
 * `Spine02` solved cleanly and put the weapon on the axis, while the exported
 * face read +15.2 against the arms-only +0.3. A spine roll tilts the head
 * rather than yawing it, and the head-forward vector carries a vertical
 * component (measured 0.0859 forward, 0.0311 up), so a roll rotates part of
 * that into a lateral component and swings the MESH bearing while the MARKER,
 * which lies along the head's own forward axis, barely moves. Neither
 * instrument can see that alone; the disagreement between them is the signal.
 * Nothing automated caught it at the time -- a by-hand comparison did.
 *
 * Not a replacement for `measureFacing` and must never become one: **`rig.py`
 * builds its head bone as a VERTICAL segment and ships no marker at all**, so
 * this reads nothing on the fifteen `kit.py` files -- the majority of the
 * roster, and the family that produced the `mortar_team` defect. It raises
 * there rather than returning an empty array.
 *
 * The head joint is the marker's own PARENT in the node hierarchy rather than
 * a name match, so a rig that renames its head bone still pairs correctly.
 */
export function measureMarkerFacing(
  path: string,
  clip: string,
  markerPattern: RegExp = HEAD_MARKER_RE
): MarkerFacing[] {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) parent[c] = i; });

  const markers = nodes
    .map((n, i) => ({ index: i, name: n.name ?? '' }))
    .filter((n) => markerPattern.test(n.name) && parent[n.index] >= 0);
  if (markers.length === 0) {
    throw new Error(
      `${path}: no node matching ${markerPattern} with a parent -- measureMarkerFacing needs one ` +
        `per figure (this rig family may not carry a head marker at all)`
    );
  }

  let clipData: { tracks: Map<string, Track>; start: number; end: number };
  try {
    clipData = readClip(glb, clip);
  } catch {
    throw new Error(`${path}: no clip "${clip}" -- measureMarkerFacing needs it`);
  }
  const { tracks, start, end } = clipData;

  return markers.map(({ index, name }) => {
    const head = parent[index];
    const bearings: number[] = [];
    let hiddenInClip = true;
    for (let s = 0; s < SAMPLES; s++) {
      const t = start + ((end - start) * s) / SAMPLES;
      const worlds = nodeWorlds(glb, tracks, t);
      const dx = worlds[index][12] - worlds[head][12];
      const dz = worlds[index][14] - worlds[head][14];
      bearings.push((Math.atan2(dz, dx) * 180) / Math.PI);
      if (hiddenInClip && jointScale(worlds[head]) > HIDDEN_SCALE) hiddenInClip = false;
    }
    return {
      marker: name,
      joint: nodes[head].name ?? '',
      hiddenInClip,
      ...circularMeanDeg(bearings),
    };
  });
}

export interface WeaponAxis {
  /** The firing-hand joint whose dominant vertices were read. */
  readonly joint: string;
  /** Circular mean of the sampled ground-plane bearings of the weapon's own
   *  long axis, degrees, `+X` = 0 and positive to the figure's left -- the
   *  same convention `measureFacing` reports in. */
  readonly meanDeg: number;
  readonly minDeg: number;
  readonly maxDeg: number;
  /** As `FigureFacing.hiddenInClip` -- this joint is scaled out of the clip,
   *  so the axis is of geometry the player never sees. */
  readonly hiddenInClip: boolean;
  /** How many vertices of the role the joint dominantly owns. A gate must
   *  assert this before believing the axis: a handful of cuff vertices has a
   *  principal direction too, and it is not a barrel. */
  readonly vertexCount: number;
  /** Mean peak-to-peak length of that cloud along its own first principal
   *  component, in metres -- the "is this a rifle?" number. A shipped
   *  assault rifle reads ~0.6 m; a bare forearm reads ~0.25. */
  readonly extentM: number;
  /**
   * How far ABOVE the ground plane the same oriented axis points, degrees,
   * `+` = muzzle up. Mean, then the two extremes, over the same samples.
   *
   * ## Why the bearing alone was not enough, measured rather than argued
   *
   * `meanDeg` is `atan2(dz, dx)` -- it PROJECTS the axis onto the ground and
   * throws this component away. So a weapon can point at the sky and read a
   * perfect `0.0` bearing, and that is not hypothetical: every `kit.py`
   * rifleman's `fire` clip levered its rifle out of the level carry `kit.py`
   * builds -- from **+2.47 deg** to a mean of **+17.0** with a peak of
   * **+25.6** -- held it there for the whole clip, and passed all 291
   * assertions in `mesh_gait.test.ts` at a bearing of `-0.0` with a spread of
   * `0.0`. It was found by putting `idle` and `fire` side by side as
   * pictures.
   *
   * Those are WORLD angles, off this function. The same defect photographs at
   * roughly 28 deg of screen slope in `idle` and 40 in `fire` through
   * `render_clip_pose.py`'s dimetric camera, which is where the "about 45
   * degrees" it was first reported as comes from: that camera roughly doubles
   * a small elevation. Quote the instrument, not the render, for a number.
   *
   * A plain arithmetic mean, not a circular one: elevation lives on
   * [-90, +90] and cannot wrap, so the wrap-around handling `circularMeanDeg`
   * exists for would be answering a question that is not asked here.
   */
  readonly elevationDeg: number;
  readonly elevationMinDeg: number;
  readonly elevationMaxDeg: number;
}

/**
 * Which way does each figure's WEAPON point during `clip`?
 *
 * ## Why this is geometry and not a bone direction
 *
 * Task 2 gated `fire`'s aim with the firing hand's own bone direction,
 * head -> tail, as a proxy for the barrel -- the best thing available at the
 * time, and honest about being a proxy. Measured against the rifle itself it
 * is systematically off: **4.1 deg on `idle`, 4.2 deg on `moveFire`, 7.6 deg
 * on `fire`** for `meshy_soldier.glb`, so the shipped barrel sits near +8.8
 * where the proxy reports +1.2. A proxy that is wrong by a rig-dependent
 * amount cannot be shared across rigs, and -- the part that matters -- it
 * cannot catch a weapon bound to the WRONG BONE, because it never looks at
 * the weapon at all.
 *
 * ## Method
 *
 * The vertices of `role` whose dominant skin influence (`WEIGHTS_0 > 0.5`)
 * is the matched joint, skinned through the live clip by the same
 * `computeSkinMats`/`skinPoint` blend every other reader here uses. Per
 * sampled instant: their covariance's first principal component (power
 * iteration, seeded from the covariance's own largest column so the seed
 * cannot be orthogonal to the answer), projected onto the ground plane and
 * read as `atan2(dz, dx)` -- and, since the projection throws away the one
 * dimension in which a rifle can be aimed at the sky while reading a perfect
 * bearing, `asin(dy)` beside it. See `WeaponAxis.elevationDeg`.
 *
 * **A principal component has no sign**, and the sign is chosen from the
 * cloud rather than from the bone: the axis is oriented toward whichever of
 * its two extreme points lies FURTHER from the hand joint. A rifle is
 * gripped behind its balance point, so that end is the muzzle. Orienting it
 * by the bone instead would put the proxy back into the answer through the
 * side door.
 *
 * ## Which role, and which joint
 *
 * Both are the caller's, because the two rig families in this tree disagree
 * and neither is wrong. On the Meshy bipeds the rifle is modelled but has no
 * `weapon` role -- `classify_vertex_roles` splits by base-colour texture and
 * the rifle is the same olive as the uniform (Task 2's report, F2) -- so the
 * cloud is `uniform` vertices on `*_RightHand`. On a `kit.py` team the rifle
 * IS its own `weapon` role and the rig has no hand bone at all, so it is
 * `weapon` on `*_forearm_R`. `vertexCount` and `extentM` are reported so a
 * caller can refuse a cloud that is not a weapon rather than take its
 * bearing on trust.
 *
 * Throws on a missing role, a missing clip or an unmatched joint, for the
 * reason `measureFacing` does: an empty result is a silent pass.
 */
export function measureWeaponAxis(
  path: string,
  role: string,
  clip: string,
  jointPattern: RegExp
): WeaponAxis[] {
  const { glb, pos, joints, weights, skin, ibm } = loadSkinnedRole(
    path,
    role,
    ' -- measureWeaponAxis needs it'
  );
  const nodes = glb.json.nodes ?? [];

  let clipData: { tracks: Map<string, Track>; start: number; end: number };
  try {
    clipData = readClip(glb, clip);
  } catch {
    throw new Error(`${path}: no clip "${clip}" -- measureWeaponAxis needs it`);
  }
  const { tracks, start, end } = clipData;

  const handJoints = skin.joints
    .map((jointNode, skinIndex) => ({ jointNode, skinIndex, name: nodes[jointNode]?.name ?? '' }))
    .filter((j) => jointPattern.test(j.name));
  if (handJoints.length === 0) {
    throw new Error(
      `${path}: no joint matching ${jointPattern} in the skin that drives "${role}" -- ` +
        `measureWeaponAxis needs one per figure (have ${skin.joints.length} joints)`
    );
  }

  const vertsForSkinIndex = new Map<number, number[]>();
  for (const { skinIndex } of handJoints) vertsForSkinIndex.set(skinIndex, []);
  for (let v = 0; v < pos.count; v++) {
    for (let k = 0; k < 4; k++) {
      if (weights.data[v * 4 + k] <= 0.5) continue;
      vertsForSkinIndex.get(joints.data[v * 4 + k])?.push(v);
    }
  }
  const empty = handJoints.filter((j) => (vertsForSkinIndex.get(j.skinIndex) ?? []).length === 0);
  if (empty.length === handJoints.length) {
    throw new Error(
      `${path}: every joint matching ${jointPattern} (${empty.map((j) => j.name).join(', ')}) owns ` +
        `no "${role}" vertex weighted above 0.5 -- measureWeaponAxis cannot read an axis without one`
    );
  }

  const results: WeaponAxis[] = [];
  for (const { jointNode, skinIndex, name } of handJoints) {
    const verts = vertsForSkinIndex.get(skinIndex) ?? [];
    if (verts.length === 0) continue;
    const bearings: number[] = [];
    const elevations: number[] = [];
    let extentSum = 0;
    let hiddenInClip = true;
    for (let s = 0; s < SAMPLES; s++) {
      const t = start + ((end - start) * s) / SAMPLES;
      const worlds = nodeWorlds(glb, tracks, t);
      const skinMats = computeSkinMats(skin, worlds, ibm);
      const pts = verts.map((v) => skinPoint(pos, joints, weights, v, skinMats));
      const axis = principalAxis(pts);
      const jointWorld = worlds[jointNode];
      const oriented = orientAwayFromJoint(axis, pts, [jointWorld[12], jointWorld[13], jointWorld[14]]);
      bearings.push((Math.atan2(oriented.dir[2], oriented.dir[0]) * 180) / Math.PI);
      // The component the bearing throws away. `oriented.dir` is unit length
      // by construction (`principalAxis` normalises and `orientAwayFromJoint`
      // only flips the sign), so this is the elevation directly; the clamp is
      // against float drift past +/-1 rather than against a real value.
      elevations.push(
        (Math.asin(Math.max(-1, Math.min(1, oriented.dir[1]))) * 180) / Math.PI
      );
      extentSum += oriented.extentM;
      if (hiddenInClip && jointScale(jointWorld) > HIDDEN_SCALE) hiddenInClip = false;
    }
    results.push({
      joint: name,
      hiddenInClip,
      vertexCount: verts.length,
      extentM: extentSum / SAMPLES,
      elevationDeg: elevations.reduce((a, b) => a + b, 0) / elevations.length,
      elevationMinDeg: Math.min(...elevations),
      elevationMaxDeg: Math.max(...elevations),
      ...circularMeanDeg(bearings),
    });
  }
  return results;
}

/** First principal component of a point cloud, by power iteration on its own
 *  covariance. Unit length, arbitrary sign -- see `orientAwayFromJoint`.
 *  Deterministic: the seed is the covariance's largest column, which cannot
 *  be orthogonal to the dominant eigenvector unless the covariance is zero. */
function principalAxis(pts: readonly (readonly [number, number, number])[]): [number, number, number] {
  const n = pts.length;
  let mx = 0, my = 0, mz = 0;
  for (const p of pts) { mx += p[0]; my += p[1]; mz += p[2]; }
  mx /= n; my /= n; mz /= n;
  const c = new Float64Array(9);
  for (const p of pts) {
    const dx = p[0] - mx, dy = p[1] - my, dz = p[2] - mz;
    c[0] += dx * dx; c[1] += dx * dy; c[2] += dx * dz;
    c[4] += dy * dy; c[5] += dy * dz;
    c[8] += dz * dz;
  }
  c[3] = c[1]; c[6] = c[2]; c[7] = c[5];
  let best = 0;
  for (let col = 1; col < 3; col++) {
    const norm = Math.hypot(c[col], c[3 + col], c[6 + col]);
    if (norm > Math.hypot(c[best], c[3 + best], c[6 + best])) best = col;
  }
  let vx = c[best], vy = c[3 + best], vz = c[6 + best];
  let len = Math.hypot(vx, vy, vz);
  if (len === 0) return [1, 0, 0];
  vx /= len; vy /= len; vz /= len;
  for (let i = 0; i < 64; i++) {
    const nx = c[0] * vx + c[1] * vy + c[2] * vz;
    const ny = c[3] * vx + c[4] * vy + c[5] * vz;
    const nz = c[6] * vx + c[7] * vy + c[8] * vz;
    len = Math.hypot(nx, ny, nz);
    if (len === 0) break;
    vx = nx / len; vy = ny / len; vz = nz / len;
  }
  return [vx, vy, vz];
}

/** Picks the sign of `axis` that points at whichever extreme of the cloud is
 *  further from `joint`, and returns the cloud's span along it. */
function orientAwayFromJoint(
  axis: readonly [number, number, number],
  pts: readonly (readonly [number, number, number])[],
  joint: readonly [number, number, number]
): { dir: [number, number, number]; extentM: number } {
  let lo = pts[0], hi = pts[0], sLo = Infinity, sHi = -Infinity;
  for (const p of pts) {
    const s = p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2];
    if (s < sLo) { sLo = s; lo = p; }
    if (s > sHi) { sHi = s; hi = p; }
  }
  const dHi = Math.hypot(hi[0] - joint[0], hi[1] - joint[1], hi[2] - joint[2]);
  const dLo = Math.hypot(lo[0] - joint[0], lo[1] - joint[1], lo[2] - joint[2]);
  const sign = dHi >= dLo ? 1 : -1;
  return { dir: [axis[0] * sign, axis[1] * sign, axis[2] * sign], extentM: sHi - sLo };
}

/**
 * Metres of ground a unit covers in one `move` cycle: its own
 * `mobility.speed_tiles_s` times the clip's own measured length times
 * `MESH_UNITS_PER_TILE`. Both inputs are read, never assumed -- the whole
 * point of the gate is that a walk is measured against the ground the sim
 * actually moves the unit over.
 */
export function groundPerCycleM(speedTilesPerSecond: number, clipSeconds: number): number {
  return speedTilesPerSecond * clipSeconds * MESH_UNITS_PER_TILE;
}


export interface HeldWeaponClearance {
  /** Weapon surface samples: every vertex the figure's `forearm_R` dominantly
   *  owns in a `weapon`/`metal` role, plus every edge between two of them at
   *  2 cm -- a tube is two rings with no vertex in its middle. */
  readonly samples: number;
  /** Instants of the clip at which the weapon was drawn (not scaled out). */
  readonly instants: number;
  /** The worst instant's count of samples inside the holder's own head,
   *  neck and torso, by generalised winding number (> 0.5). */
  readonly worstInside: number;
  /** The magazine's own counts, where they were asked for apart (`MountedPartSpec.magazineApart`). */
  readonly magazine?: Omit<HeldWeaponClearance, 'magazine'>;
}

/**
 * Does a held weapon pass through the body of the man holding it?
 *
 * PR #325 found at_team's Spike running through its gunner's head, and the
 * same defect on rpg_team, manpad_team and recoilless_team -- 520 to 1140
 * samples inside -- with every other gate in this file green, because none
 * of them puts the weapon and the body in the same question. This does, on
 * the exported bytes, through each clip's own skinning: the weapon's samples
 * (see `HeldWeaponClearance.samples`) against the triangles whose three
 * vertices `figure`'s `head`, `neck` or `spine` dominantly own, tested by
 * generalised winding number, which is robust on the cut pieces' open seams
 * where ray parity is not. `SAMPLES_HELD` instants per clip, ends included.
 *
 * Throws when no weapon vertex rides `${figure}_forearm_R` or no body
 * triangle rides its upper body: an empty measurement is a silent pass.
 */
export const SAMPLES_HELD = 9;

export function measureHeldWeaponInBody(path: string, clip: string, figure: string): HeldWeaponClearance {
  // Since the motion pass (5 Oct) a held weapon rides its own
  // `${figure}_weapon` bone, placed by the hold, rather than the forearm.
  const names = (readGlb(path).json.nodes ?? []).map((n) => n.name);
  const joint = names.includes(`${figure}_weapon`) ? `${figure}_weapon` : `${figure}_forearm_R`;
  return measureMountedPartInBody(path, clip, {
    roles: ['weapon', 'launcher', 'metal'],
    joint,
    bodyJoint: (name) => isTrunk(name, figure),
  });
}

/** A kit part mounted on one joint, against the body triangles another set
 *  of joints owns -- `measureHeldWeaponInBody` with the three choices
 *  exposed (B7 review): a pack on `spine` against its own torso, a mortar
 *  on `prop` against every crewman. */
export interface MountedPartSpec {
  /** Node names (roles) whose vertices count as the part when `joint` owns them. */
  readonly roles: readonly string[];
  /** The joint that must dominantly own a vertex for it to be part of the part. */
  readonly joint: string;
  /** Which dominant joints make a triangle "the body" the part must stay out of. */
  readonly bodyJoint: (jointName: string) => boolean;
  /** Which mesh nodes are body at all (default: every skinned node that is not the part). A file that carries an upgrade
   *  kit ships its kit as nodes too (`kit_uniform`): a part worn UNDER or ON the kit is read against the bare figure by
   *  leaving them out. */
  readonly bodyRole?: (role: string) => boolean;
  /** Instants read across the clip (default `SAMPLES_HELD`): a part that moves fast between them is read at every key. */
  readonly samples?: number;
  /** The part is a rifle that carries its magazine as a piece of its own (`magazinePiece`): the magazine is left out of the
   *  counts and gets its own, `magazine`. Throws where there is none, so a limit set on one cannot pass by reading the other. */
  readonly magazineApart?: boolean;
}

/** The least corner-to-corner size of a magazine as a loose piece of a rifle (m): the carbine's are 0.21 to 0.24, the next loose
 *  piece, a side of the sight, 0.11. `MAGAZINE_MIN_M` in `validate_mesh_assets.py` is the same rule's. */
const MAGAZINE_MIN_M = 0.15;

/** The vertices of a rifle's magazine, found by its part (GH-3112): faces that share a corner's place are one piece, the biggest
 *  piece is the rifle, and the magazine is the ONE other piece of at least `MAGAZINE_MIN_M`. Null where there is none, or two. */
export function magazinePiece(at: (v: number) => readonly number[], tris: readonly (readonly number[])[]): Set<number> | null {
  const up = new Map<string, string>();
  const root = (k: string): string => {
    let r = k;
    while (up.get(r) !== r) r = up.get(r)!;
    up.set(k, r);
    return r;
  };
  const key = (v: number): string => at(v).map((c) => Math.round(c * 2e4)).join();
  for (const t of tris) {
    const ks = t.map(key);
    for (const k of ks) if (!up.has(k)) up.set(k, k);
    for (const k of ks.slice(1)) up.set(root(k), root(ks[0]));
  }
  const pieces = new Map<string, number[]>();
  for (const t of tris) {
    const r = root(key(t[0]));
    pieces.set(r, [...(pieces.get(r) ?? []), ...t]);
  }
  const size = (vs: readonly number[]): number => {
    const ps = vs.map(at);
    return Math.hypot(...[0, 1, 2].map((k) => Math.max(...ps.map((q) => q[k])) - Math.min(...ps.map((q) => q[k]))));
  };
  const loose = [...pieces.values()].sort((a, b) => a.length - b.length).slice(0, -1).filter((p) => size(p) >= MAGAZINE_MIN_M);
  return loose.length === 1 ? new Set(loose[0]) : null;
}

export function measureMountedPartInBody(path: string, clip: string, spec: MountedPartSpec): HeldWeaponClearance {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const { tracks, start, end } = readClip(glb, clip);
  const hand = spec.joint;
  const roleSet = new Set(spec.roles);
  interface Part {
    pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null;
    verts: number[]; edges: [number, number][]; tris: [number, number, number][]; magazine?: Set<number>;
  }
  const weapon: Part[] = [];
  const body: Part[] = [];
  for (const node of nodes) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const skin = glb.json.skins?.[node.skin];
    if (!skin) continue;
    const role = node.name ?? meshes[node.mesh]?.name ?? '';
    const isWeapon = roleSet.has(role);
    for (const prim of meshes[node.mesh].primitives) {
      if (prim.indices === undefined) continue;
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
      const dom: string[] = [];
      for (let v = 0; v < pos.count; v++) {
        let best = -1, bw = 0;
        for (let k = 0; k < 4; k++) {
          const w = weights.data[v * 4 + k];
          if (w > bw) { bw = w; best = joints.data[v * 4 + k]; }
        }
        dom.push(best < 0 ? '' : (nodes[skin.joints[best]]?.name ?? ''));
      }
      const idx = readAccessor(glb, prim.indices).data;
      const tris: [number, number, number][] = [];
      for (let i = 0; i + 2 < idx.length; i += 3) tris.push([idx[i], idx[i + 1], idx[i + 2]]);
      if (isWeapon) {
        const keep = dom.map((d) => d === hand);
        const verts = dom.flatMap((d, v) => (d === hand ? [v] : []));
        if (verts.length === 0) continue;
        const magazine = spec.magazineApart ? magazinePiece((v) => [0, 1, 2].map((k) => pos.data[v * 3 + k]), tris.filter((t) => t.every((v) => keep[v]))) : undefined;
        if (magazine === null) throw new Error(`${path}: no magazine hangs on ${hand}`);
        const seen = new Set<string>();
        const edges: [number, number][] = [];
        for (const t of tris) {
          if (!keep[t[0]] || !keep[t[1]] || !keep[t[2]]) continue;
          for (const [a, b] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
            const key = a < b ? `${a}:${b}` : `${b}:${a}`;
            if (!seen.has(key)) { seen.add(key); edges.push([a, b]); }
          }
        }
        weapon.push({ pos, joints, weights, skin, ibm, verts, edges, tris: [], magazine });
      } else if (!spec.bodyRole || spec.bodyRole(role)) {
        const own = tris.filter((t) => spec.bodyJoint(dom[t[0]]) && spec.bodyJoint(dom[t[1]]) && spec.bodyJoint(dom[t[2]]));
        if (own.length) body.push({ pos, joints, weights, skin, ibm, verts: [], edges: [], tris: own });
      }
    }
  }
  if (weapon.length === 0) throw new Error(`${path}: no ${spec.roles.join('/')} vertex rides ${hand}`);
  if (body.length === 0) throw new Error(`${path}: no triangle rides the body joints named for ${hand}`);

  let worst = 0, instants = 0, samples = 0, magazineWorst = 0, magazineSamples = 0;
  const nS = spec.samples ?? SAMPLES_HELD;
  for (let s = 0; s < nS; s++) {
    const t = start + ((end - start) * s) / (nS - 1);
    const worlds = nodeWorlds(glb, tracks, t);
    const pts: [number, number, number][] = [];
    const ofMagazine: boolean[] = []; // `pts`' own, point for point (no edge joins two pieces)
    for (const p of weapon) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      const at = new Map<number, [number, number, number]>();
      const get = (v: number) => {
        let q = at.get(v);
        if (!q) { q = skinPoint(p.pos, p.joints, p.weights, v, mats); at.set(v, q); }
        return q;
      };
      for (const v of p.verts) { pts.push(get(v)); ofMagazine.push(p.magazine?.has(v) === true); }
      for (const [a, b] of p.edges) {
        const A = get(a), B = get(b);
        const n = Math.max(2, Math.floor(Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]) / 0.02));
        for (let k = 1; k < n; k++) {
          const u = k / n;
          pts.push([A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, A[2] + (B[2] - A[2]) * u]);
          ofMagazine.push(p.magazine?.has(a) === true);
        }
      }
    }
    // Scaled out (`down`/`wreck`, or a kneeler's `move`): nothing is drawn.
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const q of pts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
    if (Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 1e-3) continue;
    const triList: number[] = [];
    for (const p of body) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      // Each vertex is skinned once, not once per triangle that shares it.
      const skinned = new Map<number, [number, number, number]>();
      const at = (v: number): [number, number, number] => {
        let q = skinned.get(v);
        if (!q) { q = skinPoint(p.pos, p.joints, p.weights, v, mats); skinned.set(v, q); }
        return q;
      };
      for (const [a, b, c] of p.tris) triList.push(...at(a), ...at(b), ...at(c));
    }
    const soup = buildTriChunks(Float64Array.from(triList));
    const tri = soup.tri;
    lo = [Infinity, Infinity, Infinity]; hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], tri[i + k]); hi[k] = Math.max(hi[k], tri[i + k]); }
    if (Math.min(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 1e-3) continue;   // the holder is scaled out
    instants++;
    magazineSamples = ofMagazine.reduce((n, m) => n + Number(m), 0);
    samples = pts.length - magazineSamples;
    let inside = 0, magazineInside = 0;
    for (let i = 0; i < pts.length; i++) {
      const q = pts[i];
      // Outside the body's box the winding number is ~0; skip the sum.
      if (q[0] < lo[0] || q[1] < lo[1] || q[2] < lo[2] || q[0] > hi[0] || q[1] > hi[1] || q[2] > hi[2]) continue;
      if (!windingInside(q[0], q[1], q[2], soup)) continue;
      if (ofMagazine[i]) magazineInside++;
      else inside++;
    }
    worst = Math.max(worst, inside);
    magazineWorst = Math.max(magazineWorst, magazineInside);
  }
  return { samples, instants, worstInside: worst, ...(spec.magazineApart && { magazine: { samples: magazineSamples, instants, worstInside: magazineWorst } }) };
}

/** A Barnes-Hut tree over a triangle soup, flattened into typed arrays (node 0 is the root; `count` 0 when there is no
 *  triangle). Per node: the triangle range [a, b) in the reordered soup, the area-weighted centroid `c`, the summed area
 *  vector `s`, the first moment `m` (nine numbers, row-major: the sum over the triangles of N (g - c)^T, N a triangle's
 *  area vector and g its centroid; 0 on a flat node), the total area and the radius about `c`; `kids` is -1 on a leaf. */
export interface TriChunks {
  readonly tri: Float64Array;
  readonly count: number;
  readonly c: Float64Array;
  readonly s: Float64Array;
  readonly m: Float64Array;
  readonly area: Float64Array;
  readonly r: Float64Array;
  readonly ab: Int32Array;
  readonly kids: Int32Array;
  /** `windingInside`'s descent threshold, carried from one query to the next on this soup (see there). */
  tau: number;
}

/** Reorders the triangles by a recursive median split on the longest axis and
 *  builds a Barnes-Hut tree over them (leaves of <= 8), so far triangles can
 *  be summed by their far-field term instead of one by one. The split order is
 *  a strict total order (ties broken by index), so the permutation does not
 *  depend on the sort algorithm. */
export function buildTriChunks(flat: Float64Array): TriChunks {
  const n = flat.length / 9;
  const cap = Math.max(1, 2 * n);
  const out: TriChunks = {
    tri: flat, count: 0, c: new Float64Array(cap * 3), s: new Float64Array(cap * 3), m: new Float64Array(cap * 9),
    area: new Float64Array(cap),
    r: new Float64Array(cap), ab: new Int32Array(cap * 2), kids: new Int32Array(cap * 2), tau: FAR_NODE_BOUND,
  };
  if (n === 0) return out;
  const cen = new Float64Array(n * 3);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    cen[t * 3 + k] = (flat[t * 9 + k] + flat[t * 9 + 3 + k] + flat[t * 9 + 6 + k]) / 3;
  }
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  let ax = 0;
  const byAxis = (x: number, y: number): number => cen[x * 3 + ax] - cen[y * 3 + ax] || x - y;
  const split = (a: number, b: number): void => {
    if (b - a <= 8) return;
    let lx = Infinity, ly = Infinity, lz = Infinity, hx = -Infinity, hy = -Infinity, hz = -Infinity;
    for (let i = a; i < b; i++) {
      const o = order[i] * 3;
      const x = cen[o], y = cen[o + 1], z = cen[o + 2];
      if (x < lx) lx = x; if (x > hx) hx = x;
      if (y < ly) ly = y; if (y > hy) hy = y;
      if (z < lz) lz = z; if (z > hz) hz = z;
    }
    ax = 0;
    if (hy - ly > hx - lx) ax = 1;
    if (hz - lz > (ax === 0 ? hx - lx : hy - ly)) ax = 2;
    order.subarray(a, b).sort(byAxis);
    const m = (a + b) >> 1;
    split(a, m); split(m, b);
  };
  split(0, n);
  const tri = new Float64Array(flat.length);
  for (let i = 0; i < n; i++) tri.set(flat.subarray(order[i] * 9, order[i] * 9 + 9), i * 9);
  const { c, s, m: moments, area: areas, r: radii, ab, kids } = out;
  let count = 0;
  const make = (a: number, b: number): number => {
    const id = count++;
    let c0 = 0, c1 = 0, c2 = 0, s0 = 0, s1 = 0, s2 = 0, area = 0;
    for (let i = a; i < b; i++) {
      const o = i * 9;
      const ux = tri[o + 3] - tri[o], uy = tri[o + 4] - tri[o + 1], uz = tri[o + 5] - tri[o + 2];
      const vx = tri[o + 6] - tri[o], vy = tri[o + 7] - tri[o + 1], vz = tri[o + 8] - tri[o + 2];
      const nx = 0.5 * (uy * vz - uz * vy), ny = 0.5 * (uz * vx - ux * vz), nz = 0.5 * (ux * vy - uy * vx);
      const ar = Math.sqrt(nx * nx + ny * ny + nz * nz);
      s0 += nx; s1 += ny; s2 += nz; area += ar;
      c0 += ar * (tri[o] + tri[o + 3] + tri[o + 6]) / 3;
      c1 += ar * (tri[o + 1] + tri[o + 4] + tri[o + 7]) / 3;
      c2 += ar * (tri[o + 2] + tri[o + 5] + tri[o + 8]) / 3;
    }
    if (area > 0) { c0 /= area; c1 /= area; c2 /= area; } else { c0 = tri[a * 9]; c1 = tri[a * 9 + 1]; c2 = tri[a * 9 + 2]; }
    for (let k = 0; k < 9; k++) moments[id * 9 + k] = 0;
    for (let i = a; i < b; i++) {
      const o = i * 9;
      const ux = tri[o + 3] - tri[o], uy = tri[o + 4] - tri[o + 1], uz = tri[o + 5] - tri[o + 2];
      const vx = tri[o + 6] - tri[o], vy = tri[o + 7] - tri[o + 1], vz = tri[o + 8] - tri[o + 2];
      const nx = 0.5 * (uy * vz - uz * vy), ny = 0.5 * (uz * vx - ux * vz), nz = 0.5 * (ux * vy - uy * vx);
      const gx = (tri[o] + tri[o + 3] + tri[o + 6]) / 3 - c0;
      const gy = (tri[o + 1] + tri[o + 4] + tri[o + 7]) / 3 - c1;
      const gz = (tri[o + 2] + tri[o + 5] + tri[o + 8]) / 3 - c2;
      const q = id * 9;
      moments[q] += nx * gx; moments[q + 1] += nx * gy; moments[q + 2] += nx * gz;
      moments[q + 3] += ny * gx; moments[q + 4] += ny * gy; moments[q + 5] += ny * gz;
      moments[q + 6] += nz * gx; moments[q + 7] += nz * gy; moments[q + 8] += nz * gz;
    }
    let r = 0;
    for (let i = a; i < b; i++) for (let v = 0; v < 3; v++) {
      r = Math.max(r, Math.hypot(tri[i * 9 + v * 3] - c0, tri[i * 9 + v * 3 + 1] - c1, tri[i * 9 + v * 3 + 2] - c2));
    }
    c[id * 3] = c0; c[id * 3 + 1] = c1; c[id * 3 + 2] = c2;
    s[id * 3] = s0; s[id * 3 + 1] = s1; s[id * 3 + 2] = s2;
    areas[id] = area; radii[id] = r; ab[id * 2] = a; ab[id * 2 + 1] = b;
    if (b - a <= 8) { kids[id * 2] = -1; kids[id * 2 + 1] = -1; return id; }
    const m = (a + b) >> 1;
    const left = make(a, m);
    kids[id * 2] = left;
    kids[id * 2 + 1] = make(m, b);
    return id;
  };
  make(0, n);
  return { ...out, tri, count };
}

/** Per-node far-field acceptance, and the cap on the summed bound, under which a verdict is taken without the exact sum. */
const FAR_NODE_BOUND = 0.003;
const FAR_TOTAL_BOUND = 0.3;
/** The least `tau` a query hands on (see `windingInside`): ten doublings under `FAR_NODE_BOUND`. */
const TAU_FLOOR = FAR_NODE_BOUND / 1024;

/** Scratch for `windingInside`, grown to the largest tree seen: the descent stack and the accepted-node heap. */
let WI_STACK = new Int32Array(64);
let WI_HEAP = new Int32Array(64);
let WI_HEAP_E = new Float64Array(64);
let WI_HEAP_F = new Float64Array(64);
const WI_FAR = new Float64Array(2);

/** `windingNumber(p, all) > 0.5`, decided exactly. A node far from `p`
 *  (d > 2.5 r from its area-weighted centroid) contributes its far-field
 *  term: the integral of n.K(x), K(x) = (x-p)/|x-p|^3, Taylor-expanded about
 *  c to first order, (S.D/d^3 + tr(M J)) / 4 pi with D = c - p, M the node's
 *  first moment (`TriChunks.m`) and J = I/d^3 - 3 D D^T/d^5 the kernel's
 *  gradient at c. The error is the second-order remainder, at most
 *  3 area r^2 / (d-r)^4 (the third derivative of 1/|y| is at most 6/|y|^4),
 *  and is bounded by twice that, 6 area r^2 / (d-r)^4 / 4 pi. The first
 *  version (to 22 Nov 2026) took that bound with the dipole term S.D/d^3
 *  alone, leaving out tr(M J): right for a flat node (M = 0), but a small
 *  curved node far away then errs by its first-order part, which falls as
 *  d^-3, not d^-4 (`mesh_gait.winding.test.ts` measured a node of the mortar
 *  gunner's trunk at d = 32 r 2.1x over its bound, and five verdicts flipped
 *  on samples 2e-9 from 0.5 once a tau floor let such nodes in; no gate row
 *  read differently). A far node is accepted only while its
 *  own bound is under `FAR_NODE_BOUND`, and a verdict is taken only while
 *  the summed bound is under `FAR_TOTAL_BOUND` and the estimate lies further
 *  than it from the 0.5 threshold.
 *
 *  Speed (the Mortar Team gate, 22 Nov 2026; `launcher_clearance.test.ts`'s
 *  carbine rows ran 90-103 s each against a 120 s timeout). The first
 *  version walked depth-first, spent the 0.3 budget on whatever far nodes it
 *  met first and summed every node after that exactly (the mounted mortar:
 *  every query hit the cap, and 72% of the soup was summed exactly), and
 *  redid the whole soup exactly whenever the estimate lay within its bound
 *  of 0.5 (49% of the carbine queries: the welded shell is open, so a sample
 *  beside the chest reads 0.2-0.8, which a 0.3 bound cannot place). Now a
 *  far node is accepted while its own bound is under `tau` (at most
 *  `FAR_NODE_BOUND`), and while no verdict can be taken the accepted node
 *  with the LARGEST bound is opened (its children taken on the same terms, a
 *  leaf summed exactly), until one can -- or until nothing is left to open,
 *  when the exact sum over the whole soup decides. `tau` starts each query
 *  where the last one on this soup ended (the next sample is the part's next
 *  2 cm), which only moves work between the descent and the openings; it is
 *  floored at `TAU_FLOOR`, because a node of zero area or radius (a collapsed
 *  fold) has a bound of exactly 0 and, left on top of the heap, would set
 *  tau to 0 for the rest of the instant (nothing accepted, every triangle
 *  summed exactly: speed, never the verdict). Same
 *  kernel, same bound, same two limits, the same rule for taking a verdict:
 *  what changed is which nodes are opened, and that a sample near 0.5 is
 *  placed by a tighter bound before the whole sum is paid for. */
export function windingInside(px: number, py: number, pz: number, soup: TriChunks): boolean {
  const nNodes = soup.count;
  if (nNodes === 0) return false;
  if (WI_STACK.length < nNodes) {
    WI_STACK = new Int32Array(nNodes);
    WI_HEAP = new Int32Array(nNodes);
    WI_HEAP_E = new Float64Array(nNodes);
    WI_HEAP_F = new Float64Array(nNodes);
  }
  const stack = WI_STACK, heap = WI_HEAP, heapE = WI_HEAP_E, heapF = WI_HEAP_F;
  const { tri, ab, kids } = soup;
  const tau = soup.tau;
  let exact = 0, far = 0, bound = 0, heapN = 0, sp = 0, opened = false;
  stack[sp++] = 0;
  for (;;) {
    // Descend: a far node within the per-node bound joins the heap; a near one is opened; a near leaf is summed exactly.
    while (sp > 0) {
      const nd = stack[--sp];
      if (farTerm(soup, nd, px, py, pz, tau, WI_FAR)) {
        const f = WI_FAR[0], e = WI_FAR[1];
        far += f; bound += e;
        // push onto the max-heap by bound
        let i = heapN++;
        while (i > 0) {
          const up = (i - 1) >> 1;
          if (heapE[up] >= e) break;
          heap[i] = heap[up]; heapE[i] = heapE[up]; heapF[i] = heapF[up];
          i = up;
        }
        heap[i] = nd; heapE[i] = e; heapF[i] = f;
        continue;
      }
      const left = kids[nd * 2];
      if (left >= 0) { stack[sp++] = left; stack[sp++] = kids[nd * 2 + 1]; continue; }
      exact += windingSpan(px, py, pz, tri, ab[nd * 2] * 9, ab[nd * 2 + 1] * 9);
    }
    const sum = exact + far;
    // (the 1e-9 keeps a verdict off the float noise of the running add-and-remove sums)
    if (bound < FAR_TOTAL_BOUND && Math.abs(sum - 0.5) > bound + 1e-9) {
      // The next sample is the weapon's next 2 cm: start its descent where this one ended.
      // (floored: a node of zero area or radius has a bound of exactly 0, and a tau of 0 accepts nothing and doubles to 0)
      soup.tau = Math.max(TAU_FLOOR, opened ? (heapN > 0 ? heapE[0] : tau) : Math.min(FAR_NODE_BOUND, 2 * tau));
      return sum > 0.5;
    }
    if (heapN === 0) break;
    opened = true;
    // Open the accepted node with the largest bound: take its term out and descend into it.
    const nd = heap[0];
    far -= heapF[0]; bound -= heapE[0];
    heapN--;
    if (heapN > 0) {
      const lastN = heap[heapN], lastE = heapE[heapN], lastF = heapF[heapN];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= heapN) break;
        const m = l + 1 < heapN && heapE[l + 1] > heapE[l] ? l + 1 : l;
        if (heapE[m] <= lastE) break;
        heap[i] = heap[m]; heapE[i] = heapE[m]; heapF[i] = heapF[m];
        i = m;
      }
      heap[i] = lastN; heapE[i] = lastE; heapF[i] = lastF;
    }
    const left = kids[nd * 2];
    if (left >= 0) { stack[sp++] = left; stack[sp++] = kids[nd * 2 + 1]; }
    else exact += windingSpan(px, py, pz, tri, ab[nd * 2] * 9, ab[nd * 2 + 1] * 9);
  }
  // Everything is open and the sum sits on the threshold: the exact sum, in soup order, decides.
  return windingNumber([px, py, pz], tri) > 0.5;
}

/** Node `nd`'s far-field term and its error bound at p (see `windingInside`), written to `out` as [f, e], when the
 *  node is far from p (d > 2.5 r) and its bound is under `tau`; false, and `out` untouched, otherwise. The one place
 *  either is computed: the oracle spec reads every node through it with tau = Infinity. */
function farTerm(soup: TriChunks, nd: number, px: number, py: number, pz: number, tau: number, out: Float64Array): boolean {
  const { c, s, m, area, r } = soup;
  const dx = c[nd * 3] - px, dy = c[nd * 3 + 1] - py, dz = c[nd * 3 + 2] - pz;
  const d2 = dx * dx + dy * dy + dz * dz;
  const rr = r[nd];
  if (!(d2 > 6.25 * rr * rr)) return false;
  const d = Math.sqrt(d2);
  const g = d - rr, g2 = g * g;
  const e = (6 * area[nd] * rr * rr) / (g2 * g2 * 4 * Math.PI);
  if (!(e < tau)) return false;
  // the dipole term S.D/d^3, plus the first-order term tr(M J), J = I/d^3 - 3 D D^T/d^5 (D = c - p)
  const q = nd * 9;
  const dmd = dx * (m[q] * dx + m[q + 1] * dy + m[q + 2] * dz) + dy * (m[q + 3] * dx + m[q + 4] * dy + m[q + 5] * dz)
    + dz * (m[q + 6] * dx + m[q + 7] * dy + m[q + 8] * dz);
  out[0] = (s[nd * 3] * dx + s[nd * 3 + 1] * dy + s[nd * 3 + 2] * dz + (m[q] + m[q + 4] + m[q + 8]) - (3 * dmd) / d2)
    / (d2 * d * 4 * Math.PI);
  out[1] = e;
  return true;
}

/** Generalised winding number of `p` against a flat triangle list (nine
 *  numbers a triangle): the solid angle each subtends, summed, over 4 pi. */
function windingNumber(p: readonly number[], tri: Float64Array): number {
  return windingSpan(p[0], p[1], p[2], tri, 0, tri.length);
}

/** The same sum over `tri[from, to)`, with no subarray allocated per call. */
function windingSpan(px: number, py: number, pz: number, tri: Float64Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i += 9) {
    const ax = tri[i] - px, ay = tri[i + 1] - py, az = tri[i + 2] - pz;
    const bx = tri[i + 3] - px, by = tri[i + 4] - py, bz = tri[i + 5] - pz;
    const cx = tri[i + 6] - px, cy = tri[i + 7] - py, cz = tri[i + 8] - pz;
    const la = Math.sqrt(ax * ax + ay * ay + az * az), lb = Math.sqrt(bx * bx + by * by + bz * bz),
      lc = Math.sqrt(cx * cx + cy * cy + cz * cz);
    const det = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    const den = la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (bx * cx + by * cy + bz * cz) * la
      + (cx * ax + cy * ay + cz * az) * lb;
    sum += 2 * Math.atan2(det, den);
  }
  return sum / (4 * Math.PI);
}

/** Test hook, for `mesh_gait.winding.test.ts` only (PR 1731's follow-up): the tree, the bounded inside test, the exact
 *  sum it must agree with and the per-node far term, so an oracle can ask both the same question on samples chosen next
 *  to 0.5 and hold every node's bound against that node's exact sum. The gates reach `windingInside` only through the
 *  `measure*` functions. */
export const WINDING_TEST_HOOK = { buildTriChunks, windingInside, windingNumber, farTerm, FAR_NODE_BOUND, TAU_FLOOR } as const;

export interface ArmClearance {
  /** Arm vertices: every non-weapon vertex `figure`'s `upperarm_*` or
   *  `forearm_*` dominantly owns. */
  readonly samples: number;
  /** Instants of the clip at which the figure was drawn (not scaled out). */
  readonly instants: number;
  /** The worst instant's count of arm vertices inside the same figure's own
   *  head, neck and torso, by generalised winding number (> 0.5). */
  readonly worstInside: number;
}

/**
 * How deep does a figure's own arm sit inside his own upper body?
 *
 * #327 seated the launchers on the shoulder and re-seated both gunner arms
 * rigidly with `_two_bone`; its census recorded the arms going deeper into
 * the torso (rpg 223 -> 391 arm vertices inside). `measureHeldWeaponInBody`
 * cannot see that: there the part and the body are told apart by ROLE, and
 * an arm and a torso share the `uniform` role. Here they are told apart by
 * JOINT alone -- arm joints against `head`/`neck`/`spine` -- with the
 * `weapon`/`metal` roles excluded, so the tube riding `forearm_R` is not
 * counted as arm. Vertices only (an arm is dense; a tube is not), at
 * `SAMPLES_HELD` instants, ends included.
 *
 * Throws when no arm vertex or no body triangle is found for `figure`: an
 * empty measurement is a silent pass.
 */
export function measureArmInBody(path: string, clip: string, figure: string): ArmClearance {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const { tracks, start, end } = readClip(glb, clip);
  const armRe = new RegExp(`^${figure}_(upperarm|forearm)_[LR]$`);
  const isBody = (n: string) => isTrunk(n, figure);
  interface Part {
    pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null;
    verts: number[]; tris: [number, number, number][];
  }
  const parts: Part[] = [];
  let armCount = 0, bodyCount = 0;
  for (const node of nodes) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const skin = glb.json.skins?.[node.skin];
    if (!skin) continue;
    // The kit's skins (`kit_uniform`, `kit_weapon`) are gear, not the body: their spine- and head-bound triangles must not join the
    // soup the arms are read against (the v7 review, 9 Nov: the kit swap alone moved f1 / f2 kneelIn from 639 / 736 to 457 / 514).
    if ((node.name ?? '').startsWith('kit_')) continue;
    const role = node.name ?? meshes[node.mesh]?.name ?? '';
    const held = role === 'weapon' || role === 'metal' || role === 'launcher';
    for (const prim of meshes[node.mesh].primitives) {
      if (prim.indices === undefined) continue;
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
      const dom: string[] = [];
      for (let v = 0; v < pos.count; v++) {
        let best = -1, bw = 0;
        for (let k = 0; k < 4; k++) {
          const w = weights.data[v * 4 + k];
          if (w > bw) { bw = w; best = joints.data[v * 4 + k]; }
        }
        dom.push(best < 0 ? '' : (nodes[skin.joints[best]]?.name ?? ''));
      }
      const verts = held ? [] : dom.flatMap((d, v) => (armRe.test(d) ? [v] : []));
      const idx = readAccessor(glb, prim.indices).data;
      const tris: [number, number, number][] = [];
      for (let i = 0; i + 2 < idx.length; i += 3) {
        if (isBody(dom[idx[i]]) && isBody(dom[idx[i + 1]]) && isBody(dom[idx[i + 2]])) tris.push([idx[i], idx[i + 1], idx[i + 2]]);
      }
      armCount += verts.length;
      bodyCount += tris.length;
      if (verts.length || tris.length) parts.push({ pos, joints, weights, skin, ibm, verts, tris });
    }
  }
  if (armCount === 0) throw new Error(`${path}: no arm vertex rides ${figure}'s arm joints`);
  if (bodyCount === 0) throw new Error(`${path}: no triangle rides ${figure}'s head, neck or spine`);

  let worst = 0, instants = 0;
  for (let s = 0; s < SAMPLES_HELD; s++) {
    const t = start + ((end - start) * s) / (SAMPLES_HELD - 1);
    const worlds = nodeWorlds(glb, tracks, t);
    const pts: [number, number, number][] = [];
    const tri: number[] = [];
    for (const p of parts) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      for (const v of p.verts) pts.push(skinPoint(p.pos, p.joints, p.weights, v, mats));
      for (const [a, b, c] of p.tris) {
        tri.push(...skinPoint(p.pos, p.joints, p.weights, a, mats), ...skinPoint(p.pos, p.joints, p.weights, b, mats),
          ...skinPoint(p.pos, p.joints, p.weights, c, mats));
      }
    }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], tri[i + k]); hi[k] = Math.max(hi[k], tri[i + k]); }
    if (Math.min(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 1e-3) continue;   // scaled out
    instants++;
    const soup = buildTriChunks(Float64Array.from(tri));
    let inside = 0;
    for (const q of pts) {
      if (q[0] < lo[0] || q[1] < lo[1] || q[2] < lo[2] || q[0] > hi[0] || q[1] > hi[1] || q[2] > hi[2]) continue;
      if (windingInside(q[0], q[1], q[2], soup)) inside++;
    }
    worst = Math.max(worst, inside);
  }
  return { samples: armCount, instants, worstInside: worst };
}

/** A triangle with a side over this gets its centre tested too, metres. */
const CENTRE_EDGE_M = 0.05;
/** One point is tested per bone per cube of this side: a dense hand is thousands of vertices in a few centimetres. */
const POINT_CELL_M = 0.015;

/** The distance from `p` to the nearest of a flat triangle list (nine numbers a triangle). */
function distanceToSoup(p: readonly number[], tri: readonly number[]): number {
  let best = Infinity;
  const d2 = (x: number, y: number, z: number): number => (x - p[0]) ** 2 + (y - p[1]) ** 2 + (z - p[2]) ** 2;
  for (let i = 0; i < tri.length; i += 9) {
    const ax = tri[i], ay = tri[i + 1], az = tri[i + 2];
    const ux = tri[i + 3] - ax, uy = tri[i + 4] - ay, uz = tri[i + 5] - az;
    const vx = tri[i + 6] - ax, vy = tri[i + 7] - ay, vz = tri[i + 8] - az;
    const wx = p[0] - ax, wy = p[1] - ay, wz = p[2] - az;
    const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
    const wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz;
    const den = uu * vv - uv * uv;
    // The foot of the perpendicular, when it falls inside the triangle; else the nearest of the three sides.
    const s = den > 1e-18 ? (vv * wu - uv * wv) / den : -1, t = den > 1e-18 ? (uu * wv - uv * wu) / den : -1;
    if (s >= 0 && t >= 0 && s + t <= 1) {
      best = Math.min(best, d2(ax + s * ux + t * vx, ay + s * uy + t * vy, az + s * uz + t * vz));
      continue;
    }
    for (let e = 0; e < 3; e++) {
      const j = i + e * 3, k = i + ((e + 1) % 3) * 3;
      const ex = tri[k] - tri[j], ey = tri[k + 1] - tri[j + 1], ez = tri[k + 2] - tri[j + 2];
      const len = ex * ex + ey * ey + ez * ez;
      const f = len > 0 ? Math.min(1, Math.max(0, ((p[0] - tri[j]) * ex + (p[1] - tri[j + 1]) * ey + (p[2] - tri[j + 2]) * ez) / len)) : 0;
      best = Math.min(best, d2(tri[j] + f * ex, tri[j + 1] + f * ey, tri[j + 2] + f * ez));
    }
  }
  return Math.sqrt(best);
}

/** The index of the triangle of a flat triangle list nearest `p`. */
function nearestTriangle(p: readonly number[], tri: readonly number[]): number {
  let best = Infinity, at = -1;
  for (let i = 0; i * 9 < tri.length; i++) {
    const d = distanceToSoup(p, tri.slice(i * 9, i * 9 + 9));
    if (d < best) [best, at] = [d, i];
  }
  return at;
}

export interface MenClash {
  /** The one that is inside: a figure prefix, or `prop` (the launcher). */
  readonly part: string;
  /** What it is inside. */
  readonly inside: string;
  /** The worst instant's count of `part`'s vertices and triangle centres inside `inside`. */
  readonly count: number;
  readonly atS: number;
  /** That instant's count by the bone each point rides. */
  readonly bones: Readonly<Record<string, number>>;
  /** At that instant, how far the deepest of those points is from `inside`'s surface, metres. */
  readonly depthM: number;
}

export interface MenClashes {
  /** Figures drawn at one instant or more. */
  readonly men: readonly string[];
  /** Instants read: every key of the clip. */
  readonly instants: number;
  /** Points tested at the first instant, all men and the launcher together. */
  readonly samples: number;
  /** Every pair with a count above 0, worst first. */
  readonly clashes: readonly MenClash[];
}

/**
 * Is one man of a team inside another, or inside the launcher? (GH-3133: the ATGM Cell's pinned huddle put the second
 * man's thigh and shin through the gunner's.) `measureArmInBody` reads one man against himself; this reads each man
 * against every other and against the `prop` joint's mesh, by generalised winding number (> 0.5), on every key of the
 * clip, one point per bone per `POINT_CELL_M` cube. A man is every vertex one of his `<prefix>_` joints dominantly owns, gear included, the `kit_` upgrade
 * skins excluded; the points are his vertices, and the centres of his triangles with a side over `CENTRE_EDGE_M` (a
 * low-poly limb can pierce between its vertices). `gripOf` is the gunner whose grip is not a finding: his forearms and
 * hands may be inside the launcher, and the launcher inside them.
 */
export function measureMenClash(path: string, clip: string, gripOf?: string): MenClashes {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const { tracks } = readClip(glb, clip);
  const jointNames = new Set((glb.json.skins ?? []).flatMap((s) => s.joints.map((j) => nodes[j]?.name ?? '')));
  const figures = [...jointNames]
    .map((n) => /^(.*)_root$/.exec(n)?.[1])
    .filter((p): p is string => p !== undefined && !p.endsWith('_death') && jointNames.has(`${p}_spine`));
  if (figures.length === 0) throw new Error(`${path}: no figure (a <prefix>_root with a spine) to read`);
  const ownerOf = (joint: string): string | undefined => (joint === 'prop' ? 'prop' : figures.find((f) => joint.startsWith(`${f}_`)));

  interface Part {
    pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null;
    dom: string[]; tris: [number, number, number][];
  }
  const parts: Part[] = [];
  for (const node of nodes) {
    if (node.mesh === undefined || node.skin === undefined || (node.name ?? '').startsWith('kit_')) continue;
    const skin = glb.json.skins?.[node.skin];
    if (!skin) continue;
    for (const prim of meshes[node.mesh].primitives) {
      if (prim.indices === undefined) continue;
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
      const dom: string[] = [];
      for (let v = 0; v < pos.count; v++) {
        let best = -1, bw = 0;
        for (let k = 0; k < 4; k++) {
          const w = weights.data[v * 4 + k];
          if (w > bw) { bw = w; best = joints.data[v * 4 + k]; }
        }
        dom.push(best < 0 ? '' : (nodes[skin.joints[best]]?.name ?? ''));
      }
      const idx = readAccessor(glb, prim.indices).data;
      const tris: [number, number, number][] = [];
      for (let i = 0; i + 2 < idx.length; i += 3) tris.push([idx[i], idx[i + 1], idx[i + 2]]);
      parts.push({ pos, joints, weights, skin, ibm, dom, tris });
    }
  }

  const keys = [...new Set([...tracks.values()].flatMap((t) => Array.from(t.times)))].sort((a, b) => a - b);
  const times = keys;
  if (times.length === 0) throw new Error(`${path}: ${clip} has no key`);
  const men = new Set<string>();
  const worst = new Map<string, Omit<MenClash, 'depthM'> & { at: [number, number, number][]; tri: number[] }>();
  const HANDS = /_(forearm|hand)_[LR]$/;
  let samples = 0;
  const longest = (a: number[], b: number[], c: number[]): number =>
    Math.max(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2]), Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
  for (const [s, t] of times.entries()) {
    const worlds = nodeWorlds(glb, tracks, t);
    interface Body { pts: { q: [number, number, number]; bone: string }[]; tri: number[]; triBone: string[]; lo: number[]; hi: number[] }
    const bodies = new Map<string, Body>();
    const bodyOf = (o: string): Body => {
      let b = bodies.get(o);
      if (!b) bodies.set(o, (b = { pts: [], tri: [], triBone: [], lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }));
      return b;
    };
    for (const p of parts) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      const at = p.dom.map((_, v) => skinPoint(p.pos, p.joints, p.weights, v, mats));
      for (const [v, joint] of p.dom.entries()) {
        const o = ownerOf(joint);
        if (!o) continue;
        const b = bodyOf(o);
        b.pts.push({ q: at[v], bone: joint });
        for (let k = 0; k < 3; k++) { b.lo[k] = Math.min(b.lo[k], at[v][k]); b.hi[k] = Math.max(b.hi[k], at[v][k]); }
      }
      for (const [a, b, c] of p.tris) {
        const o = ownerOf(p.dom[a]);
        if (!o || ownerOf(p.dom[b]) !== o || ownerOf(p.dom[c]) !== o) continue;
        const body = bodyOf(o);
        body.tri.push(...at[a], ...at[b], ...at[c]);
        body.triBone.push(p.dom[a]);
        if (longest(at[a], at[b], at[c]) > CENTRE_EDGE_M) body.pts.push({
          q: [(at[a][0] + at[b][0] + at[c][0]) / 3, (at[a][1] + at[b][1] + at[c][1]) / 3, (at[a][2] + at[b][2] + at[c][2]) / 3],
          bone: p.dom[a],
        });
      }
    }
    // A man or a launcher scaled out of this clip is a point: nothing of his is drawn.
    for (const [o, b] of bodies) if (Math.max(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], b.hi[2] - b.lo[2]) < 0.05) bodies.delete(o);
    for (const b of bodies.values()) {
      const cells = new Set<string>();
      b.pts = b.pts.filter(({ q, bone }) => {
        const cell = `${bone} ${Math.floor(q[0] / POINT_CELL_M)} ${Math.floor(q[1] / POINT_CELL_M)} ${Math.floor(q[2] / POINT_CELL_M)}`;
        if (cells.has(cell)) return false;
        cells.add(cell);
        return true;
      });
    }
    for (const [o, b] of bodies) {
      if (o !== 'prop') men.add(o);
      if (s === 0) samples += b.pts.length;
    }
    for (const [inside, target] of bodies) {
      if (target.tri.length === 0) continue;
      let soup: TriChunks | undefined;
      for (const [part, body] of bodies) {
        if (part === inside) continue;
        let count = 0;
        const hit: [number, number, number][] = [];
        const bones: Record<string, number> = {};
        for (const { q, bone } of body.pts) {
          if (q[0] < target.lo[0] || q[1] < target.lo[1] || q[2] < target.lo[2]) continue;
          if (q[0] > target.hi[0] || q[1] > target.hi[1] || q[2] > target.hi[2]) continue;
          if (inside === 'prop' && part === gripOf && HANDS.test(bone)) continue;
          soup ??= buildTriChunks(Float64Array.from(target.tri));
          if (!windingInside(q[0], q[1], q[2], soup)) continue;
          // The grip read from the other side: the launcher in the gunner's own forearm or hand.
          if (part === 'prop' && inside === gripOf && HANDS.test(target.triBone[nearestTriangle(q, target.tri)])) continue;
          count++;
          hit.push(q);
          bones[bone] = (bones[bone] ?? 0) + 1;
        }
        const key = `${part} in ${inside}`;
        if (count > (worst.get(key)?.count ?? 0)) worst.set(key, { part, inside, count, atS: t, bones, at: hit, tri: target.tri });
      }
    }
  }
  const clashes = [...worst.values()]
    .map(({ at, tri, ...c }) => ({ ...c, depthM: at.reduce((m, q) => Math.max(m, distanceToSoup(q, tri)), 0) }))
    .sort((a, b) => b.count - a.count);
  return { men: [...men].sort(), instants: times.length, samples, clashes };
}

/**
 * How much a figure's UPPER BODY moves over a clip, measured off the bytes:
 * the B7 regression's instrument (2026-10-05).
 *
 * B7 replaced three motion-captured bipeds with rig.py figures whose `move`
 * locks the torso to the pelvis -- legs and arms swing, the body above the
 * belt rides along rigid. Nothing gated that: every gait check reads boots.
 * Two numbers per figure, both from the pelvis joint and the head joint alone
 * (rig.py's `<p>_pelvis`/`<p>_head`, or a supplied biped's `<p>_Hips`/
 * `<p>_Head`, so the same instrument reads the pre-B7 files it is calibrated
 * on):
 *
 *  - `leanRangeDeg`: the peak-to-peak swing of the pelvis-to-head line's
 *    angle from vertical in the forward plane (+X forward, +Y up) -- the
 *    torso pitching through the stride;
 *  - `headSwayM`: the head's horizontal excursion RELATIVE TO THE PELVIS
 *    (the hypotenuse of its forward and lateral peak-to-peak), so the root's
 *    own travel and bob do not count.
 *
 * A figure whose pelvis is scaled out of the clip (a corpse, a hidden walker
 * or kneeler) is reported `hiddenInClip` and its numbers are zero.
 */
export interface UpperBodyMotion {
  readonly figure: string;
  readonly hiddenInClip: boolean;
  readonly leanRangeDeg: number;
  readonly headSwayM: number;
}

export function measureUpperBodyMotion(path: string, clip: string): UpperBodyMotion[] {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const { tracks, start, end } = readClip(glb, clip);
  const figures: { figure: string; pelvis: number; head: number }[] = [];
  for (let i = 0; i < names.length; i++) {
    const m = /^(.+)_(pelvis|Hips)$/.exec(names[i]);
    if (!m) continue;
    const head = names.findIndex((n) => n === `${m[1]}_${m[2] === 'Hips' ? 'Head' : 'head'}`);
    if (head >= 0) figures.push({ figure: m[1], pelvis: i, head });
  }
  if (figures.length === 0) throw new Error(`${path}: no pelvis/head joint pair -- measureUpperBodyMotion needs one per figure`);
  const range = (a: number[]): number => maxOf(a) - minOf(a);
  return figures.map(({ figure, pelvis, head }) => {
    const lean: number[] = [];
    const fx: number[] = [];
    const fz: number[] = [];
    let hidden = true;
    for (let s = 0; s <= SAMPLES; s++) {
      const w = nodeWorlds(glb, tracks, start + ((end - start) * s) / SAMPLES);
      if (jointScale(w[pelvis]) <= HIDDEN_SCALE) continue;
      hidden = false;
      const dx = w[head][12] - w[pelvis][12];
      const dy = w[head][13] - w[pelvis][13];
      const dz = w[head][14] - w[pelvis][14];
      lean.push((Math.atan2(dx, dy) * 180) / Math.PI);
      fx.push(dx);
      fz.push(dz);
    }
    if (hidden) return { figure, hiddenInClip: true, leanRangeDeg: 0, headSwayM: 0 };
    return { figure, hiddenInClip: false, leanRangeDeg: range(lean), headSwayM: Math.hypot(range(fx), range(fz)) };
  });
}

/**
 * Ground a clip's PLANTED feet cover per cycle (the motion pass, 5 Oct).
 *
 * `strideM` used to be one boot's forward peak-to-peak travel, read as the
 * ground covered per cycle. It is not: a planted foot sweeps back only while
 * it is on the ground, a fraction of the cycle, so the ground per cycle is
 * that sweep divided by the stance fraction -- and the rate match played
 * every walker's legs 1.8-2.9x too fast for their stride (the motion
 * checkpoint, finding #3). What a rate match must divide by is the speed of
 * the foot that is on the ground.
 *
 * Every boot vertex a foot joint carries (`*_shin_L`/`*_shin_R`), at every
 * sample: its backward speed, weighted by how near the ground it is -- 1 at
 * the clip's lowest sole, falling to 0 at `PLANTED_FADE_M` above it. Material
 * points, because a rigid boot rolls heel to toe and its LOWEST point travels
 * forward while nothing slides. All feet pooled, every figure. `tools/src/meshes/motion/stride.ts`'s `plantedSpeed` is the same
 * rule over gltf-transform; this one reads the bytes with this module's own
 * skinning, and the gait gate's foot-skate oracle is a third, per-sample
 * measure, so no two of them share code.
 */
export const PLANTED_FADE_M = 0.012;
export const PLANTED_SAMPLES = 120;

export interface PlantedGround {
  readonly groundPerCycleM: number;
  readonly clipSeconds: number;
  readonly feet: number;
}

export function measurePlantedGround(path: string, clip: string): PlantedGround {
  const { glb, pos, joints, weights, skin, ibm } = loadSkinnedRole(path, 'boot');
  const { tracks, start, end } = readClip(glb, clip);
  const names = (glb.json.nodes ?? []).map((n) => n.name ?? '');
  const groups = new Map<number, number[]>();
  for (let i = 0; i < pos.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (weights.data[i * 4 + k] > weights.data[i * 4 + best]) best = k;
    const node = skin.joints[joints.data[i * 4 + best]];
    // The shin carries the boot on rig.py's rigs; since the motion pass the
    // foot below an ankle does (`motion/feet.ts`). A captured biped's own
    // foot bones count too.
    if (!/(_shin_[LR]|_foot_[LR]|^(Left|Right)(Foot|ToeBase))$/.test(names[node] ?? '')) continue;
    if (!groups.has(node)) groups.set(node, []);
    groups.get(node)!.push(i);
  }
  const n = PLANTED_SAMPLES;
  const dt = (end - start) / n;
  const idx = [...groups.values()].flat();
  const frames: [number, number, number][][] = [];
  for (let s = 0; s <= n; s++) {
    const mats = computeSkinMats(skin, nodeWorlds(glb, tracks, start + s * dt), ibm);
    frames.push(idx.map((v) => skinPoint(pos, joints, weights, v, mats)));
  }
  let ground = Infinity;
  for (const f of frames) for (const p of f) ground = Math.min(ground, p[1]);
  let num = 0;
  let den = 0;
  for (let s = 0; s < n; s++) {
    for (let i = 0; i < idx.length; i++) {
      const a = frames[s][i];
      const b = frames[s + 1][i];
      const w = Math.max(0, 1 - ((a[1] + b[1]) / 2 - ground) / PLANTED_FADE_M) ** 2;
      if (w <= 0) continue;
      num += w * (-(b[0] - a[0]) / dt);
      den += w;
    }
  }
  const feet = groups.size;
  const speed = den > 0 ? num / den : NaN;
  return { groundPerCycleM: speed * (end - start), clipSeconds: end - start, feet };
}

/**
 * Foot skate, per figure: how fast a foot that is ON THE GROUND moves over
 * it once the clip is played the way the renderer plays it -- the gait gate's
 * oracle (the motion pass, 5 Oct).
 *
 * The body is taken to move at `speedMetresPerSecond` along +X and the clip
 * to play at `timeScale` (the caller passes the renderer's own
 * `gaitTimeScale`, so a declaration the renderer would misread is judged as
 * it would be drawn). Every boot vertex of a figure (the vertices its own
 * `*_shin_*`/`*_foot_*` joints carry, or a biped's `*Foot`/`*ToeBase`) whose
 * height is within `SKATE_CONTACT_M` of that figure's lowest boot point at
 * that instant is a vertex on the ground, and its world speed is its
 * clip-local forward velocity times `timeScale` plus the body's. The reading
 * is the MEDIAN of those speeds, over the body's speed: 0 for a planted foot,
 * 1 for a foot gliding along with the body, past 1 for one treadmilling
 * backwards faster than the ground passes (the defect: 1.86 on inf_squad
 * before the pass, measured by the motion checkpoint).
 *
 * Deliberately not `measurePlantedGround`'s rule (a pooled, weighted mean of
 * the backward speed): per figure, per sample, a hard contact test and a
 * median, so the two can disagree and the gate is not a declaration graded
 * by its own arithmetic.
 */
export const SKATE_CONTACT_M = 0.015;

export interface FigureSkate {
  readonly figure: string;
  readonly skate: number;
  readonly samples: number;
}

export function measureFootSkate(
  path: string,
  clip: string,
  speedMetresPerSecond: number,
  timeScale: number
): FigureSkate[] {
  const { glb, pos, joints, weights, skin, ibm } = loadSkinnedRole(path, 'boot');
  const { tracks, start, end } = readClip(glb, clip);
  const names = (glb.json.nodes ?? []).map((n) => n.name ?? '');
  const figureOf = (n: string): string | null => {
    const m = /^(.*)_(shin|foot)_[LR]$/.exec(n);
    if (m) return m[1];
    return /^(Left|Right)(Foot|ToeBase)$/.test(n) ? '(biped)' : null;
  };
  const byFigure = new Map<string, number[]>();
  for (let i = 0; i < pos.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (weights.data[i * 4 + k] > weights.data[i * 4 + best]) best = k;
    const f = figureOf(names[skin.joints[joints.data[i * 4 + best]]] ?? '');
    if (f === null || /death/.test(f)) continue;
    if (!byFigure.has(f)) byFigure.set(f, []);
    byFigure.get(f)!.push(i);
  }
  const n = 64;
  const dtClip = (end - start) / n;
  const out: FigureSkate[] = [];
  const frames: Map<string, [number, number, number][][]> = new Map([...byFigure.keys()].map((f) => [f, []]));
  for (let s = 0; s <= n; s++) {
    const mats = computeSkinMats(skin, nodeWorlds(glb, tracks, start + s * dtClip), ibm);
    for (const [f, idx] of byFigure) frames.get(f)!.push(idx.map((v) => skinPoint(pos, joints, weights, v, mats)));
  }
  for (const [f, fr] of frames) {
    // A figure scaled out of this clip (a hidden walker or kneeler) has
    // every boot vertex at one point: it is not on the ground, it is gone.
    const spread = maxOf(fr[0].map((p) => p[1])) - minOf(fr[0].map((p) => p[1]));
    if (spread < 1e-4) continue;
    // The ground is the figure's lowest boot point over the whole cycle, not
    // at each instant: in a run's flight phase the lowest point is in the
    // air, and counting it as "on the ground" reads a sprinter's airborne
    // feet as gliding (measured: 1.0 on a planted charge_squad).
    const ground = minOf(fr.flatMap((f) => f.map((p) => p[1])));
    const speeds: number[] = [];
    for (let s = 0; s < n; s++) {
      const a = fr[s];
      const b = fr[s + 1];
      for (let i = 0; i < a.length; i++) {
        if (a[i][1] - ground > SKATE_CONTACT_M || b[i][1] - ground > SKATE_CONTACT_M) continue;
        const local = (b[i][0] - a[i][0]) / (dtClip / timeScale);
        speeds.push(Math.abs(local + speedMetresPerSecond));
      }
    }
    speeds.sort((x, y) => x - y);
    out.push({
      figure: f,
      skate: speeds.length ? speeds[Math.floor(speeds.length / 2)] / speedMetresPerSecond : NaN,
      samples: speeds.length,
    });
  }
  return out;
}

/**
 * The hold, read off the bytes (the motion pass, 5 Oct): is each hand ON the
 * weapon, and is the eye over the bore?
 *
 * Every mesh of the file is skinned at `SAMPLES_HOLD` instants. For figure
 * `prefix`: the weapon is every `weapon`-role vertex its `${prefix}_weapon`
 * joint (or, on a rig the pass did not touch, its `_forearm_R`) dominantly
 * owns; a HAND is the outermost tenth of the vertices a forearm owns (the
 * vertices furthest from that forearm's own joint), non-weapon; the eye is
 * the centroid of the `face` vertices its head owns. Reported per instant,
 * worst case:
 *
 *   handGapM      for each forearm, the distance from its hand's centroid to
 *                 the nearest weapon vertex; the WORSE of the two hands (on a
 *                 fused Meshy figure, the hand bone's vertices are the hand)
 *   eyeAboveBoreM how far the eye sits above the weapon's own long axis
 *                 (the first principal component of its vertices), at the
 *                 point under the eye -- the cheek weld
 *
 * Before the pass a rifleman's support hand read 0.36-0.54 m off his weapon
 * and his eye 0.54-0.71 m above it (the motion checkpoint, finding #1).
 */
export const SAMPLES_HOLD = 7;

export interface HoldReading {
  readonly handGapM: number;
  readonly eyeAboveBoreMin: number;
  readonly eyeAboveBoreMax: number;
  readonly instants: number;
}

export function measureHold(path: string, clip: string, prefix: string): HoldReading {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const wName = names.includes(`${prefix}_weapon`) ? `${prefix}_weapon` : `${prefix}_forearm_R`;
  // A FUSED figure (`rl_hands.source` "meshy", GH-746): Meshy sculpted the fist closed on the gun and the importer skinned
  // it rigidly to `{p}_hand_{L|R}`, so the forearm's outermost tenth is the cuff 6-10 cm BEHIND the fist (it read 0.101-
  // 0.102 m off the gun in fire on the 9 Nov bytes, the fists themselves on it). On such a file the hand is the hand
  // bone's own vertices; every other file keeps the forearm-tenth reading this gate was calibrated on.
  const fused = ((glb.json.scenes?.[0] as { extras?: { rl_hands?: { source?: string } } } | undefined)?.extras?.rl_hands?.source) === 'meshy';
  const { tracks, start, end } = readClip(glb, clip);
  type Pick = { pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null; role: string; idx: Map<string, number[]> };
  const picks: Pick[] = [];
  nodes.forEach((n) => {
    if (n.mesh === undefined || n.skin === undefined) return;
    const mesh = meshes[n.mesh];
    const role = ((n as { extras?: { rl_role?: string } }).extras?.rl_role ?? mesh.name ?? '') as string;
    const skin = glb.json.skins![n.skin];
    const prim = mesh.primitives[0];
    const pick: Pick = {
      pos: readAccessor(glb, prim.attributes.POSITION),
      joints: readAccessor(glb, prim.attributes.JOINTS_0),
      weights: readAccessor(glb, prim.attributes.WEIGHTS_0),
      skin,
      ibm: skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices),
      role,
      idx: new Map(),
    };
    for (let i = 0; i < pick.pos.count; i++) {
      let b = 0;
      for (let k = 1; k < 4; k++) if (pick.weights.data[i * 4 + k] > pick.weights.data[i * 4 + b]) b = k;
      const jn = names[skin.joints[pick.joints.data[i * 4 + b]]];
      // One joint can carry both a hand and the weapon (an untouched rig's
      // `_forearm_R`), so the role decides, then the joint.
      let key: string | null = null;
      if (role === 'weapon' || role === 'launcher') key = jn === wName ? 'weapon' : null;
      else if (role === 'face') key = jn === `${prefix}_head` ? 'face' : null;
      else if (role !== 'metal' && !fused && (jn === `${prefix}_forearm_L` || jn === `${prefix}_forearm_R`)) key = jn;
      else if (role !== 'metal' && fused && (jn === `${prefix}_hand_L` || jn === `${prefix}_hand_R`)) key = jn;
      if (!key) continue;
      if (!pick.idx.has(key)) pick.idx.set(key, []);
      pick.idx.get(key)!.push(i);
    }
    if (pick.idx.size) picks.push(pick);
  });
  let handGap = 0;
  let eyeLo = Infinity;
  let eyeHi = -Infinity;
  let instants = 0;
  for (let s = 0; s < SAMPLES_HOLD; s++) {
    const t = start + ((end - start) * s) / Math.max(1, SAMPLES_HOLD - 1);
    const worlds = nodeWorlds(glb, tracks, t);
    const pts = new Map<string, [number, number, number][]>();
    for (const p of picks) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      for (const [k, idx] of p.idx) {
        if (!pts.has(k)) pts.set(k, []);
        for (const i of idx) pts.get(k)!.push(skinPoint(p.pos, p.joints, p.weights, i, mats));
      }
    }
    const weapon = pts.get('weapon') ?? [];
    if (weapon.length < 30) continue;
    // A figure scaled out of the clip collapses to a point: not drawn.
    const span = maxOf(weapon.map((q) => q[1])) - minOf(weapon.map((q) => q[1]));
    if (span < 1e-4) continue;
    instants++;
    for (const side of ['L', 'R']) {
      const jn = `${prefix}_${fused ? 'hand' : 'forearm'}_${side}`;
      const hp = pts.get(jn) ?? [];
      if (hp.length < 8) throw new Error(`${path}: ${jn} owns ${hp.length} hand vertices`);
      const m = worlds[names.indexOf(jn)];
      const elbow = [m[12], m[13], m[14]];
      const d = hp.map((q) => Math.hypot(q[0] - elbow[0], q[1] - elbow[1], q[2] - elbow[2]));
      const cut = fused ? -Infinity : [...d].sort((a, b) => a - b)[Math.floor(d.length * 0.9)];
      const far = hp.filter((_, i) => d[i] >= cut);
      const c = [0, 1, 2].map((k) => far.reduce((a, q) => a + q[k], 0) / far.length);
      let best = Infinity;
      for (const w of weapon) best = Math.min(best, Math.hypot(w[0] - c[0], w[1] - c[1], w[2] - c[2]));
      handGap = Math.max(handGap, best);
    }
    const face = pts.get('face') ?? [];
    if (face.length) {
      const eye = [0, 1, 2].map((k) => face.reduce((a, q) => a + q[k], 0) / face.length);
      const c = [0, 1, 2].map((k) => weapon.reduce((a, q) => a + q[k], 0) / weapon.length);
      let v = [1, 0.1, 0.05];
      for (let it = 0; it < 48; it++) {
        const nv = [0, 0, 0];
        for (const q of weapon) {
          const d = [q[0] - c[0], q[1] - c[1], q[2] - c[2]];
          const dot = d[0] * v[0] + d[1] * v[1] + d[2] * v[2];
          for (let k = 0; k < 3; k++) nv[k] += d[k] * dot;
        }
        const l = Math.hypot(nv[0], nv[1], nv[2]);
        v = nv.map((x) => x / l);
      }
      const along = (eye[0] - c[0]) * v[0] + (eye[1] - c[1]) * v[1] + (eye[2] - c[2]) * v[2];
      const above = eye[1] - (c[1] + v[1] * along);
      eyeLo = Math.min(eyeLo, above);
      eyeHi = Math.max(eyeHi, above);
    }
  }
  return { handGapM: handGap, eyeAboveBoreMin: eyeLo, eyeAboveBoreMax: eyeHi, instants };
}


/**
 * Each of `prefix`'s fists against a part that is not his `_weapon`: the at_team spotter's raised binoculars and his
 * slung carbine (GH-1847). The fist is `measureHold`'s hand, the centroid of the outermost tenth of the vertices a
 * forearm owns, and the part is every vertex of `roles` that `joint` dominantly owns; per side, the WORST instant's
 * distance from the fist to the part's nearest vertex. Throws on an empty part or hand: an empty reading is a silent
 * pass.
 */
export function measureFistsOnPart(
  path: string, clip: string, prefix: string, joint: string, roles: readonly string[]
): { L: number; R: number; instants: number } {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const { tracks, start, end } = readClip(glb, clip);
  type Pick = { pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null; idx: Map<string, number[]>; tris: [number, number, number][] };
  const picks: Pick[] = [];
  const roleSet = new Set(roles);
  nodes.forEach((n) => {
    if (n.mesh === undefined || n.skin === undefined) return;
    const mesh = meshes[n.mesh];
    const role = ((n as { extras?: { rl_role?: string } }).extras?.rl_role ?? mesh.name ?? '') as string;
    const skin = glb.json.skins![n.skin];
    for (const prim of mesh.primitives) {
      const pick: Pick = {
        pos: readAccessor(glb, prim.attributes.POSITION), joints: readAccessor(glb, prim.attributes.JOINTS_0),
        weights: readAccessor(glb, prim.attributes.WEIGHTS_0), skin,
        ibm: skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices), idx: new Map(), tris: [],
      };
      for (let i = 0; i < pick.pos.count; i++) {
        let b = 0;
        for (let k = 1; k < 4; k++) if (pick.weights.data[i * 4 + k] > pick.weights.data[i * 4 + b]) b = k;
        const jn = names[skin.joints[pick.joints.data[i * 4 + b]]];
        let key: string | null = null;
        if (roleSet.has(role) && jn === joint) key = 'part';
        else if (role !== 'metal' && role !== 'weapon' && role !== 'launcher' && (jn === `${prefix}_forearm_L` || jn === `${prefix}_forearm_R`)) key = jn;
        if (!key) continue;
        if (!pick.idx.has(key)) pick.idx.set(key, []);
        pick.idx.get(key)!.push(i);
      }
      const own = new Set(pick.idx.get('part') ?? []);
      if (own.size && prim.indices !== undefined) {
        const ix = readAccessor(glb, prim.indices).data;
        for (let k = 0; k + 2 < ix.length; k += 3) if (own.has(ix[k]) && own.has(ix[k + 1]) && own.has(ix[k + 2])) pick.tris.push([ix[k], ix[k + 1], ix[k + 2]]);
      }
      if (pick.idx.size) picks.push(pick);
    }
  });
  const out = { L: 0, R: 0, instants: 0 };
  for (let s = 0; s < SAMPLES_HOLD; s++) {
    const t = start + ((end - start) * s) / Math.max(1, SAMPLES_HOLD - 1);
    const worlds = nodeWorlds(glb, tracks, t);
    const pts = new Map<string, [number, number, number][]>();
    const faces: [V3t, V3t, V3t][] = [];
    for (const p of picks) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      for (const [k, idx] of p.idx) {
        if (!pts.has(k)) pts.set(k, []);
        for (const i of idx) pts.get(k)!.push(skinPoint(p.pos, p.joints, p.weights, i, mats));
      }
      for (const t of p.tris) faces.push([skinPoint(p.pos, p.joints, p.weights, t[0], mats), skinPoint(p.pos, p.joints, p.weights, t[1], mats), skinPoint(p.pos, p.joints, p.weights, t[2], mats)]);
    }
    if (faces.length < 16) throw new Error(`${path}: ${clip}: ${faces.length} ${roles.join('/')} triangles ride ${joint}`);
    out.instants++;
    for (const side of ['L', 'R'] as const) {
      const jn = `${prefix}_forearm_${side}`;
      const hp = pts.get(jn) ?? [];
      if (hp.length < 8) throw new Error(`${path}: ${jn} owns ${hp.length} hand vertices`);
      const m = worlds[names.indexOf(jn)];
      const d = hp.map((q) => Math.hypot(q[0] - m[12], q[1] - m[13], q[2] - m[14]));
      const cut = [...d].sort((a, b) => a - b)[Math.floor(d.length * 0.9)];
      const far = hp.filter((_, i) => d[i] >= cut);
      const c = [0, 1, 2].map((k) => far.reduce((a, q) => a + q[k], 0) / far.length);
      let best = Infinity;
      for (const [a, b, cc] of faces) best = Math.min(best, pointTriDist(c as V3t, a, b, cc));
      out[side] = Math.max(out[side], best);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The grip, per clip (GH-826 step 2). The review's `gripan.py`, ported, and independent of the motion pass: it reads the
// posed vertices of the hand bones and the weapon cloud out of the bytes, and shares no arithmetic with `hold.ts`.
//
// Two readings of each hand, because the spec's limits were written in the review's terms and the fit in the hand's:
//
//   review   the hand's centroid (posed vertices of the hand bone) against the weapon as the REVIEW defines it: the
//            firing hand against the pistol grip's centroid, the support hand against the nearest handguard vertex.
//            Needs no hand bone, so it reads a Meshy claw too (`fallbackWristT`): the failing input on today's bytes.
//   station  the hand's reference point (a literal, in the hand's own frame) against the station (a literal, in the
//            carbine part's frame, carried onto the figure's weapon cloud by a Horn fit against the part's own bytes).
//            Reads only a figure that carries the reshaped part and hand bones.
// ---------------------------------------------------------------------------------------------------------------------

type V3t = [number, number, number];
const vsub = (a: V3t, b: V3t): V3t => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vdot = (a: V3t, b: V3t): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlen = (a: V3t): number => Math.hypot(a[0], a[1], a[2]);
const vcross = (a: V3t, b: V3t): V3t => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The hand's channel axes in the hand's own frame (literals): the fist's finger-curl axis, the support palm's bore axis. */
export const GRIP_CHANNEL_LOCAL: V3t = [1, 0, 0];
export const SUPPORT_CHANNEL_LOCAL: V3t = [0.8192, 0.5736, 0];
/** The hand's reference points in the hand's own frame (literals): the closed grip's palm axis point, the support palm's. */
export const GRIP_REF_LOCAL: V3t = [-0.012, 0.078, -0.0315];
export const SUPPORT_REF_LOCAL: V3t = [0, 0.07, -0.0492];
/** The stations in the carbine part's frame (x forward along the bore, y across, z up; metres), literals. */
export const GRIP_STATION_PART: V3t = [-0.1619, -0.0034, -0.0983];
export const SUPPORT_STATION_PART: V3t = [0.115, -0.0034, 0.0014];
/** The grip's axis in the part frame, top to bottom (the 20 degree rake). */
export const GRIP_AXIS_PART: V3t = [-0.342, 0, -0.9397];
/** A palm-side vertex: past the wrist plane (local y > 0) on the palm's side of its mid-plane (local z < 0). */
export const CONTACT_RADIUS_M = 0.008;

export interface GripOptions {
  /** The bone side of the firing hand ('L' is the anatomical right). */
  readonly shootSide?: 'L' | 'R';
  /** Samples per second: 60, and 120 for the kneel transitions. */
  readonly hz?: number;
  /** A figure with no hand bones: the forearm's vertices past this many metres along the elbow-to-tip axis are the hand. */
  readonly fallbackWristT?: { readonly L: number; readonly R: number };
  /** The reshaped carbine part, to carry the stations onto the figure's weapon. */
  readonly partPath?: string;
  /** The file as already read (a fixture with its hierarchy edited): `path` then only names it in errors. */
  readonly glb?: GlbFile;
  /** Pitch the spine this many degrees about its own lateral axis at every instant, as the runtime's recoil does after the
   *  mixer (`squad-motion.ts`, `recoilAt`): everything under the spine moves with it, and nothing else. */
  readonly spinePitchDeg?: number;
  /** Read the weapon inside the glove the way this instrument first did: each weapon triangle's first vertex and its centroid,
   *  and nothing else. The handguard's triangles run 100 mm and more, so the support fingers were never sampled (R2 review, 1 Nov
   *  2026: 2.0 mm read, 8.3 mm real). Off by default; kept so a test can show the old sampler missing what the new one finds. */
  readonly sparseWeaponSamples?: boolean;
  /** Called once per hand per instant with that instant's readings (a debugging aid, and the report's per-frame table). */
  readonly trace?: (t: number, hand: 'fire' | 'support', r: { stationM: number; axisDeg: number; contact: number; wristOverDeg: number }) => void;
}

export interface GripHand {
  /** Worst over the clip, the review's reading: centroid to the grip's centroid (firing) / nearest handguard vertex (support). */
  readonly reviewGapM: number;
  /** Worst over the clip: the hand's reference point to its station, metres. Null when the figure has no hand bones. */
  readonly stationGapM: number | null;
  /** Worst over the clip: the hand's channel axis against the grip axis (firing) or the bore (support), degrees. */
  readonly axisDeg: number | null;
  /** Lowest over the clip: the fraction, by area, of the palm-side surface within CONTACT_RADIUS_M of the weapon. */
  readonly contact: number | null;
  /** Lowest over the clip: the same, counted in vertices (the spec's own words). */
  readonly contactVerts: number | null;
  /** Worst over the clip: the deepest a weapon surface point sits inside the hand, metres. */
  readonly depthM: number | null;
  /** Where the hand's centroid sits along the weapon (0 butt, 1 muzzle): lowest and highest over the clip. */
  readonly sMin: number;
  readonly sMax: number;
  /** Worst over the clip: how far the wrist bends past its anatomical limit, degrees. */
  readonly wristOverDeg: number | null;
}

export interface GripReading {
  readonly instants: number;
  readonly fire: GripHand;
  readonly support: GripHand;
  /** The weapon's frame as the review reads it: where the pistol grip's centroid sits (s), and the handguard window. */
  readonly frame: { readonly gripS: number; readonly lengthM: number; readonly handguardFrom: number };
}

export function pointTriDist(p: V3t, a: V3t, b: V3t, c: V3t): number {
  // Ericson, Real-Time Collision Detection, closest point on a triangle
  const ab = vsub(b, a), ac = vsub(c, a), ap = vsub(p, a);
  const d1 = vdot(ab, ap), d2 = vdot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return vlen(ap);
  const bp = vsub(p, b);
  const d3 = vdot(ab, bp), d4 = vdot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return vlen(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return vlen(vsub(p, [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v])); }
  const cp = vsub(p, c);
  const d5 = vdot(ab, cp), d6 = vdot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return vlen(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return vlen(vsub(p, [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w])); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return vlen(vsub(p, [b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w])); }
  const den = 1 / (va + vb + vc);
  const v = vb * den, w = vc * den;
  return vlen(vsub(p, [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]));
}

/** Möller-Trumbore, t > 0 only. */
function rayHitsTri(o: V3t, d: V3t, a: V3t, b: V3t, c: V3t): boolean {
  const e1 = vsub(b, a), e2 = vsub(c, a);
  const h = vcross(d, e2);
  const det = vdot(e1, h);
  if (Math.abs(det) < 1e-14) return false;
  const f = 1 / det;
  const sv = vsub(o, a);
  const u = f * vdot(sv, h);
  if (u < 0 || u > 1) return false;
  const q = vcross(sv, e1);
  const v = f * vdot(d, q);
  if (v < 0 || u + v > 1) return false;
  return f * vdot(e2, q) > 1e-9;
}
/** Three directions no mesh edge here is aligned with. */
const INSIDE_RAYS: V3t[] = [[0.5773, 0.5774, 0.5775], [-0.3714, 0.5571, 0.7428], [0.2673, -0.5345, 0.8018]];


function percentile(xs: readonly number[], q: number): number {
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(q * (a.length - 1))))];
}

function rigidInverse(m: Mat4): Mat4 {
  const r = new Float64Array(16);
  const sc = [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[j * 4 + i] = m[i * 4 + j] / (sc[i] * sc[i]);
  r[12] = -(r[0] * m[12] + r[4] * m[13] + r[8] * m[14]);
  r[13] = -(r[1] * m[12] + r[5] * m[13] + r[9] * m[14]);
  r[14] = -(r[2] * m[12] + r[6] * m[13] + r[10] * m[14]);
  r[15] = 1;
  return r;
}
const xfPoint = (m: Mat4, p: V3t): V3t => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];
const xfDir = (m: Mat4, p: V3t): V3t => {
  const o: V3t = [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]];
  const l = vlen(o) || 1;
  return [o[0] / l, o[1] / l, o[2] / l];
};

/** Horn's closed-form rigid fit of corresponding points A -> B: rotation (row-major) and translation, and the rms residual. */
function hornFit(A: readonly V3t[], B: readonly V3t[]): { R: number[][]; t: V3t; rms: number } {
  const n = A.length;
  const ca: V3t = [0, 0, 0], cb: V3t = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { ca[k] += A[i][k] / n; cb[k] += B[i][k] / n; }
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += (A[i][r] - ca[r]) * (B[i][c] - cb[c]);
  const [Sxx, Sxy, Sxz] = S[0], [Syx, Syy, Syz] = S[1], [Szx, Szy, Szz] = S[2];
  const N = [
    [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
    [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
    [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
    [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
  ];
  const shift = N.reduce((m, r) => m + r.reduce((a, v) => a + Math.abs(v), 0), 0);
  let q = [1, 0.1, 0.2, 0.3];
  for (let it = 0; it < 400; it++) {
    const w = [0, 1, 2, 3].map((i) => N[i].reduce((a, v, j) => a + v * q[j], 0) + shift * q[i]);
    const l = Math.hypot(w[0], w[1], w[2], w[3]);
    q = w.map((v) => v / l);
  }
  const [w, x, y, z] = q;
  const R = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
  const ap = (v: V3t): V3t => [0, 1, 2].map((r) => R[r][0] * v[0] + R[r][1] * v[1] + R[r][2] * v[2]) as V3t;
  const t: V3t = [cb[0] - ap(ca)[0], cb[1] - ap(ca)[1], cb[2] - ap(ca)[2]];
  let sse = 0;
  for (let i = 0; i < n; i++) { const m = ap(A[i]); sse += (m[0] + t[0] - B[i][0]) ** 2 + (m[1] + t[1] - B[i][1]) ** 2 + (m[2] + t[2] - B[i][2]) ** 2; }
  return { R, t, rms: Math.sqrt(sse / n) };
}

/** The weapon's frame by PCA, down from the aim pose and the butt the end nearer the face (the review's `weapon_frame`). */
function readWeaponFrame(W: V3t[], downRest: V3t, headRest: V3t): {
  axis: V3t; centre: V3t; L: number; grip: V3t | null; hgPts: V3t[]; hgFrom: number; s: (p: V3t) => number;
} {
  const n = W.length;
  const centre: V3t = [0, 0, 0];
  for (const p of W) for (let k = 0; k < 3; k++) centre[k] += p[k] / n;
  let ax = principalAxis(W);
  if (vdot(vsub(headRest, centre), ax) > 0) ax = [-ax[0], -ax[1], -ax[2]];
  const dd0 = vdot(downRest, ax);
  const dd: V3t = [downRest[0] - dd0 * ax[0], downRest[1] - dd0 * ax[1], downRest[2] - dd0 * ax[2]];
  const dl = vlen(dd);
  const up: V3t = [-dd[0] / dl, -dd[1] / dl, -dd[2] / dl];
  const X = W.map((p) => vsub(p, centre));
  const t = X.map((x) => vdot(x, ax));
  const y = X.map((x) => vdot(x, up));
  const t0 = minOf(t), L = maxOf(t) - t0;
  const sOf = t.map((v) => (v - t0) / L);
  const nb = 50;
  const low: number[] = new Array(nb).fill(NaN);
  for (let i = 0; i < nb; i++) {
    const ys: number[] = [];
    for (let k = 0; k < n; k++) if (sOf[k] >= i / nb && sOf[k] < (i + 1) / nb) ys.push(y[k]);
    if (ys.length > 5) low[i] = percentile(ys, 0.01);
  }
  const base = percentile(low.filter((v) => !Number.isNaN(v)), 0.5);
  const prot = low.map((v) => !Number.isNaN(v) && base - v > 0.035 * Math.max(1, L / 0.8));
  const runs: [number, number][] = [];
  for (let i = 0; i < nb;) {
    if (prot[i]) { let j = i; while (j + 1 < nb && prot[j + 1]) j++; runs.push([i, j]); i = j + 1; } else i++;
  }
  const kept = runs.filter((r) => (r[0] + r[1]) / 2 / nb > 0.12 && (r[0] + r[1]) / 2 / nb < 0.75);
  let grip: V3t | null = null;
  if (kept.length) {
    const r = kept[0];
    const pts = W.filter((_, k) => sOf[k] >= r[0] / nb && sOf[k] < (r[1] + 1) / nb && y[k] < base);
    if (pts.length) {
      grip = [0, 0, 0];
      for (const p of pts) for (let k = 0; k < 3; k++) grip[k] += p[k] / pts.length;
    }
  }
  const hgFrom = Math.max(kept.length ? (kept[kept.length - 1][1] + 1) / nb + 0.02 : 0.5, 0.45);
  const hgPts = W.filter((_, k) => sOf[k] >= hgFrom && sOf[k] <= 0.88);
  return { axis: ax, centre, L, grip, hgPts, hgFrom, s: (p) => (vdot(vsub(p, centre), ax) - t0) / L };
}

export function measureGrip(path: string, clip: string, prefix: string, opts: GripOptions = {}): GripReading {
  const shootSide = opts.shootSide ?? 'L';
  const hz = opts.hz ?? 60;
  const glb = opts.glb ?? readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const nodeOf = (nm: string): number => {
    const i = names.indexOf(nm);
    if (i < 0) throw new Error(`${path}: no node ${nm}`);
    return i;
  };
  const wName = `${prefix}_weapon`;
  const hasWeaponBone = names.includes(wName);
  const wJointName = hasWeaponBone ? wName : `${prefix}_forearm_${shootSide}`;
  const sides: Array<'L' | 'R'> = [shootSide, shootSide === 'L' ? 'R' : 'L'];
  const bones = !!names.includes(`${prefix}_hand_${sides[0]}`);
  const handNames = sides.map((sd) => (bones ? `${prefix}_hand_${sd}` : `${prefix}_forearm_${sd}`));
  const fingerNames = sides.map((sd) => `${prefix}_finger_${sd}`);
  type Pick = {
    pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null; role: string;
    index: Accessor; sets: Map<string, number[]>;
  };
  const picks: Pick[] = [];
  nodes.forEach((n) => {
    if (n.mesh === undefined || n.skin === undefined) return;
    const mesh = meshes[n.mesh];
    const role = ((n as { extras?: { rl_role?: string } }).extras?.rl_role ?? mesh.name ?? '') as string;
    const skin = glb.json.skins![n.skin];
    const prim = mesh.primitives[0];
    const pick: Pick = {
      pos: readAccessor(glb, prim.attributes.POSITION), joints: readAccessor(glb, prim.attributes.JOINTS_0),
      weights: readAccessor(glb, prim.attributes.WEIGHTS_0), skin,
      ibm: skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices),
      role, index: readAccessor(glb, prim.indices!), sets: new Map(),
    };
    for (let i = 0; i < pick.pos.count; i++) {
      let b = 0;
      for (let k = 1; k < 4; k++) if (pick.weights.data[i * 4 + k] > pick.weights.data[i * 4 + b]) b = k;
      const jn = names[skin.joints[pick.joints.data[i * 4 + b]]];
      let key: string | null = null;
      if (role === 'weapon' || role === 'launcher') key = jn === wJointName ? 'weapon' : null;
      else if (role === 'face') key = jn === `${prefix}_head` ? 'face' : null;
      else if (role === 'metal') key = null;
      else if (jn === handNames[0]) key = 'hand0';
      else if (jn === handNames[1]) key = 'hand1';
      else if (jn === fingerNames[0]) key = 'finger0';
      else if (jn === fingerNames[1]) key = 'finger1';
      if (!key) continue;
      if (!pick.sets.has(key)) pick.sets.set(key, []);
      pick.sets.get(key)!.push(i);
    }
    if (pick.sets.size) picks.push(pick);
  });
  const weaponPick = picks.find((p) => p.sets.has('weapon'));
  if (!weaponPick) throw new Error(`${path}: ${prefix} has no ${wJointName} weapon vertices`);
  const wSkinIdx = weaponPick.skin.joints.indexOf(nodeOf(wJointName));
  const at = (p: Pick, i: number): V3t => [p.pos.data[i * 3], p.pos.data[i * 3 + 1], p.pos.data[i * 3 + 2]];
  const triOf = (p: Pick, set: Set<number>): [number, number, number][] => {
    const out: [number, number, number][] = [];
    for (let f = 0; f + 2 < p.index.data.length; f += 3) {
      const a = p.index.data[f], b = p.index.data[f + 1], c = p.index.data[f + 2];
      if (set.has(a) && set.has(b) && set.has(c)) out.push([a, b, c]);
    }
    return out;
  };
  const wSet = new Set(weaponPick.sets.get('weapon')!);
  const W = weaponPick.sets.get('weapon')!.map((i) => at(weaponPick, i));
  const weaponTris = triOf(weaponPick, wSet).map((t) => t.map((i) => at(weaponPick, i)) as [V3t, V3t, V3t]);

  // The aim reference: the weapon frame is read in the first instant of `fire` (down is world down; the butt is nearer the face).
  const fireClip = readClip(glb, 'fire');
  const w0 = nodeWorlds(glb, fireClip.tracks, fireClip.start);
  const M0 = computeSkinMats(weaponPick.skin, w0, weaponPick.ibm)[wSkinIdx];
  const M0inv = rigidInverse(M0);
  const downRest = xfDir(M0inv, [0, -1, 0]);
  const facePts: V3t[] = [];
  for (const p of picks) {
    const mats = computeSkinMats(p.skin, w0, p.ibm);
    for (const i of p.sets.get('face') ?? []) facePts.push(skinPoint(p.pos, p.joints, p.weights, i, mats));
  }
  if (!facePts.length) throw new Error(`${path}: ${prefix} has no face vertices to orient the weapon by`);
  const faceC: V3t = [0, 0, 0];
  for (const q of facePts) for (let k = 0; k < 3; k++) faceC[k] += q[k] / facePts.length;
  const fr = readWeaponFrame(W, downRest, xfPoint(M0inv, faceC));
  if (!fr.grip) throw new Error(`${path}: ${prefix}: no pistol grip found under the weapon`);

  // The stations, carried from the part's frame onto this figure's weapon (rest space) by a fit against the part's bytes.
  let stationRest: [V3t, V3t] | null = null;
  let gripAxisRest: V3t | null = null;
  let boreRest: V3t | null = null;
  // A Meshy figure skinned with its own fists fused to its own carbine (`rl_hands.source === 'meshy'`) has no library
  // part to fit and no station reference points: its hands ARE the stations. The contact and the depth are read all
  // the same; the station and axis gaps read null.
  const fusedHands = ((glb.json.scenes?.[0]?.extras ?? {}) as { rl_hands?: { source?: string } }).rl_hands?.source === 'meshy';
  if (bones && !fusedHands) {
    const partGlb = readGlb(opts.partPath ?? fileURLToPath(new URL('../../art/parts/kdf_carbine/kdf_carbine.glb', import.meta.url)));
    const pp = readAccessor(partGlb, partGlb.json.meshes![0].primitives[0].attributes.POSITION);
    if (pp.count !== W.length) throw new Error(`${path}: ${prefix}'s weapon has ${W.length} vertices, the carbine part ${pp.count}: not the reshaped carbine`);
    const A: V3t[] = [];
    for (let i = 0; i < pp.count; i++) A.push([pp.data[i * 3], pp.data[i * 3 + 1], pp.data[i * 3 + 2]]);
    const fit = hornFit(A, W);
    if (fit.rms > 1e-4) throw new Error(`${path}: ${prefix}'s weapon is not the carbine part moved rigidly (rms ${fit.rms.toFixed(5)} m)`);
    const mapPoint = (v: V3t): V3t => [0, 1, 2].map((r) => fit.R[r][0] * v[0] + fit.R[r][1] * v[1] + fit.R[r][2] * v[2] + fit.t[r]) as V3t;
    const mapDir = (v: V3t): V3t => [0, 1, 2].map((r) => fit.R[r][0] * v[0] + fit.R[r][1] * v[1] + fit.R[r][2] * v[2]) as V3t;
    // part (Blender: x fwd, y across, z up) -> the part GLB's own axes (x fwd, y up, z = -y_blender)
    const toG = (v: V3t): V3t => [v[0], v[2], -v[1]];
    stationRest = [mapPoint(toG(GRIP_STATION_PART)), mapPoint(toG(SUPPORT_STATION_PART))];
    gripAxisRest = mapDir(toG(GRIP_AXIS_PART));
    boreRest = mapDir(toG([1, 0, 0]));
  }

  // The hand: bone-local coordinates of every vertex of its surface (the hand bone and, when it has one, its finger)
  type Surf = { pick: Pick; v: number; local: V3t; palm: boolean; hand: boolean };
  const handSurface = (idx: 0 | 1): Surf[] => {
    const out: Surf[] = [];
    const joint = nodeOf(handNames[idx]);
    for (const p of picks) {
      const sk = p.skin.joints.indexOf(joint);
      if (sk < 0 || !p.ibm) continue;
      const m = Float64Array.from({ length: 16 }, (_, k) => p.ibm!.data[sk * 16 + k]);
      for (const key of [`hand${idx}`, `finger${idx}`]) {
        for (const v of p.sets.get(key) ?? []) {
          const loc = xfPoint(m, at(p, v));
          out.push({ pick: p, v, local: loc, palm: loc[2] < 0 && loc[1] > 0, hand: key.startsWith('hand') });
        }
      }
    }
    if (!bones) {
      // A Meshy claw: the hand is the forearm's vertices past the review's measured wrist along elbow -> farthest vertex.
      const elbow = (() => {
        const p = picks.find((q) => q.skin.joints.includes(joint))!;
        const sk = p.skin.joints.indexOf(joint);
        const m = Float64Array.from({ length: 16 }, (_, k) => p.ibm!.data[sk * 16 + k]);
        const inv = rigidInverse(m);
        return [inv[12], inv[13], inv[14]] as V3t;
      })();
      let far = elbow;
      for (const q of out) if (vlen(vsub(at(q.pick, q.v), elbow)) > vlen(vsub(far, elbow))) far = at(q.pick, q.v);
      const ax = vsub(far, elbow);
      const al = vlen(ax);
      const unit: V3t = [ax[0] / al, ax[1] / al, ax[2] / al];
      const wristT = opts.fallbackWristT?.[sides[idx]];
      if (wristT === undefined) throw new Error(`${path}: ${prefix} has no hand bones and no fallbackWristT to find its hand by`);
      return out.filter((q) => vdot(vsub(at(q.pick, q.v), elbow), unit) >= wristT);
    }
    return out;
  };
  const surf = [handSurface(0), handSurface(1)];
  for (const sf of surf) if (sf.length < 8) throw new Error(`${path}: ${prefix}'s hand has ${sf.length} vertices`);

  // hand triangles per piece (connected, welded by position), each knowing the joint that moves it, for the inside test
  type Piece = { pick: Pick; joint: number; tris: V3t[][] };
  const piecesOf = (idx: 0 | 1): Piece[] => {
    const parts: Piece[] = [];
    if (!bones) return parts;
    for (const [key, jn] of [[`hand${idx}`, handNames[idx]], [`finger${idx}`, fingerNames[idx]]] as const) {
      if (!names.includes(jn)) continue;
      for (const p of picks) {
        const set = new Set(p.sets.get(key) ?? []);
        if (!set.size) continue;
        const weld = new Map<string, number>();
        const par = new Map<number, number>();
        const find = (x: number): number => { let r = x; while (par.get(r) !== r) r = par.get(r)!; return r; };
        const keyOf = (i: number) => `${Math.round(p.pos.data[i * 3] * 1e5)},${Math.round(p.pos.data[i * 3 + 1] * 1e5)},${Math.round(p.pos.data[i * 3 + 2] * 1e5)}`;
        const id = (i: number): number => { const k = keyOf(i); let w = weld.get(k); if (w === undefined) { w = i; weld.set(k, w); par.set(w, w); } return w; };
        const tris = triOf(p, set);
        for (const t of tris) { const x = id(t[0]), y = id(t[1]), z = id(t[2]); par.set(find(x), find(y)); par.set(find(y), find(z)); }
        const groups = new Map<number, [number, number, number][]>();
        for (const t of tris) { const r = find(id(t[0])); (groups.get(r) ?? groups.set(r, []).get(r)!).push(t); }
        for (const g of groups.values()) parts.push({ pick: p, joint: nodeOf(jn), tris: g.map((t) => t.map((i) => at(p, i))) });
      }
    }
    return parts;
  };
  const pieces = [piecesOf(0), piecesOf(1)];
  // the palm-side triangles of the hand and its finger, for the contact area: the triangle's normal in the hand's own
  // frame faces the palm (local z < -0.3) and the triangle lies past the wrist plane (local y > 0)
  const palmTris = (idx: 0 | 1): { pick: Pick; a: number; b: number; c: number }[] => {
    const out: { pick: Pick; a: number; b: number; c: number }[] = [];
    if (!bones) return out;
    const localOf = new Map<Pick, Map<number, V3t>>();
    for (const q of surf[idx]) (localOf.get(q.pick) ?? localOf.set(q.pick, new Map()).get(q.pick)!).set(q.v, q.local);
    for (const [p, loc] of localOf) {
      for (const t of triOf(p, new Set(loc.keys()))) {
        const A = loc.get(t[0])!, B = loc.get(t[1])!, C = loc.get(t[2])!;
        const n = vcross(vsub(B, A), vsub(C, A));
        const nl = vlen(n);
        if (nl < 1e-12) continue;
        if (n[2] / nl > -0.3) continue;
        if ((A[1] + B[1] + C[1]) / 3 <= 0) continue;
        out.push({ pick: p, a: t[0], b: t[1], c: t[2] });
      }
    }
    return out;
  };
  const palm = [palmTris(0), palmTris(1)];

  const { tracks, start, end } = readClip(glb, clip);
  const rest = nodeWorlds(glb, new Map(), 0);
  const fNode = sides.map((sd) => nodeOf(`${prefix}_forearm_${sd}`));
  const hNode = handNames.map((nm) => nodeOf(nm));
  const relRest = [0, 1].map((i) => relRotation(rest[fNode[i]], rest[hNode[i]]));

  // The weapon's surface, sampled once (it is rigid in its own frame): every triangle on a barycentric grid at 5 mm or finer; or, for
  // the old reading, each triangle's first vertex and centroid.
  const weaponSamples: V3t[] = [];
  for (const tri of weaponTris) {
    if (opts.sparseWeaponSamples) {
      weaponSamples.push(tri[0], [(tri[0][0] + tri[1][0] + tri[2][0]) / 3, (tri[0][1] + tri[1][1] + tri[2][1]) / 3, (tri[0][2] + tri[1][2] + tri[2][2]) / 3]);
      continue;
    }
    const edge = Math.max(vlen(vsub(tri[1], tri[0])), vlen(vsub(tri[2], tri[1])), vlen(vsub(tri[0], tri[2])));
    const n = Math.max(1, Math.ceil(edge / 0.005));
    for (let i = 0; i <= n; i++) {
      for (let j = 0; i + j <= n; j++) {
        const a = i / n, b = j / n, c = 1 - a - b;
        weaponSamples.push([tri[0][0] * c + tri[1][0] * a + tri[2][0] * b, tri[0][1] * c + tri[1][1] * a + tri[2][1] * b, tri[0][2] * c + tri[1][2] * a + tri[2][2] * b]);
      }
    }
  }
  // A fused hand's station is where Meshy sculpted it on the gun: its centroid in the weapon's bind space, and its bone's
  // bind orientation against the weapon's. The station gap is how far the posed hand (carried back into the weapon's
  // bind space) is from that place, the axis how far it has turned from it: zero while the hand is locked to the gun,
  // and a hand left behind by a moved weapon, or drifting between keys, reads it.
  const fusedBind = fusedHands && bones
    ? surf.map((sf) => {
      const pts = sf.filter((q) => q.hand).map((q) => at(q.pick, q.v));
      const c: V3t = [0, 0, 0];
      for (const q of pts) for (let k = 0; k < 3; k++) c[k] += q[k] / pts.length;
      return c;
    })
    : null;
  const res = [0, 1].map(() => ({ review: 0, station: 0, axis: 0, contact: Infinity, contactV: Infinity, depth: 0, sMin: Infinity, sMax: -Infinity, wrist: 0 }));
  const dt = 1 / hz;
  let instants = 0;
  let frameNo = 0;
  for (let t = start; t <= end + 1e-9; t += dt, frameNo++) {
    const worlds = nodeWorlds(glb, tracks, Math.min(t, end));
    if (opts.spinePitchDeg) pitchSpine(glb, worlds, nodeOf(`${prefix}_spine`), opts.spinePitchDeg);
    const matsOf = new Map<Pick, Mat4[]>();
    for (const p of picks) matsOf.set(p, computeSkinMats(p.skin, worlds, p.ibm));
    const Mw = matsOf.get(weaponPick)![wSkinIdx];
    let lo = Infinity, hi = -Infinity;
    for (const i of wSet) { const y = xfPoint(Mw, at(weaponPick, i))[1]; lo = Math.min(lo, y); hi = Math.max(hi, y); }
    if (hi - lo < 1e-4) continue; // not drawn in this clip
    instants++;
    const Mi = rigidInverse(Mw);
    for (const idx of [0, 1] as const) {
      const r = res[idx];
      const posed = surf[idx].map((h) => ({ h, r: xfPoint(Mi, skinPoint(h.pick.pos, h.pick.joints, h.pick.weights, h.v, matsOf.get(h.pick)!)) }));
      const handPts = posed.filter((q) => q.h.hand).map((q) => q.r);
      const hc: V3t = [0, 0, 0];
      for (const q of handPts) for (let k = 0; k < 3; k++) hc[k] += q[k] / handPts.length;
      let gap: number;
      if (idx === 0) gap = vlen(vsub(hc, fr.grip));
      else { gap = Infinity; for (const g of fr.hgPts) gap = Math.min(gap, vlen(vsub(hc, g))); }
      r.review = Math.max(r.review, gap);
      const sHere = fr.s(hc);
      r.sMin = Math.min(r.sMin, sHere);
      r.sMax = Math.max(r.sMax, sHere);
      if (!bones) continue;
      // the station: the hand's reference point (posed) against the station; the channel axis. Not for fused hands.
      const refL = idx === 0 ? GRIP_REF_LOCAL : SUPPORT_REF_LOCAL;
      const refW = xfPoint(Mi, xfPoint(worlds[hNode[idx]], refL));
      const local = idx === 0 ? GRIP_CHANNEL_LOCAL : SUPPORT_CHANNEL_LOCAL;
      const wa = xfDir(Mi, xfDir(worlds[hNode[idx]], local));
      if (fusedBind) {
        r.station = Math.max(r.station, vlen(vsub(hc, fusedBind[idx])));
        const hp = picks.find((p) => p.skin.joints.includes(hNode[idx]))!;
        const Mh = matsOf.get(hp)![hp.skin.joints.indexOf(hNode[idx])];
        const rel = multiply(Mi, Mh);
        if (idx === 1) {
          // The SUPPORT fist may roll round the handguard (the hold turns it about the bore as the weapon comes up, GH-746
          // 9 Nov), which keeps it closed on the same handguard; what the axis limit holds is its TILT off the bore, the
          // procedural gate's "channel axis against the bore". So: the posed-against-bind rotation, its twist about the
          // weapon's axis removed (swing-twist), and the swing's angle read.
          // the swing's angle is the angle the weapon's axis itself is turned through: acos(a . R a)
          const ra = xfDir(rel, fr.axis);
          r.axis = Math.max(r.axis, (Math.acos(Math.max(-1, Math.min(1, vdot(ra, fr.axis) / Math.max(1e-12, vlen(ra))))) * 180) / Math.PI);
        } else {
          const tr = rel[0] + rel[5] + rel[10];
          r.axis = Math.max(r.axis, (Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180) / Math.PI);
        }
      }
      if (stationRest) {
        r.station = Math.max(r.station, vlen(vsub(refW, stationRest[idx])));
        const target = idx === 0 ? gripAxisRest! : boreRest!;
        r.axis = Math.max(r.axis, (Math.acos(Math.min(1, Math.abs(vdot(wa, target)))) * 180) / Math.PI);
      }
      // contact: by area, palm-side triangles whose centroid lies within the radius of the weapon's surface
      let area = 0, near = 0;
      for (const tr of palm[idx]) {
        const ps = [tr.a, tr.b, tr.c].map((i) => xfPoint(Mi, skinPoint(tr.pick.pos, tr.pick.joints, tr.pick.weights, i, matsOf.get(tr.pick)!)));
        const ar = vlen(vcross(vsub(ps[1], ps[0]), vsub(ps[2], ps[0]))) / 2;
        const cen: V3t = [(ps[0][0] + ps[1][0] + ps[2][0]) / 3, (ps[0][1] + ps[1][1] + ps[2][1]) / 3, (ps[0][2] + ps[1][2] + ps[2][2]) / 3];
        let hits = 0;
        {
          let d = Infinity;
          for (const wt of weaponTris) { d = Math.min(d, pointTriDist(cen, wt[0], wt[1], wt[2])); if (d < CONTACT_RADIUS_M) break; }
          if (d < CONTACT_RADIUS_M) hits++;
        }
        area += ar;
        near += ar * hits;
      }
      if (area > 0) r.contact = Math.min(r.contact, near / area);
      {
        const pv = posed.filter((q) => q.h.hand && q.h.palm).map((q) => q.r);
        let nv = 0;
        for (const q of pv) {
          let d = Infinity;
          for (const wt of weaponTris) { d = Math.min(d, pointTriDist(q, wt[0], wt[1], wt[2])); if (d < CONTACT_RADIUS_M) break; }
          if (d < CONTACT_RADIUS_M) nv++;
        }
        if (pv.length) r.contactV = Math.min(r.contactV, nv / pv.length);
      }
      // the weapon's surface inside the hand: every fourth instant
      if (frameNo % 4 === 0) {
        const posedPieces = pieces[idx].map((pc) => {
          const m = matsOf.get(pc.pick)![pc.pick.skin.joints.indexOf(pc.joint)];
          const tris = pc.tris.map((tri) => tri.map((q) => xfPoint(Mi, xfPoint(m, q))) as V3t[]);
          let blo: V3t = [Infinity, Infinity, Infinity], bhi: V3t = [-Infinity, -Infinity, -Infinity];
          for (const tri of tris) for (const v of tri) { blo = [Math.min(blo[0], v[0]), Math.min(blo[1], v[1]), Math.min(blo[2], v[2])]; bhi = [Math.max(bhi[0], v[0]), Math.max(bhi[1], v[1]), Math.max(bhi[2], v[2])]; }
          return { tris, blo, bhi };
        });
        const samples = weaponSamples;
        for (const q of samples) {
          if (vlen(vsub(q, hc)) > 0.14) continue;
          for (const pc of posedPieces) {
            if (q[0] < pc.blo[0] || q[1] < pc.blo[1] || q[2] < pc.blo[2] || q[0] > pc.bhi[0] || q[1] > pc.bhi[1] || q[2] > pc.bhi[2]) continue;
            // inside a closed piece: the majority of three rays cross its surface an odd number of times
            let votes = 0;
            for (const d of INSIDE_RAYS) {
              let hits = 0;
              for (const tri of pc.tris) if (rayHitsTri(q, d, tri[0], tri[1], tri[2])) hits++;
              if (hits % 2 === 1) votes++;
            }
            if (votes < 2) continue;
            let best = Infinity;
            for (const tri of pc.tris) best = Math.min(best, pointTriDist(q, tri[0], tri[1], tri[2]));
            r.depth = Math.max(r.depth, best);
          }
        }
      }
      // the wrist
      const wo = wristOver(relRest[idx], relRotation(worlds[fNode[idx]], worlds[hNode[idx]]), sides[idx] === 'L');
      r.wrist = Math.max(r.wrist, wo);
      opts.trace?.(t, idx === 0 ? 'fire' : 'support', {
        stationM: stationRest ? vlen(vsub(refW, stationRest[idx])) : NaN,
        axisDeg: stationRest ? (Math.acos(Math.min(1, Math.abs(vdot(wa, idx === 0 ? gripAxisRest! : boreRest!)))) * 180) / Math.PI : NaN,
        contact: area > 0 ? near / area : NaN, wristOverDeg: wo,
      });
    }
  }
  const out = (i: 0 | 1): GripHand => ({
    reviewGapM: res[i].review,
    stationGapM: bones && (stationRest || fusedBind) ? res[i].station : null,
    axisDeg: bones && (stationRest || fusedBind) ? res[i].axis : null,
    contact: bones ? res[i].contact : null,
    contactVerts: bones ? res[i].contactV : null,
    depthM: bones ? res[i].depth : null,
    sMin: res[i].sMin, sMax: res[i].sMax,
    wristOverDeg: bones ? res[i].wrist : null,
  });
  return { instants, fire: out(0), support: out(1), frame: { gripS: fr.s(fr.grip), lengthM: fr.L, handguardFrom: fr.hgFrom } };
}

/** Rotate every node under `spine` (not the spine's own parent chain) about the spine's lateral axis through its origin. */
function pitchSpine(glb: GlbFile, worlds: Mat4[], spine: number, deg: number): void {
  const nodes = glb.json.nodes ?? [];
  const m = worlds[spine];
  const axis = xfDir(m, [0, 0, 1]);                       // the spine's own lateral axis
  const pivot: V3t = [m[12], m[13], m[14]];
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), sn = Math.sin(a), k = 1 - c;
  // Rodrigues, as a matrix about `axis`
  const R = [
    [c + axis[0] * axis[0] * k, axis[0] * axis[1] * k - axis[2] * sn, axis[0] * axis[2] * k + axis[1] * sn],
    [axis[1] * axis[0] * k + axis[2] * sn, c + axis[1] * axis[1] * k, axis[1] * axis[2] * k - axis[0] * sn],
    [axis[2] * axis[0] * k - axis[1] * sn, axis[2] * axis[1] * k + axis[0] * sn, c + axis[2] * axis[2] * k],
  ];
  const under = new Set<number>();
  const walk = (i: number): void => { under.add(i); for (const ch of nodes[i].children ?? []) walk(ch); };
  walk(spine);
  for (const i of under) {
    const w = worlds[i];
    const o = Float64Array.from(w);
    // new world = T(pivot) R T(-pivot) * w : rotate the columns, then the translation about the pivot
    for (let col = 0; col < 3; col++) {
      const v: V3t = [w[col * 4], w[col * 4 + 1], w[col * 4 + 2]];
      for (let r = 0; r < 3; r++) o[col * 4 + r] = R[r][0] * v[0] + R[r][1] * v[1] + R[r][2] * v[2];
    }
    const t: V3t = [w[12] - pivot[0], w[13] - pivot[1], w[14] - pivot[2]];
    for (let r = 0; r < 3; r++) o[12 + r] = pivot[r] + R[r][0] * t[0] + R[r][1] * t[1] + R[r][2] * t[2];
    worlds[i] = o;
  }
}

function relRotation(f: Mat4, h: Mat4): number[] {
  const nf = (m: Mat4, c: number): V3t => { const l = Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2]) || 1; return [m[c * 4] / l, m[c * 4 + 1] / l, m[c * 4 + 2] / l]; };
  const F = [nf(f, 0), nf(f, 1), nf(f, 2)];
  const H = [nf(h, 0), nf(h, 1), nf(h, 2)];
  const out: number[] = [];
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) out.push(vdot(F[i], H[j]));
  return out;
}

/** How far the wrist bends past its anatomical limit: flexion 60, extension 55, radial 20, ulnar 35 degrees (literals). */
function wristOver(restRel: number[], rel: number[], thumbMinusX: boolean): number {
  const col = (m: number[], j: number): V3t => [m[j * 3], m[j * 3 + 1], m[j * 3 + 2]];
  const y: V3t = [0, 0, 0];
  const c1 = col(rel, 1);
  for (let i = 0; i < 3; i++) y[i] = vdot(col(restRel, i), c1);
  const flex = -Math.atan2(y[2], y[1]) * (180 / Math.PI);
  const dev = Math.atan2(y[0], y[1]) * (180 / Math.PI);
  const ulnar = thumbMinusX ? dev : -dev;
  return Math.max(0, flex - 60, -flex - 55, ulnar - 35, -ulnar - 20);
}

/**
 * A crew-served gunner ON the gun (unit polish, 14 Oct): his eye's and his
 * hands' distance to the weapon on the team's `prop` bone, the worst over
 * `SAMPLES_HOLD` instants of a clip. The eye is the centroid of his `face`
 * vertices on `${prefix}_head`; a hand is the far tenth of his forearm's own
 * vertices (`measureHold`'s rule). Distances are to the NEAREST weapon
 * vertex -- read off the bytes, never off the pass's own measured points.
 */
export interface CrewOnGunReading {
  readonly eyeM: number;
  readonly handM: { readonly L: number; readonly R: number };
  readonly instants: number;
}

export function measureCrewOnGun(
  path: string,
  clip: string,
  prefix: string,
  /** The roles on `prop` the gunner works: the gun itself (`weapon`, or `launcher` for a painted tube), or a fire-control case beside it (`metal`). */
  gunRoles: readonly string[] = ['weapon', 'launcher']
): CrewOnGunReading {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const { tracks, start, end } = readClip(glb, clip);
  type Pick = { pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null; idx: Map<string, number[]> };
  const picks: Pick[] = [];
  nodes.forEach((n) => {
    if (n.mesh === undefined || n.skin === undefined) return;
    const mesh = meshes[n.mesh];
    const role = ((n as { extras?: { rl_role?: string } }).extras?.rl_role ?? mesh.name ?? '') as string;
    const skin = glb.json.skins![n.skin];
    for (const prim of mesh.primitives) {
      const pick: Pick = {
        pos: readAccessor(glb, prim.attributes.POSITION),
        joints: readAccessor(glb, prim.attributes.JOINTS_0),
        weights: readAccessor(glb, prim.attributes.WEIGHTS_0),
        skin,
        ibm: skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices),
        idx: new Map(),
      };
      for (let i = 0; i < pick.pos.count; i++) {
        let b = 0;
        for (let k = 1; k < 4; k++) if (pick.weights.data[i * 4 + k] > pick.weights.data[i * 4 + b]) b = k;
        const jn = names[skin.joints[pick.joints.data[i * 4 + b]]];
        let key: string | null = null;
        if (gunRoles.includes(role) && jn === 'prop') key = 'weapon';
        else if (role === 'face' && jn === `${prefix}_head`) key = 'face';
        else if (role !== 'weapon' && role !== 'launcher' && role !== 'metal' && (jn === `${prefix}_forearm_L` || jn === `${prefix}_forearm_R`)) key = jn;
        if (!key) continue;
        if (!pick.idx.has(key)) pick.idx.set(key, []);
        pick.idx.get(key)!.push(i);
      }
      if (pick.idx.size) picks.push(pick);
    }
  });
  let eyeM = 0;
  const handM = { L: 0, R: 0 };
  let instants = 0;
  const nearest = (c: number[], pts: [number, number, number][]): number => {
    let best = Infinity;
    for (const w of pts) best = Math.min(best, Math.hypot(w[0] - c[0], w[1] - c[1], w[2] - c[2]));
    return best;
  };
  for (let s = 0; s < SAMPLES_HOLD; s++) {
    const t = start + ((end - start) * s) / Math.max(1, SAMPLES_HOLD - 1);
    const worlds = nodeWorlds(glb, tracks, t);
    const pts = new Map<string, [number, number, number][]>();
    for (const p of picks) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      for (const [k, idx] of p.idx) {
        if (!pts.has(k)) pts.set(k, []);
        for (const i of idx) pts.get(k)!.push(skinPoint(p.pos, p.joints, p.weights, i, mats));
      }
    }
    const weapon = pts.get('weapon') ?? [];
    const face = pts.get('face') ?? [];
    if (weapon.length < 100 || face.length < 8) throw new Error(`${path} ${clip}: ${weapon.length} weapon / ${face.length} face vertices`);
    instants++;
    const eye = [0, 1, 2].map((k) => face.reduce((a, q) => a + q[k], 0) / face.length);
    eyeM = Math.max(eyeM, nearest(eye, weapon));
    for (const side of ['L', 'R'] as const) {
      const jn = `${prefix}_forearm_${side}`;
      const hp = pts.get(jn) ?? [];
      if (hp.length < 8) throw new Error(`${path}: ${jn} owns ${hp.length} hand vertices`);
      const m = worlds[names.indexOf(jn)];
      const d = hp.map((q) => Math.hypot(q[0] - m[12], q[1] - m[13], q[2] - m[14]));
      const cut = [...d].sort((a, b) => a - b)[Math.floor(d.length * 0.9)];
      const far = hp.filter((_, i) => d[i] >= cut);
      const c = [0, 1, 2].map((k) => far.reduce((a, q) => a + q[k], 0) / far.length);
      handM[side] = Math.max(handM[side], nearest(c, weapon));
    }
  }
  return { eyeM, handM, instants };
}

export interface FigureHipHeight {
  /** The figure's joint prefix (`at_fire`, `mtr_crew0w`). */
  readonly figure: string;
  /** True when the figure is scaled out of the whole clip. */
  readonly hiddenInClip: boolean;
  /** Mean thigh length (hip joint to knee joint), metres -- a rigid bone, so
   *  the same in every pose: the posture-free yardstick a hip height is read
   *  against. */
  readonly thighM: number;
  /** The figure's hip height (the mean of its two hip joints' world Y) over
   *  its visible samples, metres: lowest and median. */
  readonly hipMinM: number;
  readonly hipMedianM: number;
}

/**
 * How high each figure carries its hips in `clip` (spike-walk, 6 Oct: the
 * Spike gunner who knelt through `move`). A figure is a `{prefix}_pelvis`
 * joint with two `{prefix}_thigh_*` joints and their `{prefix}_shin_*`
 * knees -- standing rigs name the legs `_L`/`_R`, the kneeling topology
 * `_f`/`_r`, and both are read. Samples where the figure is scaled out (a
 * walker in `idle`, a kneeler in `move`) are skipped, so a two-body figure
 * reports only the body on screen. Ground is the armature's y = 0, where
 * rig.py and the motion pass stand every sole. Captured Mixamo rigs (the
 * civilians' `Hips`/`LeftUpLeg`) carry no `_pelvis` and are not read.
 */
export function measureHipHeight(path: string, clip: string): FigureHipHeight[] {
  const glb = readGlb(path);
  const names = (glb.json.nodes ?? []).map((n) => n.name ?? '');
  const { tracks, start, end } = readClip(glb, clip);
  const figures: { figure: string; pelvis: number; thighs: number[]; knees: number[] }[] = [];
  for (let i = 0; i < names.length; i++) {
    const m = /^(.+)_pelvis$/.exec(names[i]);
    if (!m) continue;
    const thighs: number[] = [];
    const knees: number[] = [];
    for (const side of ['L', 'R', 'f', 'r']) {
      const t = names.indexOf(`${m[1]}_thigh_${side}`);
      const k = names.indexOf(`${m[1]}_shin_${side}`);
      if (t >= 0 && k >= 0) {
        thighs.push(t);
        knees.push(k);
      }
    }
    if (thighs.length !== 2) throw new Error(`${path}: ${m[1]} has ${thighs.length} thigh/shin pairs, not 2`);
    figures.push({ figure: m[1], pelvis: i, thighs, knees });
  }
  return figures.map(({ figure, pelvis, thighs, knees }) => {
    const hips: number[] = [];
    let thighM = 0;
    for (let s = 0; s <= SAMPLES; s++) {
      const w = nodeWorlds(glb, tracks, start + ((end - start) * s) / SAMPLES);
      if (jointScale(w[pelvis]) <= HIDDEN_SCALE) continue;
      hips.push((w[thighs[0]][13] + w[thighs[1]][13]) / 2);
      thighM = 0;
      for (let k = 0; k < 2; k++) {
        const a = w[thighs[k]];
        const b = w[knees[k]];
        thighM += Math.hypot(b[12] - a[12], b[13] - a[13], b[14] - a[14]) / 2;
      }
    }
    if (hips.length === 0) return { figure, hiddenInClip: true, thighM: 0, hipMinM: 0, hipMedianM: 0 };
    const sorted = [...hips].sort((a, b) => a - b);
    return { figure, hiddenInClip: false, thighM, hipMinM: sorted[0], hipMedianM: sorted[Math.floor(sorted.length / 2)] };
  });
}

/**
 * The world height of ONE named joint over `clip` (GH-709 Phase 8): lowest and
 * median over the samples where it is drawn, metres above the armature's
 * y = 0. `measureHipHeight` reads a biped's pelvis and thighs; a quadruped's
 * body is one rigid link (`dog_root`), so its height is this joint's. Throws
 * for a joint the file does not carry, so a rename cannot read as nothing.
 */
export function measureJointHeight(path: string, clip: string, joint: string): { minM: number; medianM: number } {
  const glb = readGlb(path);
  const i = (glb.json.nodes ?? []).findIndex((n) => n.name === joint);
  if (i < 0) throw new Error(`${path}: no joint ${joint}`);
  const { tracks, start, end } = readClip(glb, clip);
  const ys: number[] = [];
  for (let s = 0; s <= SAMPLES; s++) {
    const w = nodeWorlds(glb, tracks, start + ((end - start) * s) / SAMPLES);
    if (jointScale(w[i]) <= HIDDEN_SCALE) continue;
    ys.push(w[i][13]);
  }
  if (ys.length === 0) throw new Error(`${path}: ${joint} is scaled out of all of ${clip}`);
  ys.sort((a, b) => a - b);
  return { minM: ys[0], medianM: ys[Math.floor(ys.length / 2)] };
}

export interface FigureLowest {
  /** The figure's root joint (`rpg_fire_root`), or -- for a joint under no
   *  `*_root` -- the outermost skin joint above it (`prop`, a biped's `Hips`). */
  readonly root: string;
  /** Lowest skinned vertex of the figure over the clip, metres above the
   *  armature's y = 0 (the ground rig.py and the motion pass stand on). */
  readonly lowestM: number;
  /** The joint carrying that vertex, and when. */
  readonly joint: string;
  readonly atS: number;
  /** The figure's lowest vertex at its HIGHEST instant: how far off the
   *  ground the whole man gets (a figure with both feet in the air floats). */
  readonly floatM: number;
  /** Instants sampled with the figure drawn. */
  readonly instants: number;
}

/**
 * The lowest vertex of each figure over `clip` (kneel-toe, 6 Oct): every
 * skinned mesh node, every vertex, skinned at every keyframe time the clip
 * carries and at the midpoint between each pair -- so a sink that peaks
 * between two keys is still sampled near its peak. A vertex is assigned to
 * its dominant joint, and the joint to the outermost `*_root` above it (or,
 * under none, to the outermost joint above it).
 * Joints scaled out (a hidden walker, a death twin) are skipped: they
 * collapse to a point and are not drawn.
 *
 * Why every vertex and not the boot: the defect it was built for is the
 * kneeling back boot's toe, but "under the ground" is a property of any
 * geometry, and the occlusion outline draws a speck wherever ANY of it is
 * buried. And why not the motion pass's own sole reading: that one picked
 * its boot vertices by the SHIN joint after `feet.ts` had moved the sole onto
 * a new ankle bone, so it read the boot's shaft and printed "0.000 m under"
 * over a toe 4-94 mm in the ground.
 */
export function measureLowestVertex(path: string, clip: string): FigureLowest[] {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) parent[c] = i; });
  // A joint under no `*_root` belongs to the outermost JOINT above it: a
  // prop is its own, and a captured biped (the civilians) is one figure under
  // its Hips rather than twenty-four joints, each "hovering" a metre up.
  const skinJoints = new Set((glb.json.skins ?? []).flatMap((s) => s.joints));
  const rootOf = (j: number): string => {
    let best = '';
    for (let k = j; k >= 0; k = parent[k]) if (/_root$/.test(names[k])) best = names[k];
    if (best) return best;
    let top = j;
    for (let k = parent[j]; k >= 0 && skinJoints.has(k); k = parent[k]) top = k;
    return names[top];
  };
  const anim = glb.json.animations?.find((a) => a.name === clip);
  if (!anim) throw new Error(`${path}: clip "${clip}" not in file`);
  const { tracks } = readClip(glb, clip);
  const keyTimes = new Set<number>();
  for (const s of anim.samplers) for (const t of readAccessor(glb, s.input).data) keyTimes.add(t);
  const sorted = [...keyTimes].sort((a, b) => a - b);
  const times = sorted.flatMap((t, i) => (i + 1 < sorted.length ? [t, (t + sorted[i + 1]) / 2] : [t]));
  type Part = { pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null; dom: Int32Array; root: string[] };
  const parts: Part[] = [];
  for (const n of nodes) {
    if (n.mesh === undefined || n.skin === undefined) continue;
    const skin = glb.json.skins![n.skin];
    for (const prim of meshes[n.mesh].primitives) {
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      const dom = new Int32Array(pos.count);
      const root: string[] = [];
      for (let i = 0; i < pos.count; i++) {
        let b = 0;
        for (let k = 1; k < 4; k++) if (weights.data[i * 4 + k] > weights.data[i * 4 + b]) b = k;
        dom[i] = skin.joints[joints.data[i * 4 + b]];
        root.push(rootOf(dom[i]));
      }
      parts.push({ pos, joints, weights, skin, ibm: skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices), dom, root });
    }
  }
  const out = new Map<string, { lowestM: number; joint: string; atS: number; floatM: number; instants: number }>();
  for (const t of times) {
    const worlds = nodeWorlds(glb, tracks, t);
    const now = new Map<string, { y: number; joint: string }>();
    for (const p of parts) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      for (let i = 0; i < p.pos.count; i++) {
        const j = p.dom[i];
        if (jointScale(worlds[j]) <= HIDDEN_SCALE) continue;
        const y = skinPoint(p.pos, p.joints, p.weights, i, mats)[1];
        const cur = now.get(p.root[i]);
        if (!cur || y < cur.y) now.set(p.root[i], { y, joint: names[j] });
      }
    }
    for (const [root, { y, joint }] of now) {
      const cur = out.get(root);
      if (!cur) out.set(root, { lowestM: y, joint, atS: t, floatM: y, instants: 1 });
      else {
        cur.instants++;
        cur.floatM = Math.max(cur.floatM, y);
        if (y < cur.lowestM) Object.assign(cur, { lowestM: y, joint, atS: t });
      }
    }
  }
  return [...out].map(([root, r]) => ({ root, ...r })).sort((a, b) => a.root.localeCompare(b.root));
}

/** What counts as GEAR in one file (GH-2658): base-gear meshes by their mesh
 *  name (`webbing`, `metal`), and upgrade-kit parts by their part name in a
 *  packed `kit_*` node's `extras.rl_kit.parts` (each vertex carries its part's
 *  index there as `_RL_KIT`). Names, never indices: a part's index is its order
 *  in the export and moves when a part is added.
 *
 *  `joints` (GH-2695): gear bound to its OWN bone inside a body mesh (mortar_team's
 *  round bag, `mtr_no3_bag`, 144 vertices in `uniform`), named by the bone: a vertex
 *  qualifies, in any skinned mesh, when its dominant joint is one of these. A vertex is
 *  read once, by the first rule that claims it: its mesh, then its kit part, then its
 *  joint. Absent or empty, the reading is exactly what it was without the field. */
export interface GearSpec {
  readonly meshes: readonly string[];
  readonly kitParts: readonly string[];
  readonly joints?: readonly string[];
  /** GH-2955: bones whose vertices a WHOLE-mesh rule leaves out (at_team's launcher shares the `weapon` mesh with the
   *  gunner's carbine and is judged by its own rows). The kit and joint rules still see them. Absent or empty, the
   *  reading is exactly what it was without the field. */
  readonly exceptJoints?: readonly string[];
}

export interface GearLowest {
  /** The figure's root, as `measureLowestVertex` attributes it. */
  readonly root: string;
  /** The mesh name, or `kit:<part>` for an upgrade-kit part. */
  readonly gear: string;
  /** Lowest vertex of this piece on this figure over the instants read, metres
   *  above the armature's y = 0; and the joint and instant carrying it. */
  readonly lowestM: number;
  readonly joint: string;
  readonly atS: number;
  /** Vertices of this piece on this figure under y = 0 at the instant with
   *  the most of them, and how many it has. */
  readonly below: number;
  readonly total: number;
  /** Instants read with the piece drawn. */
  readonly instants: number;
  /** GH-3014: the same piece at the clip's LAST instant (a corpse's rest, or `fall`'s end): its lowest vertex and its
   *  highest, metres above y = 0. NaN when the piece is not drawn at the last instant. */
  readonly restLowestM: number;
  readonly restHighestM: number;
}

/**
 * The lowest GEAR vertex of each figure over `clip` (GH-2658): the reading of
 * `measureLowestVertex` (dominant joint per vertex, `*_root` attribution,
 * every key and every midpoint, scaled-out joints skipped), restricted to the
 * pieces `gear` names and split by piece (a mesh by its name, a kit part as
 * `kit:<part>`, a gear bone as `joint:<bone>`). Throws for a named mesh, kit part
 * or joint the file does not carry (a joint: no vertex of any skinned mesh is
 * dominated by it), so a rename cannot read as "nothing under".
 */
export function measureLowestGear(path: string, clip: string, gear: GearSpec): GearLowest[] {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) parent[c] = i; });
  const skinJoints = new Set((glb.json.skins ?? []).flatMap((s) => s.joints));
  const rootOf = (j: number): string => {
    let best = '';
    for (let k = j; k >= 0; k = parent[k]) if (/_root$/.test(names[k])) best = names[k];
    if (best) return best;
    let top = j;
    for (let k = parent[j]; k >= 0 && skinJoints.has(k); k = parent[k]) top = k;
    return names[top];
  };
  const anim = glb.json.animations?.find((a) => a.name === clip);
  if (!anim) throw new Error(`${path}: clip "${clip}" not in file`);
  const { tracks } = readClip(glb, clip);
  const keyTimes = new Set<number>();
  for (const s of anim.samplers) for (const t of readAccessor(glb, s.input).data) keyTimes.add(t);
  const sorted = [...keyTimes].sort((a, b) => a - b);
  const times = sorted.flatMap((t, i) => (i + 1 < sorted.length ? [t, (t + sorted[i + 1]) / 2] : [t]));
  type Part = { pos: Accessor; joints: Accessor; weights: Accessor; skin: { joints: number[] }; ibm: Accessor | null; idx: number[]; dom: Int32Array; key: string[] };
  const parts: Part[] = [];
  const seenMesh = new Set<string>();
  const seenKit = new Set<string>();
  const seenJoint = new Set<string>();
  const gearJoints = gear.joints ?? [];
  const exceptJoints = gear.exceptJoints ?? [];
  const domBone = (skin: { joints: number[] }, joints: Accessor, weights: Accessor, i: number): string => {
    let b = 0;
    for (let k = 1; k < 4; k++) if (weights.data[i * 4 + k] > weights.data[i * 4 + b]) b = k;
    return names[skin.joints[joints.data[i * 4 + b]]];
  };
  for (const n of nodes) {
    if (n.mesh === undefined || n.skin === undefined) continue;
    const mesh = meshes[n.mesh];
    const meshName = mesh.name ?? '';
    const kitTable = ((n.extras?.rl_kit ?? mesh.extras?.rl_kit) as { parts?: { part?: string }[] } | undefined)?.parts;
    const wholeMesh = gear.meshes.includes(meshName);
    if (!wholeMesh && !kitTable && gearJoints.length === 0) continue;
    const skin = glb.json.skins![n.skin];
    for (const prim of mesh.primitives) {
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      const kitIds = !wholeMesh && kitTable && prim.attributes._RL_KIT !== undefined ? readAccessor(glb, prim.attributes._RL_KIT) : null;
      if (!wholeMesh && !kitIds && gearJoints.length === 0) continue;
      const idx: number[] = [];
      const key: string[] = [];
      for (let i = 0; i < pos.count; i++) {
        let label: string | undefined;
        if (wholeMesh && !(exceptJoints.length > 0 && exceptJoints.includes(domBone(skin, joints, weights, i)))) label = meshName;
        else if (wholeMesh) label = undefined;
        else {
          const name = kitIds ? kitTable?.[kitIds.data[i]]?.part : undefined;
          if (name !== undefined && gear.kitParts.includes(name)) {
            seenKit.add(name);
            label = `kit:${name}`;
          } else if (gearJoints.length > 0) {
            let b = 0;
            for (let k = 1; k < 4; k++) if (weights.data[i * 4 + k] > weights.data[i * 4 + b]) b = k;
            const bone = names[skin.joints[joints.data[i * 4 + b]]];
            if (gearJoints.includes(bone)) {
              seenJoint.add(bone);
              label = `joint:${bone}`;
            }
          }
        }
        if (label === undefined) continue;
        idx.push(i);
        key.push(label);
      }
      if (wholeMesh) seenMesh.add(meshName);
      if (idx.length === 0) continue;
      const dom = new Int32Array(idx.length);
      idx.forEach((i, v) => {
        let b = 0;
        for (let k = 1; k < 4; k++) if (weights.data[i * 4 + k] > weights.data[i * 4 + b]) b = k;
        dom[v] = skin.joints[joints.data[i * 4 + b]];
        key[v] = `${rootOf(dom[v])}\u0000${key[v]}`;
      });
      parts.push({ pos, joints, weights, skin, ibm: skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices), idx, dom, key });
    }
  }
  for (const m of gear.meshes) if (!seenMesh.has(m)) throw new Error(`${path}: no skinned mesh "${m}"`);
  for (const k of gear.kitParts) if (!seenKit.has(k)) throw new Error(`${path}: no kit part "${k}" on any packed kit node`);
  for (const j of gearJoints) if (!seenJoint.has(j)) throw new Error(`${path}: no skinned vertex bound to joint "${j}"`);
  const totals = new Map<string, number>();
  for (const p of parts) for (const k of p.key) totals.set(k, (totals.get(k) ?? 0) + 1);
  const out = new Map<string, { lowestM: number; joint: string; atS: number; below: number; instants: number }>();
  const rest = new Map<string, { lowest: number; highest: number }>();
  for (const t of times) {
    const worlds = nodeWorlds(glb, tracks, t);
    const now = new Map<string, { y: number; joint: string; below: number; top: number }>();
    for (const p of parts) {
      const mats = computeSkinMats(p.skin, worlds, p.ibm);
      for (let v = 0; v < p.idx.length; v++) {
        const j = p.dom[v];
        if (jointScale(worlds[j]) <= HIDDEN_SCALE) continue;
        const y = skinPoint(p.pos, p.joints, p.weights, p.idx[v], mats)[1];
        const cur = now.get(p.key[v]);
        if (!cur) now.set(p.key[v], { y, joint: names[j], below: y < 0 ? 1 : 0, top: y });
        else {
          if (y < 0) cur.below++;
          if (y > cur.top) cur.top = y;
          if (y < cur.y) Object.assign(cur, { y, joint: names[j] });
        }
      }
    }
    for (const [k, { y, joint, below, top }] of now) {
      if (t === times[times.length - 1]) rest.set(k, { lowest: y, highest: top });
      const cur = out.get(k);
      if (!cur) out.set(k, { lowestM: y, joint, atS: t, below, instants: 1 });
      else {
        cur.instants++;
        cur.below = Math.max(cur.below, below);
        if (y < cur.lowestM) Object.assign(cur, { lowestM: y, joint, atS: t });
      }
    }
  }
  return [...out]
    .map(([k, r]) => {
      const [root, piece] = k.split('\u0000');
      const at = rest.get(k);
      return { root, gear: piece, ...r, total: totals.get(k) ?? 0, restLowestM: at?.lowest ?? NaN, restHighestM: at?.highest ?? NaN };
    })
    .sort((a, b) => a.root.localeCompare(b.root) || a.gear.localeCompare(b.gear));
}

/** The bones of a rig.py man's BODY, by suffix after his prefix (`mtr_no3_spine` is
 *  `spine`): the mocap ground solve's own set (`tools/units/mocap.py`, `_Figure`'s
 *  `self.L`: root, pelvis, the hips, and `BONE_MAP`'s twelve); the two hand bones the
 *  hands pass grafts under the forearms (`pnpm hands:meshes`) and the two ankle bones
 *  `feet.ts` grafts under the shins, which carry the body's own hand and boot vertices;
 *  and a kneeling crewman's front and rear legs (`import_meshy_crew_team.py` /
 *  `import_meshy_kdf_team.py`: `thigh_f`, `shin_f`, `thigh_r`, `shin_r`). Everything
 *  else a man's prefix names is something he wears or carries (GH-2695). */
export const RIG_BODY_BONES: ReadonlySet<string> = new Set([
  'root', 'pelvis', 'hip_L', 'hip_R',
  'spine', 'neck', 'head',
  'upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R',
  'thigh_L', 'shin_L', 'thigh_R', 'shin_R',
  'hand_L', 'hand_R', 'foot_L', 'foot_R',
  'thigh_f', 'shin_f', 'thigh_r', 'shin_r',
]);

export interface GearBone {
  /** The bone's node name (`mtr_no3_bag`). */
  readonly bone: string;
  /** The man's prefix (`mtr_no3`): a `<man>_spine` node is in the file. */
  readonly man: string;
  /** The bone's parent's node name (`rig` for a parentless joint under the armature). */
  readonly parent: string;
  /** Vertices whose dominant joint is this bone, by skinned mesh name (none: an empty record). */
  readonly meshes: Readonly<Record<string, number>>;
}

/**
 * Every GEAR bone in a file (GH-2695), read from the bytes, never from a list. A man is
 * a rig.py figure: a prefix with a `<man>_spine` node in the file. A gear bone is a skin
 * joint that is
 * - named `<man>_<suffix>` (the longest man prefix it carries), WHEREVER it sits in the
 *   hierarchy (on his spine like `mtr_no3_bag`, on his root like `mtr_no3_round`, or
 *   parentless under `rig` like `med_a_litter` and `yah_b_charge`), with a suffix that is
 *   not a body bone (`RIG_BODY_BONES`), not `weapon` (the rifle's own bone, the GH-2680
 *   weapon gate's) and not a figure root (`*_root`: a death twin, `<man>_death_root`, is a
 *   figure of its own, one rigid joint); or
 * - under a man's spine without his prefix (a foreign joint is not a body bone of his).
 * Not a man's: a team joint with no man's prefix (`prop`, digger_crew's `ground`), a
 * vehicle (moto_rpg) or a quadruped (ugv_recon_dog), and a Meshy biped (the civilians):
 * none has a `<man>_spine`.
 */
export function findGearBones(path: string): GearBone[] {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) parent[c] = i; });
  const men = names.filter((n) => n.endsWith('_spine')).map((n) => n.slice(0, -'_spine'.length));
  const skinJoints = new Set((glb.json.skins ?? []).flatMap((s) => s.joints));
  const found = new Map<number, { bone: string; man: string; parent: string; meshes: Record<string, number> }>();
  for (const j of skinJoints) {
    const name = names[j];
    const own = men.filter((m) => name.startsWith(`${m}_`)).sort((a, b) => b.length - a.length)[0];
    let man = own;
    if (own !== undefined) {
      const suffix = name.slice(own.length + 1);
      if (RIG_BODY_BONES.has(suffix) || suffix === 'weapon' || suffix.endsWith('root')) continue;
    } else {
      for (let k = parent[j]; k >= 0; k = parent[k]) if (names[k].endsWith('_spine')) { man = names[k].slice(0, -'_spine'.length); break; }
      if (man === undefined) continue;
    }
    found.set(j, { bone: name, man, parent: parent[j] < 0 ? '' : names[parent[j]], meshes: {} });
  }
  for (const n of nodes) {
    if (n.mesh === undefined || n.skin === undefined || found.size === 0) continue;
    const mesh = meshes[n.mesh];
    const skin = glb.json.skins![n.skin];
    for (const prim of mesh.primitives) {
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      for (let i = 0; i < joints.count; i++) {
        let b = 0;
        for (let k = 1; k < 4; k++) if (weights.data[i * 4 + k] > weights.data[i * 4 + b]) b = k;
        const g = found.get(skin.joints[joints.data[i * 4 + b]]);
        if (g) g.meshes[mesh.name ?? ''] = (g.meshes[mesh.name ?? ''] ?? 0) + 1;
      }
    }
  }
  return [...found.values()].sort((a, b) => a.bone.localeCompare(b.bone));
}

/**
 * Whether a vertex on this joint is of the man's head, neck or trunk. What gives way or hangs on its own when he dies has a bone of its
 * own that rides the trunk in every living clip (the Rifle Squad's front, the Sarim headcloth, GH-2961; the engineer's reel, GH-1572), so it is still his trunk: without
 * it the Rifle Squad's belly had a hole, and 6 vertices of a still arm changed sides.
 */
function isTrunk(joint: string, figure: string): boolean {
  return joint.startsWith(`${figure}_`) && /^(head|neck|spine|cloth|reel|frontvest_[LR])$/.test(joint.slice(figure.length + 1));
}
