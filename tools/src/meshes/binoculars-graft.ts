/**
 * Graft at_spot's binoculars onto his chest in the SHIPPED `art/meshes/at_team.glb` (GH-1706), without re-importing
 * the team.
 *
 *     pnpm --filter @lions/tools exec tsx src/meshes/binoculars-graft.ts
 *
 * Then `pnpm encode:meshes` and `pnpm validate:meshes`. No motion or gait pass: nothing here moves a bone, a clip or
 * a foot, and the pass proves that before it writes (`proveUntouched`).
 *
 * ## Why a graft
 *
 * The team's importer (`tools/units/import_meshy_kdf_team.py`) needs the Spike launcher's Meshy remesh,
 * `art/meshy/spike-launcher-20261005-01a10c61/model.glb`. That download is git-ignored, no machine we know of still
 * has it, and Meshy no longer holds task 01a10c61 (a read on 26 Nov 2026 returned "not found"). The importer carries
 * the same change (`_chest_binoculars`), so a re-import, if the source ever comes back, builds the same glasses.
 *
 * ## What it does (the lead's approval, 26 Nov 2026, placement A)
 *
 *  - Drops the `metal` node and its mesh: the old binoculars, one 0.24 x 0.16 x 0.12 m box with no material and no
 *    UVs, rigid on at_spot_head at eye height. Nothing else in the file is `metal`.
 *  - Appends the glasses to the textured `uniform` primitive, rigid on at_spot_spine: two 8-sided barrels, radius
 *    0.034 m, 0.16 m long, hanging DOWN, centres 0.11 m apart across the figure, joined by a 0.05 (across) x 0.04 (up)
 *    x 0.03 (deep) bridge at the eyepiece end; their centre 0.30 m below the eye, 5 mm off the measured front of his
 *    torso. 68 triangles, flat-shaded, as `kit.prism`/`kit.box` export.
 *  - Every new vertex takes ONE uv: a helmet-crown texel in the helmet's darker olive (the 0.2 luminance quantile of
 *    the crown's olive-hued texels, as the importer picks it), so the role stays one primitive with one material.
 *
 * Everything the figure, the frame and the eye already have is read off the file itself: the old box's centre gives
 * the spotter's position and eye height (the importer set it at the figure's x + 0.16, its y, and the eye), his
 * spine-bound uniform vertices give the torso front, his head-bound ones the helmet crown.
 *
 * Frames: the file is glTF (+Y up). The importer's Blender frame is (x, y, z) = (gx, -gz, gy); the figure faces +X in
 * both.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Accessor, type Document, type Node, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import jpeg from 'jpeg-js';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
export const REL = 'art/meshes/at_team.glb';

export const BINO_DROP = 0.3;
export const BINO_R = 0.034;
export const BINO_LEN = 0.16;
export const BINO_SPACING = 0.11;
/** Blender frame: x deep, y across, z up. */
export const BINO_BRIDGE: readonly [number, number, number] = [0.03, 0.05, 0.04];
export const BINO_GAP = 0.005;
export const BINO_SIDES = 8;
/** The old box sat this far ahead of the figure's centre (`kit.binoculars`: `x0 + 0.16`). */
export const OLD_BOX_AHEAD = 0.16;
export const HELMET_CROWN = 0.08;
export const HELMET_DARK_Q = 0.2;

type V3 = [number, number, number];
export interface Geometry {
  /** glTF frame, flat-shaded: three vertices per triangle. */
  pos: Float32Array;
  nrm: Float32Array;
  tris: number;
}

/** Blender (x, y, z) -> glTF (x, z, -y). */
const toGl = ([x, y, z]: V3): V3 => [x, z, -y];

/** `kit.prism`'s vertices and faces, a straight barrel standing on +z from `at` (Blender frame). */
export function prism(r: number, height: number, at: V3, sides = BINO_SIDES): { verts: V3[]; faces: number[][] } {
  const verts: V3[] = [];
  for (const level of [0, height]) {
    for (let k = 0; k < sides; k++) {
      const a = (2 * Math.PI * k) / sides + Math.PI / sides;
      verts.push([at[0] + r * Math.cos(a), at[1] + r * Math.sin(a), at[2] + level]);
    }
  }
  const faces: number[][] = [];
  for (let k = 0; k < sides; k++) {
    const n = (k + 1) % sides;
    faces.push([k, n, sides + n, sides + k]);
  }
  faces.push([...Array(sides).keys()]);
  faces.push([...Array(sides).keys()].map((k) => 2 * sides - 1 - k));
  return { verts, faces };
}

