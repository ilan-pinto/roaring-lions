/**
 * `pnpm elbow:meshes` -- the free-elbow graft (GH-1846). Pipeline order, load-bearing:
 *
 *   export (Blender) -> hands:meshes -> motion:meshes -> gait:meshes -> THIS -> kit:meshes --teams -> encode:meshes
 *
 * `tools/units/rig.py` keyed the walk's free left forearm `elbow_l = +gait["elbow"] * max(0, sin(phase))` about the
 * WORLD lateral axis, where a positive angle swings a hanging limb BACKWARD: while the upper arm swung forward the
 * forearm bent behind it, 13-25 deg on the shipped crews (GH-1846 step 1). The sign is fixed in `rig.py`; this pass
 * corrects the shipped GLBs (most of their Meshy sources are gone, so `import_meshy_crew_team.py` / `import_meshy_officers.py`
 * cannot re-run), by turning each such key into the corrected `gait_pose`'s own value, `-gait["elbow"] * max(0, sin(phase))`.
 *
 * HOW. A pose key is the rest rotation times a pose delta, `q = r * d` (Blender's pose bone rotation, exported as the
 * node's local rotation). rig.py's `d` is a rotation by `theta` about the world lateral axis, expressed in the bone's
 * frame, so the corrected key is the same rotation by `-theta`: `r * conj(d)`, which is `r * conj(q) * r`. Nothing is
 * resampled and no time moves: each key is replaced by its own mirror, in place, in the accessor it already lives in.
 *
 * WHAT IT TOUCHES: the rotation output of `<prefix>_forearm_L` in `move` and `moveFire`, for the figures named in
 * `ELBOW_FIGURES` alone (measured in step 1; the deployed twins, launcher gunners and held arms are not named). Every other accessor, node, channel and image stays byte-identical, and `graftProof` checks that against the
 * written file before anything is kept.
 *
 * WHAT IT REFUSES, so a mistake cannot ship quietly:
 *   - a file already through this pass (`extras.rl_elbow`);
 *   - a key whose delta is not a rotation about the world lateral axis (within `AXIS_TOLERANCE_DEG`): that is not
 *     rig.py's elbow key, and mirroring it would be a guess;
 *   - a delta larger than `MAX_DELTA_RAD` (rig.py's amplitude is 0.30 rad times a gait scale);
 *   - a key bending the forearm the RIGHT way already (forward of its rest): the file is not what this pass fixes;
 *   - a forearm output accessor shared with any other channel.
 * Everything is deterministic (no noise, no clock).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Accessor, type Document, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { qconj, qmul, qrot, type Q, type V3 } from './motion/math';
import { isMain } from '../../is-main.mjs';

export const ELBOW_VERSION = 1;
/** Every team whose walk bent the free elbow behind the upper arm, and in each the figures MEASURED doing it (GH-1846
 *  step 1 and the tree-wide gate, `mesh_elbow.test.ts`): walking twins `*w`; their deployed twins, the launcher gunners
 *  and held arms never swing and are not touched. Eight teams' Meshy sources are gone, so this graft is their only route;
 *  at_nlos_team's source still exists (`art/meshy/mortar-team-20261001-01a0f89f/model.glb`), so a later re-export with
 *  the corrected rig.py gives the same clip this graft writes. at_team is RL Old Mac's (GH-1847). */
export const ELBOW_FIGURES: Readonly<Record<string, readonly string[]>> = {
  charge_squad: ['chg0', 'chg1'],
  breach_team: ['brc_cover', 'brc_point'],
  recoilless_team: ['rcl_firew', 'rcl_loadw'],
  manpad_team: ['mpd_spotw'],
  atgm_cell: ['atgm_crew0w', 'atgm_crew1w'],
  mortar_crew: ['emtr_crew0w', 'emtr_crew1w'],
  digger_crew: ['digw'],
  sniper_team: ['snp_a', 'snp_b'],
  at_nlos_team: ['nl_gunw', 'nl_loadw'],
  officer_engineer: ['dalia', 'sap'],
  officer_fires: ['rto'],
  officer_infantry: ['maya', 'sig'],
  recon_zikit: ['zk_radio', 'zk_spot'],
};
export const ELBOW_TEAMS = Object.keys(ELBOW_FIGURES);
export const ELBOW_CLIPS = ['move', 'moveFire'] as const;
/** How far a delta's axis may sit off the world lateral axis and still be rig.py's elbow key. */
export const AXIS_TOLERANCE_DEG = 2;
/** rig.py's `ELBOW_FREE_AMP` is 0.30 rad; the gait scale raises it, never past this. */
export const MAX_DELTA_RAD = 0.6;
/** A delta smaller than this is no rotation at all (the rest itself, or float noise). */
const NO_DELTA_RAD = 1e-5;
/** glTF's lateral axis: forward is +X, up is +Y, so Blender's world Y (the axis rig.py keys about) is glTF -Z. */
const LATERAL: V3 = [0, 0, -1];

