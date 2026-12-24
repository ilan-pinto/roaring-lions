/**
 * The readings under the hand gates (GH-746), in a module that registers no tests. A test file that exports a helper
 * re-registers its own tests in whoever imports it, so the gates (`mesh_hand_census.test.ts`, `mesh_hand_holds.test.ts`,
 * `mesh_armed.test.ts`, `mesh_fragments.test.ts`) keep their exemption tables to themselves and read through here.
 */
import { computeSkinMats, CONTACT_RADIUS_M, measureGrip, nodeWorlds, pointTriDist, readAccessor, readClip, skinPoint, type Accessor, type GlbFile, type Mat4 } from './mesh_gait';
import { figureBuilds, handAssembly, handsExtras, isTwin, owns, readRoleMeshes, trianglesOf } from './mesh_figures';

// ---- G1: the census ---------------------------------------------------------------------------------------------------

/** A living modelled hand: its pieces, and its triangle count's band (397 shipped; the spec's cap is 400). */
export const HAND_PIECES = 7;
export const HAND_TRIANGLES: readonly [number, number] = [350, 400];
/**
 * A hand that is the figure's own sculpt (a Meshy figure generated with its fists closed on its carbine and skinned,
 * `rl_hands.source === 'meshy'`, the 1 Nov pilot): ONE welded piece on its bone, and the Meshy pilot design's band of
 * triangles at a 10,000-triangle remesh (section 5: each living hand 200 to 450).
 */
export const FUSED_HAND_PIECES = 1;
export const FUSED_HAND_TRIANGLES: readonly [number, number] = [200, 450];

/** The hands' provenance a file declares: `'meshy'` for the sculpted fused fists, else the generator's. */
export function handsSource(glb: GlbFile): string | null {
  const e = (glb.json.scenes?.[0]?.extras ?? {}) as { rl_hands?: { source?: string } };
  return e.rl_hands?.source ?? null;
}

/** Why a file fails the hand census, as a list. Empty is a pass. */
export function censusViolations(glb: GlbFile): string[] {
  const meshes = readRoleMeshes(glb);
  const builds = figureBuilds(glb);
  const out: string[] = [];
  const fused = handsSource(glb) === 'meshy';
  const pieces = fused ? FUSED_HAND_PIECES : HAND_PIECES;
  const band = fused ? FUSED_HAND_TRIANGLES : HAND_TRIANGLES;
  for (const p of builds.filter((b) => !isTwin(b, builds))) {
    let hands = 0;
    for (const side of ['L', 'R'] as const) {
      const h = handAssembly(glb, p, side, meshes);
      if (h.triangles === 0) { out.push(`${p}_hand_${side}: no hand assembly on its bone`); continue; }
      hands += 1;
      if (h.pieces !== pieces) out.push(`${p}_hand_${side}: ${h.pieces} pieces, ${fused ? 'a sculpted hand is one' : `the generator makes ${pieces}`}`);
      if (h.triangles < band[0] || h.triangles > band[1]) out.push(`${p}_hand_${side}: ${h.triangles} triangles outside ${band.join('-')}`);
    }
    if (hands !== 2) out.push(`${p}: ${hands} hands, not 2`);
  }
  return out;
}

// ---- G3: the holds ----------------------------------------------------------------------------------------------------

export const GRIP_HZ = 30;

/** A team is a closed-hands team when every figure has both hands as modelled assemblies AND the pass declared the poses. */
export function hasClosedHands(glb: GlbFile): boolean {
  if (handsExtras(glb) === null) return false;
  const meshes = readRoleMeshes(glb);
  const builds = figureBuilds(glb);
  return builds
    .filter((b) => !isTwin(b, builds))
    .every((b) => (['L', 'R'] as const).every((s) => handAssembly(glb, b, s, meshes).triangles > 0));
}

/** Lowest palm-side contact of either hand over `clip`, for one figure. */
export function lowestContact(glb: GlbFile, clip: string, fig: string): { fire: number; support: number } {
  const r = measureGrip('', clip, fig, { glb, hz: GRIP_HZ });
  return { fire: r.fire.contact ?? 0, support: r.support.contact ?? 0 };
}

// ---- G8: armed --------------------------------------------------------------------------------------------------------

const ARMED_ROLES: ReadonlySet<string> = new Set(['weapon', 'launcher', 'charge']);

/** The builds of a file that carry no weapon or charge part of their own (walker twins read through their base). The scraps of cloth a sculpt left
 *  on a rifle (`_shreds`, GH-1572) arm nobody. */
export function unarmedBuilds(glb: GlbFile): string[] {
  const meshes = readRoleMeshes(glb);
  const builds = figureBuilds(glb);
  const armed = new Set<string>();
  for (const m of meshes) {
    if (!ARMED_ROLES.has(m.role)) continue;
    for (const t of trianglesOf(m)) for (const p of builds) if (owns(p, t.bone) && !/death|_shreds$/.test(t.bone)) armed.add(p);
  }
  return builds.filter((p) => !isTwin(p, builds) && !armed.has(p));
}

// ---- G3 for a held object that is not the carbine (the Mortar + Spike uplift, 20 Nov 2026) ---------------------------

/**
 * Lowest palm-side contact of one hand on a declared OBJECT over a window of `clip`: the share, by area, of the hand's
 * palm-side triangles (in the hand bone's own bind frame: facing -z, past the wrist plane +y -- `measureGrip`'s reading)
 * whose centroid lies within `CONTACT_RADIUS_M` of the object's surface. The object is every triangle whose vertices'
 * dominant joint is one of `objectJoints` (any role: a mortar on the team's `prop`, a round on its own bone). An instant
 * at which the object is not drawn (scaled out) reads 0 -- a hand declared on a hidden object is not holding it.
 * Independent of the motion pass: it reads the bytes, skinned through the file's own joints.
 */