/** `kit.box`: a cuboid of `size` centred on `at` (Blender frame). */
export function box(size: V3, at: V3): { verts: V3[]; faces: number[][] } {
  const [hx, hy, hz] = size.map((s) => s / 2) as V3;
  const verts: V3[] = [];
  for (const dz of [-hz, hz]) for (const [dx, dy] of [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]) verts.push([at[0] + dx, at[1] + dy, at[2] + dz]);
  const faces = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  return { verts, faces };
}

/** Fan-triangulate each part's faces, flat normals pointing away from the part's own centre, into the glTF frame. */
export function flatten(parts: { verts: V3[]; faces: number[][] }[]): Geometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  for (const part of parts) {
    const c = part.verts.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0]).map((s) => s / part.verts.length);
    for (const f of part.faces) {
      for (let t = 1; t + 1 < f.length; t++) {
        const a = part.verts[f[0]], b = part.verts[f[t]], d = part.verts[f[t + 1]];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
        let n: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const len = Math.hypot(...n);
        n = n.map((x) => x / len) as V3;
        const fc = f.reduce((s, i) => [s[0] + part.verts[i][0], s[1] + part.verts[i][1], s[2] + part.verts[i][2]], [0, 0, 0]).map((s) => s / f.length);
        const out = n[0] * (fc[0] - c[0]) + n[1] * (fc[1] - c[1]) + n[2] * (fc[2] - c[2]);
        const tri = out >= 0 ? [a, b, d] : [a, d, b];
        if (out < 0) n = n.map((x) => -x) as V3;
        for (const v of tri) {
          pos.push(...toGl(v));
          nrm.push(...toGl(n));
        }
      }
    }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), tris: pos.length / 9 };
}

/** The approved glasses (Blender frame inputs): torso front x, figure y, barrel centre height. */
export function binoculars(front: number, y: number, zc: number): Geometry {
  const bx = front + BINO_GAP + BINO_R;
  const parts = [-1, 1].map((side) => prism(BINO_R, BINO_LEN, [bx, y + (side * BINO_SPACING) / 2, zc - BINO_LEN / 2]));
  parts.push(box([...BINO_BRIDGE] as V3, [bx, y, zc + BINO_LEN / 2 - BINO_BRIDGE[2] / 2]));
  return flatten(parts);
}

const arr = (a: Accessor | null, what: string): ArrayLike<number> => {
  if (!a) throw new Error(`binoculars-graft: no ${what}`);
  return a.getArray() as ArrayLike<number>;
};

export interface Measured {
  figX: number;
  figY: number;
  eye: number;
  front: number;
  uv: [number, number];
  rgb: [number, number, number];
  olive: number;
  crown: number;
}