const angleOf = (q: Q): number => 2 * Math.acos(Math.min(1, Math.abs(q[3])));

/** The rest rotation of `node` composed down from the scene root (the node's own rest included). */
function restWorld(node: Node): Q {
  const chain: Node[] = [];
  for (let n: Node | null = node; n; n = n.getParentNode()) chain.unshift(n);
  let q: Q = [0, 0, 0, 1];
  for (const c of chain) q = qmul(q, c.getRotation() as Q);
  return q;
}

export interface GraftedFigure {
  readonly prefix: string;
  readonly clip: string;
  readonly keys: number;
  /** The largest delta mirrored, rad. */
  readonly peakRad: number;
}
export interface GraftResult {
  readonly figures: readonly GraftedFigure[];
  /** Every accessor this pass rewrote (the proof's allowed set). */
  readonly accessors: ReadonlySet<Accessor>;
}

/** Mirrors the free-elbow keys of exactly `figures` (prefixes) in `doc`, in place. Throws on anything it refuses,
 *  including a listed figure with nothing to mirror (the bug this pass fixes is not there) or one that is missing. */
export function graftElbows(doc: Document, figures: readonly string[]): GraftResult {
  const root = doc.getRoot();
  if ((root.getExtras() as Record<string, unknown>).rl_elbow !== undefined) {
    throw new Error('elbow pass: this file is already through it (extras.rl_elbow)');
  }
  const nodes = root.listNodes();
  const grafted: GraftedFigure[] = [];
  const accessors = new Set<Accessor>();
  for (const prefix of figures) {
    const forearm = nodes.find((n) => n.getName() === `${prefix}_forearm_L`);
    if (!forearm) throw new Error(`elbow pass: no node ${prefix}_forearm_L`);
    let movedAny = false;
    const r = forearm.getRotation() as Q;
    // The delta's axis, taken to world space through the forearm's own rest frame (`world = parent * r * d`).
    const frame = restWorld(forearm);
    for (const clip of ELBOW_CLIPS) {
      const anim = root.listAnimations().find((a) => a.getName() === clip);
      if (!anim) continue;
      const channel = anim.listChannels().find((c) => c.getTargetNode() === forearm && c.getTargetPath() === 'rotation');
      const out = channel?.getSampler()?.getOutput();
      if (!channel || !out) continue;
      if (accessors.has(out)) {
        movedAny = true; // the twin clip shares it: already mirrored
        continue;
      }
      const src = out.getArray();
      if (!(src instanceof Float32Array)) throw new Error(`elbow pass: ${prefix}_forearm_L ${clip}: rotation output is not float32`);
      const vals = Float32Array.from(src);
      let peak = 0;
      let moved = 0;
      let prev: Q | null = null;
      for (let k = 0; k < vals.length / 4; k++) {
        const q = Array.from(vals.subarray(k * 4, k * 4 + 4)) as Q;
        const d = qmul(qconj(r), q);
        const theta = angleOf(d);
        if (theta < NO_DELTA_RAD) {
          prev = q;
          continue;
        }
        if (theta > MAX_DELTA_RAD) throw new Error(`elbow pass: ${prefix}_forearm_L ${clip} key ${k}: delta ${theta.toFixed(3)} rad > ${MAX_DELTA_RAD}`);
        const s = Math.sign(d[3]) || 1;
        const axisLocal: V3 = [d[0] * s, d[1] * s, d[2] * s];
        const n = Math.hypot(...axisLocal);
        const axisWorld = qrot(frame, [axisLocal[0] / n, axisLocal[1] / n, axisLocal[2] / n]);
        const along = axisWorld[0] * LATERAL[0] + axisWorld[1] * LATERAL[1] + axisWorld[2] * LATERAL[2];
        if (Math.abs(along) < Math.cos((AXIS_TOLERANCE_DEG * Math.PI) / 180)) {
          throw new Error(`elbow pass: ${prefix}_forearm_L ${clip} key ${k}: the delta's axis is ${(Math.acos(Math.min(1, Math.abs(along))) * 180 / Math.PI).toFixed(1)} deg off the lateral axis, not rig.py's elbow key`);
        }
        // `along > 0`: a positive rotation about Blender's world Y, the BACKWARD bend this pass corrects.
        if (along < 0) throw new Error(`elbow pass: ${prefix}_forearm_L ${clip} key ${k}: already bends forward; not the bug this pass fixes`);
        let fixed = qmul(r, qconj(d));
        if (prev !== null && fixed[0] * prev[0] + fixed[1] * prev[1] + fixed[2] * prev[2] + fixed[3] * prev[3] < 0) {
          fixed = [-fixed[0], -fixed[1], -fixed[2], -fixed[3]];
        }
        vals.set(fixed, k * 4);
        prev = fixed;
        peak = Math.max(peak, theta);
        moved++;
      }
      if (moved === 0) continue; // the arm never leaves its rest in this clip (a deployed crew man)
      // Only now, with keys to rewrite: the accessor must belong to this forearm's rotation alone (in this clip or its
      // twin), or editing it in place would move something else. (A deployed crew man's constant rest track is shared
      // with `down`, and is left alone above.)
      for (const a of root.listAnimations()) {
        for (const c of a.listChannels()) {
          if (c.getSampler()?.getOutput() !== out) continue;
          if (c.getTargetNode() !== forearm || c.getTargetPath() !== 'rotation' || !(ELBOW_CLIPS as readonly string[]).includes(a.getName())) {
            throw new Error(`elbow pass: ${prefix}_forearm_L's ${clip} rotation accessor is shared with ${a.getName()}/${c.getTargetNode()?.getName()}.${c.getTargetPath()}`);
          }
        }
      }
      out.setArray(vals);
      accessors.add(out);
      grafted.push({ prefix, clip, keys: moved, peakRad: peak });
      movedAny = true;
    }
    if (!movedAny) throw new Error(`elbow pass: ${prefix}_forearm_L has no backward elbow key in ${ELBOW_CLIPS.join(' or ')}: not the bug this pass fixes`);
  }
  root.setExtras({
    ...(root.getExtras() as Record<string, unknown>),
    rl_elbow: { version: ELBOW_VERSION, figures: [...figures], clips: [...ELBOW_CLIPS] },
  });
  return { figures: grafted, accessors };
}