export function lowestObjectContact(glb: GlbFile, clip: string, prefix: string, side: 'L' | 'R', objectJoints: readonly string[], window: readonly [number, number] = [0, Infinity], hz = GRIP_HZ): number {
  const nodes = glb.json.nodes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const handJoint = names.indexOf(`${prefix}_hand_${side}`);
  if (handJoint < 0) throw new Error(`${prefix}_hand_${side}: no such bone`);
  const objJoints = new Set(objectJoints.map((j) => {
    const i = names.indexOf(j);
    if (i < 0) throw new Error(`${j}: no such bone`);
    return i;
  }));
  type Mesh = { pos: Accessor; joints: Accessor; weights: Accessor; ibm: Accessor | null; skin: { joints: number[] }; index: Accessor };
  const ms: Mesh[] = [];
  for (const n of nodes) {
    if (n.mesh === undefined || n.skin === undefined) continue;
    const prim = glb.json.meshes![n.mesh].primitives[0];
    const skin = glb.json.skins![n.skin];
    ms.push({
      pos: readAccessor(glb, prim.attributes.POSITION), joints: readAccessor(glb, prim.attributes.JOINTS_0),
      weights: readAccessor(glb, prim.attributes.WEIGHTS_0), ibm: skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices),
      skin, index: readAccessor(glb, prim.indices!),
    });
  }
  const dom = (m: Mesh, i: number): number => {
    let b = 0;
    for (let k = 1; k < 4; k++) if (m.weights.data[i * 4 + k] > m.weights.data[i * 4 + b]) b = k;
    return m.skin.joints[m.joints.data[i * 4 + b]];
  };
  const at = (m: Mesh, i: number): V3t => [m.pos.data[i * 3], m.pos.data[i * 3 + 1], m.pos.data[i * 3 + 2]];
  const palm: { m: Mesh; t: [number, number, number] }[] = [];
  const obj: { m: Mesh; t: [number, number, number] }[] = [];
  for (const m of ms) {
    const sk = m.skin.joints.indexOf(handJoint);
    const ibm = sk >= 0 && m.ibm ? Float64Array.from({ length: 16 }, (_, k) => m.ibm!.data[sk * 16 + k]) : null;
    for (let f = 0; f + 2 < m.index.data.length; f += 3) {
      const t: [number, number, number] = [m.index.data[f], m.index.data[f + 1], m.index.data[f + 2]];
      const js = t.map((i) => dom(m, i));
      if (js.every((j) => objJoints.has(j))) { obj.push({ m, t }); continue; }
      if (ibm && js.every((j) => j === handJoint)) {
        const [A, B, C] = t.map((i) => mat4Point(ibm, at(m, i)));
        const nrm = cross3(sub3(B, A), sub3(C, A));
        const nl = Math.hypot(nrm[0], nrm[1], nrm[2]);
        if (nl < 1e-12 || nrm[2] / nl > -0.3 || (A[1] + B[1] + C[1]) / 3 <= 0) continue;
        palm.push({ m, t });
      }
    }
  }
  if (palm.length < 10) throw new Error(`${prefix}_hand_${side}: ${palm.length} palm-side triangles`);
  if (obj.length < 10) throw new Error(`${objectJoints.join('/')}: ${obj.length} object triangles`);
  const { tracks, start, end } = readClip(glb, clip);
  let lowest = Infinity;
  const t0 = Math.max(start, start + window[0]), t1 = Math.min(end, start + window[1]);
  for (let t = t0; t <= t1 + 1e-9; t += 1 / hz) {
    const worlds = nodeWorlds(glb, tracks, Math.min(t, t1));
    const mats = new Map<Mesh, Mat4[]>(ms.map((m) => [m, computeSkinMats(m.skin, worlds, m.ibm)]));
    const P = (m: Mesh, i: number): V3t => skinPoint(m.pos, m.joints, m.weights, i, mats.get(m)!);
    const objTris = obj.map(({ m, t: tr }) => tr.map((i) => P(m, i)) as [V3t, V3t, V3t]);
    // not drawn: every object vertex collapsed to a point
    let span = 0;
    for (const tri of objTris) span = Math.max(span, Math.hypot(tri[0][0] - objTris[0][0][0], tri[0][1] - objTris[0][0][1], tri[0][2] - objTris[0][0][2]));
    if (span < 1e-4) { lowest = 0; continue; }
    let area = 0, near = 0;
    for (const { m, t: tr } of palm) {
      const [A, B, C] = tr.map((i) => P(m, i));
      const ar = Math.hypot(...cross3(sub3(B, A), sub3(C, A))) / 2;
      const c: V3t = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3];
      let d = Infinity;
      for (const ot of objTris) { d = Math.min(d, pointTriDist(c, ot[0], ot[1], ot[2])); if (d < CONTACT_RADIUS_M) break; }
      area += ar;
      if (d < CONTACT_RADIUS_M) near += ar;
    }
    lowest = Math.min(lowest, near / area);
  }
  return lowest;
}

type V3t = [number, number, number];
const sub3 = (a: V3t, b: V3t): V3t => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3t, b: V3t): V3t => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function mat4Point(m: ArrayLike<number>, p: V3t): V3t {
  return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
}