/** Everything the graft needs, read off the shipped file (see the header). */
export function measure(doc: Document, jpegBytes: Uint8Array): Measured {
  const root = doc.getRoot();
  const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
  const metal = byName.get('metal');
  const uniform = byName.get('uniform');
  if (!metal || !uniform) throw new Error('binoculars-graft: no metal/uniform node -- already grafted, or not the at_team file');
  const skin = uniform.getSkin();
  if (!skin) throw new Error('binoculars-graft: uniform is not skinned');
  const joints = skin.listJoints();
  const jIdx = (name: string): number => {
    const i = joints.findIndex((j) => j.getName() === name);
    if (i < 0) throw new Error(`binoculars-graft: no joint ${name}`);
    return i;
  };
  const head = jIdx('at_spot_head');
  const spine = jIdx('at_spot_spine');
  const mprims = metal.getMesh()?.listPrimitives() ?? [];
  if (mprims.length !== 1) throw new Error('binoculars-graft: metal is not one primitive');
  const mp = arr(mprims[0].getAttribute('POSITION'), 'metal POSITION');
  const mj = arr(mprims[0].getAttribute('JOINTS_0'), 'metal JOINTS_0');
  for (let i = 0; i < mj.length; i += 4) if (mj[i] !== head) throw new Error('binoculars-graft: metal is not rigid on at_spot_head');
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mp.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], mp[i + k]); hi[k] = Math.max(hi[k], mp[i + k]); }
  const c = lo.map((l, k) => (l + hi[k]) / 2);
  const figX = c[0] - OLD_BOX_AHEAD, figY = -c[2], eye = c[1];
  const zc = eye - BINO_DROP;

  const up = uniformPrim(uniform);
  const pos = arr(up.getAttribute('POSITION'), 'uniform POSITION');
  const jt = arr(up.getAttribute('JOINTS_0'), 'uniform JOINTS_0');
  const wt = arr(up.getAttribute('WEIGHTS_0'), 'uniform WEIGHTS_0');
  const uv = arr(up.getAttribute('TEXCOORD_0'), 'uniform TEXCOORD_0');
  const idx = arr(up.getIndices(), 'uniform indices');
  const rigidOn = (v: number, j: number): boolean => jt[v * 4] === j && wt[v * 4] === 1;
  let front = -Infinity;
  for (let v = 0; v < pos.length / 3; v++) {
    const h = pos[v * 3 + 1];
    if (rigidOn(v, spine) && h >= zc - BINO_LEN / 2 && h <= zc + BINO_LEN / 2) front = Math.max(front, pos[v * 3]);
  }
  if (!Number.isFinite(front)) throw new Error('binoculars-graft: no spine-bound torso in the barrel band');

  // The helmet crown: head-bound triangles whose centroid is within HELMET_CROWN of the head's top.
  const tris: { h: number; u: number; v: number }[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const vs = [idx[t], idx[t + 1], idx[t + 2]];
    if (!vs.every((v) => rigidOn(v, head))) continue;
    tris.push({
      h: vs.reduce((s, v) => s + pos[v * 3 + 1], 0) / 3,
      u: vs.reduce((s, v) => s + uv[v * 2], 0) / 3,
      v: vs.reduce((s, v) => s + uv[v * 2 + 1], 0) / 3,
    });
  }
  const top = Math.max(...tris.map((t) => t.h));
  const crown = tris.filter((t) => t.h >= top - HELMET_CROWN);
  const img = jpeg.decode(jpegBytes, { useTArray: true });
  const sample = (u: number, v: number): [number, number, number] => {
    const x = Math.min(img.width - 1, Math.max(0, Math.floor(u * img.width)));
    const y = Math.min(img.height - 1, Math.max(0, Math.floor(v * img.height)));
    const o = (y * img.width + x) * 4;
    return [img.data[o] / 255, img.data[o + 1] / 255, img.data[o + 2] / 255];
  };
  const olive = crown
    .map((t) => ({ t, rgb: sample(t.u, t.v) }))
    .filter(({ rgb }) => rgb[1] >= rgb[0] && rgb[1] > rgb[2])
    .map((o) => ({ ...o, lum: 0.2126 * o.rgb[0] + 0.7152 * o.rgb[1] + 0.0722 * o.rgb[2] }))
    .sort((a, b) => a.lum - b.lum);
  if (olive.length === 0) throw new Error('binoculars-graft: no olive-hued helmet crown texel');
  const pick = olive[Math.floor(HELMET_DARK_Q * (olive.length - 1))];
  return { figX, figY, eye, front, uv: [pick.t.u, pick.t.v], rgb: pick.rgb, olive: olive.length, crown: crown.length };
}

function uniformPrim(uniform: Node): Primitive {
  const prims = uniform.getMesh()?.listPrimitives() ?? [];
  if (prims.length !== 1) throw new Error('binoculars-graft: uniform is not one primitive');
  return prims[0];
}