const bytes = (a: Accessor): Uint8Array => {
  const arr = a.getArray();
  return arr === null ? new Uint8Array() : new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
};
const sameBytes = (x: Uint8Array, y: Uint8Array): boolean => x.length === y.length && x.every((b, i) => b === y[i]);

/**
 * The byte proof. `before` is the file as read, `after` the file as written; `allowed` holds the INDEXES of the
 * accessors the pass rewrote. Returns every violation found (empty: the proof holds):
 *   accessors  the same count, and every one outside `allowed` byte-identical with the same type, component type,
 *              count and normalisation; an allowed one keeps its type and count;
 *   channels   every animation keeps its name, its channels (target node name, path) and their interpolation, and
 *              every sampler keeps the same input accessor index;
 *   nodes      every node keeps its name, translation, rotation and scale;
 *   images     every image keeps its bytes.
 */
export function graftProof(before: Document, after: Document, allowed: ReadonlySet<number>): string[] {
  const out: string[] = [];
  const A = before.getRoot();
  const B = after.getRoot();
  const accA = A.listAccessors();
  const accB = B.listAccessors();
  if (accA.length !== accB.length) out.push(`accessors: ${accA.length} before, ${accB.length} after`);
  for (let i = 0; i < Math.min(accA.length, accB.length); i++) {
    const a = accA[i];
    const b = accB[i];
    if (a.getType() !== b.getType() || a.getCount() !== b.getCount()) out.push(`accessor ${i}: type or count changed`);
    if (allowed.has(i)) continue;
    if (a.getComponentType() !== b.getComponentType() || a.getNormalized() !== b.getNormalized()) out.push(`accessor ${i}: component type or normalisation changed`);
    if (!sameBytes(bytes(a), bytes(b))) out.push(`accessor ${i}: bytes changed`);
  }
  const animA = A.listAnimations();
  const animB = B.listAnimations();
  if (animA.length !== animB.length) out.push(`animations: ${animA.length} before, ${animB.length} after`);
  for (let i = 0; i < Math.min(animA.length, animB.length); i++) {
    const a = animA[i];
    const b = animB[i];
    if (a.getName() !== b.getName()) out.push(`animation ${i}: renamed ${a.getName()} -> ${b.getName()}`);
    const ca = a.listChannels();
    const cb = b.listChannels();
    if (ca.length !== cb.length) out.push(`animation ${a.getName()}: ${ca.length} channels before, ${cb.length} after`);
    for (let k = 0; k < Math.min(ca.length, cb.length); k++) {
      const x = ca[k];
      const y = cb[k];
      const sx = x.getSampler();
      const sy = y.getSampler();
      if (x.getTargetNode()?.getName() !== y.getTargetNode()?.getName() || x.getTargetPath() !== y.getTargetPath()) out.push(`animation ${a.getName()} channel ${k}: target changed`);
      if (sx?.getInterpolation() !== sy?.getInterpolation()) out.push(`animation ${a.getName()} channel ${k}: interpolation changed`);
      const ix = sx?.getInput();
      const iy = sy?.getInput();
      if ((ix ? accA.indexOf(ix) : -1) !== (iy ? accB.indexOf(iy) : -1)) out.push(`animation ${a.getName()} channel ${k}: input accessor changed`);
    }
  }
  const nA = A.listNodes();
  const nB = B.listNodes();
  if (nA.length !== nB.length) out.push(`nodes: ${nA.length} before, ${nB.length} after`);
  for (let i = 0; i < Math.min(nA.length, nB.length); i++) {
    const a = nA[i];
    const b = nB[i];
    const trs = (n: Node): string => JSON.stringify([n.getName(), n.getTranslation(), n.getRotation(), n.getScale()]);
    if (trs(a) !== trs(b)) out.push(`node ${i} (${a.getName()}): name or rest transform changed`);
  }
  const imA = A.listTextures();
  const imB = B.listTextures();
  if (imA.length !== imB.length) out.push(`images: ${imA.length} before, ${imB.length} after`);
  for (let i = 0; i < Math.min(imA.length, imB.length); i++) {
    if (!sameBytes(imA[i].getImage() ?? new Uint8Array(), imB[i].getImage() ?? new Uint8Array())) out.push(`image ${i}: bytes changed`);
  }
  return out;
}