/** Drop `metal`; append the glasses to `uniform`, rigid on at_spot_spine. Mutates `doc`. */
export function graft(doc: Document, m: Measured): Geometry {
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0];
  const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
  const metal = byName.get('metal')!;
  const uniform = byName.get('uniform')!;
  const spine = uniform.getSkin()!.listJoints().findIndex((j) => j.getName() === 'at_spot_spine');
  const g = binoculars(m.front, m.figY, m.eye - BINO_DROP);
  // `binoculars` takes the Blender frame: the front was measured as glTF x, which is Blender x; height is glTF y.
  const up = uniformPrim(uniform);
  const n0 = up.getAttribute('POSITION')!.getCount();
  const n = g.pos.length / 3;
  const cat = (name: string, extra: ArrayLike<number>, Ctor: Float32ArrayConstructor | Uint8ArrayConstructor | Uint16ArrayConstructor): void => {
    const old = up.getAttribute(name)!;
    const a = old.getArray()!;
    const out = new Ctor(a.length + extra.length);
    out.set(a as ArrayLike<number>);
    out.set(extra, a.length);
    up.setAttribute(name, doc.createAccessor().setType(old.getType()).setArray(out).setNormalized(old.getNormalized()).setBuffer(buffer));
  };
  const jointsOld = up.getAttribute('JOINTS_0')!.getArray();
  const JCtor = jointsOld instanceof Uint8Array ? Uint8Array : Uint16Array;
  if (spine > (JCtor === Uint8Array ? 255 : 65535)) throw new Error("binoculars-graft: at_spot_spine's index does not fit JOINTS_0");
  if (!(up.getAttribute('WEIGHTS_0')!.getArray() instanceof Float32Array)) throw new Error('binoculars-graft: WEIGHTS_0 is not FLOAT');
  const joints = new JCtor(n * 4);
  const weights = new Float32Array(n * 4);
  const uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    joints[i * 4] = spine;
    weights[i * 4] = 1;
    uvs[i * 2] = m.uv[0];
    uvs[i * 2 + 1] = m.uv[1];
  }
  cat('POSITION', g.pos, Float32Array);
  cat('NORMAL', g.nrm, Float32Array);
  cat('TEXCOORD_0', uvs, Float32Array);
  cat('JOINTS_0', joints, JCtor);
  cat('WEIGHTS_0', weights, Float32Array);
  const oldIdx = up.getIndices()!;
  const ia = oldIdx.getArray()!;
  if (n0 + n > 65535 && ia instanceof Uint16Array) throw new Error('binoculars-graft: the indices would overflow Uint16');
  const IdxCtor = ia instanceof Uint16Array ? Uint16Array : Uint32Array;
  const idx = new IdxCtor(ia.length + n);
  idx.set(ia as ArrayLike<number>);
  for (let i = 0; i < n; i++) idx[ia.length + i] = n0 + i;
  up.setIndices(doc.createAccessor().setType('SCALAR').setArray(idx).setBuffer(buffer));

  const metalMesh = metal.getMesh();
  metal.dispose();
  metalMesh?.dispose();
  for (const a of root.listAccessors()) if (a.listParents().every((p) => p === root)) a.dispose();
  return g;
}

const same = (a: ArrayLike<number> | null | undefined, b: ArrayLike<number> | null | undefined, upTo?: number): boolean => {
  if (!a || !b) return a === b;
  const len = upTo ?? a.length;
  if (upTo === undefined && a.length !== b.length) return false;
  if (b.length < len) return false;
  for (let i = 0; i < len; i++) if (a[i] !== b[i]) return false;
  return true;
};

/**
 * What must not move, compared between the file before and after: every primitive but `uniform` and the dropped
 * `metal` (each attribute and the indices, value for value), `uniform`'s own old values as a prefix, every animation
 * channel's input and output, the inverse bind matrices, every remaining node's TRS, the image bytes, and the scene
 * extras (`rl_gait`, `rl_motion`, `rl_figures`, `rl_pinned`). Returns the list of differences; empty is proof.
 */
export function proveUntouched(before: Document, after: Document): string[] {
  const bad: string[] = [];
  const nodes = (d: Document): Map<string, Node> => new Map(d.getRoot().listNodes().map((n) => [n.getName(), n]));
  const nb = nodes(before), na = nodes(after);
  for (const [name, b] of nb) {
    if (name === 'metal') {
      if (na.has('metal')) bad.push('metal is still there');
      continue;
    }
    const a = na.get(name);
    if (!a) { bad.push(`node ${name} is gone`); continue; }
    for (const k of ['getTranslation', 'getRotation', 'getScale'] as const) if (!same(b[k](), a[k]())) bad.push(`node ${name} ${k} moved`);
    const mb = b.getMesh(), ma = a.getMesh();
    if (!mb) continue;
    const pb = mb.listPrimitives(), pa = ma?.listPrimitives() ?? [];
    if (pb.length !== pa.length) { bad.push(`${name}: ${pb.length} -> ${pa.length} primitives`); continue; }
    pb.forEach((p, i) => {
      const q = pa[i];
      const prefix = name === 'uniform' ? p.getAttribute('POSITION')!.getCount() : undefined;
      for (const sem of p.listSemantics()) {
        const ab = p.getAttribute(sem)!.getArray(), aa = q.getAttribute(sem)?.getArray();
        const size = p.getAttribute(sem)!.getElementSize();
        if (!same(ab, aa, prefix === undefined ? undefined : prefix * size)) bad.push(`${name} ${sem} changed`);
      }
      const ib = p.getIndices()?.getArray(), ia = q.getIndices()?.getArray();
      if (!same(ib, ia, prefix === undefined ? undefined : ib?.length)) bad.push(`${name} indices changed`);
      if (p.getMaterial()?.getName() !== q.getMaterial()?.getName()) bad.push(`${name} material changed`);
    });
  }
  const anims = (d: Document) => d.getRoot().listAnimations();
  const ab = anims(before), aa = anims(after);
  if (ab.length !== aa.length) bad.push(`animations ${ab.length} -> ${aa.length}`);
  ab.forEach((anim, i) => {
    const other = aa[i];
    if (!other || other.getName() !== anim.getName()) { bad.push(`animation ${anim.getName()} missing`); return; }
    const cb = anim.listChannels(), ca = other.listChannels();
    if (cb.length !== ca.length) bad.push(`${anim.getName()}: channel count changed`);
    cb.forEach((ch, k) => {
      const o = ca[k];
      if (!o || o.getTargetNode()?.getName() !== ch.getTargetNode()?.getName() || o.getTargetPath() !== ch.getTargetPath()) { bad.push(`${anim.getName()} channel ${k} retargeted`); return; }
      const sb = ch.getSampler()!, sa = o.getSampler()!;
      if (!same(sb.getInput()?.getArray(), sa.getInput()?.getArray()) || !same(sb.getOutput()?.getArray(), sa.getOutput()?.getArray()) || sb.getInterpolation() !== sa.getInterpolation()) {
        bad.push(`${anim.getName()} channel ${k} keys changed`);
      }
    });
  });
  const skins = (d: Document) => d.getRoot().listSkins();
  skins(before).forEach((s, i) => {
    const t = skins(after)[i];
    if (!t || !same(s.getInverseBindMatrices()?.getArray(), t.getInverseBindMatrices()?.getArray())) bad.push(`skin ${i} inverse binds changed`);
    if (!t || s.listJoints().map((j) => j.getName()).join() !== t.listJoints().map((j) => j.getName()).join()) bad.push(`skin ${i} joints changed`);
  });
  const imgs = (d: Document) => d.getRoot().listTextures().map((t) => t.getImage());
  imgs(before).forEach((im, i) => { if (!same(im, imgs(after)[i])) bad.push(`texture ${i} bytes changed`); });
  const xb = JSON.stringify(before.getRoot().listScenes()[0].getExtras());
  const xa = JSON.stringify(after.getRoot().listScenes()[0].getExtras());
  if (xb !== xa) bad.push('scene extras changed');
  return bad;
}

export async function main(): Promise<void> {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const file = path.join(REPO, REL);
  const bytes = new Uint8Array(readFileSync(file));
  const before = await io.readBinary(bytes);
  const doc = await io.readBinary(bytes);
  const tex = doc.getRoot().listTextures()[0];
  if (!tex || tex.getMimeType() !== 'image/jpeg') throw new Error('binoculars-graft: no JPEG base colour');
  const m = measure(doc, tex.getImage()!);
  const g = graft(doc, m);
  const out = await io.writeBinary(doc);
  const bad = proveUntouched(before, await io.readBinary(out));
  if (bad.length > 0) throw new Error(`binoculars-graft: refusing to write, the graft moved more than the glasses:\n  ${bad.join('\n  ')}`);
  writeFileSync(file, out);
  const r = (x: number): string => x.toFixed(3);
  console.log(
    `BINOCULARS GRAFT at_spot at (${r(m.figX)}, ${r(m.figY)}), eye ${r(m.eye)}; torso front x ${r(m.front)} at height ${r(m.eye - BINO_DROP)}; ` +
      `${g.tris} tris on at_spot_spine; helmet uv (${m.uv.map((x) => x.toFixed(4)).join(', ')}) rgb (${m.rgb.map(r).join(', ')}) ` +
      `(q${HELMET_DARK_Q} of ${m.olive} olive of ${m.crown} crown triangles); proof: nothing else moved; wrote ${REL} -- encode next`
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