export const ELBOW_IO = (): NodeIO => new NodeIO().registerExtensions(ALL_EXTENSIONS);

interface GlbParts {
  json: { accessors?: { bufferView?: number; byteOffset?: number; count: number; type: string; componentType: number }[]; bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]; extras?: Record<string, unknown> };
  bin: Uint8Array;
}
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** A GLB's JSON and BIN chunks, as they are on disk (no glTF library in between). */
export function splitGlb(glb: Uint8Array): GlbParts {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2) throw new Error('elbow pass: not a glTF 2 GLB');
  let off = 12;
  let json: GlbParts['json'] | null = null;
  let bin: Uint8Array | null = null;
  while (off < glb.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const body = glb.subarray(off + 8, off + 8 + len);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(body)) as GlbParts['json'];
    else if (type === CHUNK_BIN) bin = body;
    off += 8 + len;
  }
  if (json === null || bin === null) throw new Error('elbow pass: a GLB without its JSON or BIN chunk');
  return { json, bin };
}

/** A GLB from a JSON object and a BIN chunk, the JSON space-padded and the BIN zero-padded to 4 bytes, as the spec has it. */
export function joinGlb(json: unknown, bin: Uint8Array): Uint8Array {
  const raw = new TextEncoder().encode(JSON.stringify(json));
  const jlen = (raw.length + 3) & ~3;
  const blen = (bin.length + 3) & ~3;
  const out = new Uint8Array(12 + 8 + jlen + 8 + blen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, jlen, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.fill(0x20, 20, 20 + jlen);
  out.set(raw, 20);
  dv.setUint32(20 + jlen, blen, true);
  dv.setUint32(24 + jlen, CHUNK_BIN, true);
  out.set(bin, 28 + jlen);
  return out;
}

/**
 * Grafts one file in place. The new keys are computed through gltf-transform, but the file is NOT re-serialised by it
 * (a round trip snaps near-default node values to their defaults: an officer's 1e-7 rotations and 0.999 scales came
 * back as identity, which the byte proof refused): the new floats are patched into the BIN chunk at the target
 * accessors' own byte ranges, and the JSON gains `extras.rl_elbow` and nothing else. Two proofs run on the result
 * before it is kept: `graftProof` over the two documents, and a file-level one, that the BIN chunk differs from the
 * original only inside the patched ranges and has the same length.
 */
export async function graftFile(file: string, figures: readonly string[]): Promise<GraftResult> {
  const io = ELBOW_IO();
  const original = new Uint8Array(readFileSync(file));
  const doc = await io.readBinary(original);
  const accessorsBefore = doc.getRoot().listAccessors();
  const result = graftElbows(doc, figures);
  const { json, bin } = splitGlb(original);
  const patched = Uint8Array.from(bin);
  const ranges: [number, number][] = [];
  for (const acc of result.accessors) {
    const i = accessorsBefore.indexOf(acc);
    const ja = json.accessors?.[i];
    const bv = ja?.bufferView === undefined ? undefined : json.bufferViews?.[ja.bufferView];
    if (!ja || !bv || bv.buffer !== 0 || ja.type !== 'VEC4' || ja.componentType !== 5126) throw new Error(`elbow pass: accessor ${i} is not a float VEC4 in the GLB's own buffer`);
    if (bv.byteStride !== undefined && bv.byteStride !== 16) throw new Error(`elbow pass: accessor ${i} is interleaved (stride ${bv.byteStride})`);
    const start = (bv.byteOffset ?? 0) + (ja.byteOffset ?? 0);
    const vals = acc.getArray() as Float32Array;
    if (vals.length !== ja.count * 4) throw new Error(`elbow pass: accessor ${i} changed length`);
    const dv = new DataView(patched.buffer, patched.byteOffset + start, vals.length * 4);
    vals.forEach((v, k) => dv.setFloat32(k * 4, v, true));
    ranges.push([start, start + vals.length * 4]);
  }
  json.extras = { ...(json.extras ?? {}), rl_elbow: (doc.getRoot().getExtras() as Record<string, unknown>).rl_elbow };
  const written = joinGlb(json, patched);
  const before = await io.readBinary(original);
  const after = await io.readBinary(written);
  const allowed = new Set([...result.accessors].map((a) => accessorsBefore.indexOf(a)));
  const violations = [...graftProof(before, after, allowed), ...binProof(bin, splitGlb(written).bin, ranges)];
  if (violations.length > 0) throw new Error(`elbow pass: ${path.basename(file)} failed its byte proof:\n  ${violations.join('\n  ')}`);
  writeFileSync(file, written);
  return result;
}

/** The file-level proof: the same BIN length, and every differing byte inside one of `ranges`. */
export function binProof(before: Uint8Array, after: Uint8Array, ranges: readonly [number, number][]): string[] {
  if (before.length !== after.length) return [`bin: ${before.length} bytes before, ${after.length} after`];
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== after[i] && !ranges.some(([a, b]) => i >= a && i < b)) return [`bin: byte ${i} changed outside the patched ranges`];
  }
  return [];
}

async function main(): Promise<void> {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const teams = ids.length > 0 ? ids : ELBOW_TEAMS;
  for (const id of teams) {
    const figures = ELBOW_FIGURES[id];
    if (figures === undefined) throw new Error(`elbow pass: ${id} is not one of ${ELBOW_TEAMS.join(', ')}`);
    const file = path.join(repo, 'art', 'meshes', `${id}.glb`);
    const r = await graftFile(file, figures);
    const line = r.figures.map((f) => `${f.prefix}/${f.clip} ${f.keys} keys, peak ${((f.peakRad * 180) / Math.PI).toFixed(1)} deg`).join('; ');
    console.log(`${id}: ${line || 'nothing to graft'}`);
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
