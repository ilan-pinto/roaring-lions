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
 * ## What it does (the lead's approval, 26 Nov 2026: placement A, then option B after the infantry review)
 *
 *  - Drops the `metal` node and its mesh: the old binoculars, one 0.24 x 0.16 x 0.12 m box with no material and no
 *    UVs, rigid on at_spot_head at eye height. Nothing else in the file is `metal`.
 *  - Appends the glasses to the textured `uniform` primitive, rigid on at_spot_spine: two 8-sided barrels, radius
 *    0.034 m, 0.16 m long, hanging down, centres 0.11 m apart across the figure, joined by a 0.05 (across) x 0.04 (up)
 *    x 0.03 (deep) bridge at the eyepiece end; their centre 0.30 m below the eye; the pair LEANING 25 degrees, top
 *    toward the chest, and RESTING 5 mm off the most forward body surface inside its own width (`restAxisX`, against
 *    ray-cast chest samples: on this figure the top of the pouch row). Barrel sides smooth, caps and bridge flat.
 *  - Appends a neck strap (`band`): two 0.02 x 0.004 m bands from a lug on each barrel's outer side to his collar at
 *    1.45 m, 0.07 m either side of his centre line (ray-cast), rigid on at_spot_spine. 92 triangles in all.
 *  - The glasses take ONE uv, a helmet-crown texel in the helmet's darker olive (the 0.2 luminance quantile of the
 *    crown's olive-hued texels, as the importer picks it); the strap takes ONE uv, the median dark plate-carrier
 *    texel at least `ATLAS_MARGIN_PX` from every edge of the figure's half of the atlas (an edge texel bleeds in the
 *    Spike's half at distant mip levels). The role stays one primitive with one material.
 *
 * Everything the figure, the frame and the eye already have is read off the file itself: the old box's centre gives
 * the spotter's position and eye height (the importer set it at the figure's x + 0.16, its y, and the eye), his
 * spine-bound uniform vertices give the torso front, his head-bound ones the helmet crown.
 *
 * Frames: the file is glTF (+Y up). The importer's Blender frame is (x, y, z) = (gx, -gz, gy); the figure faces +X in
 * both.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Accessor, type Document, type Material, type Node, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import jpeg from 'jpeg-js';
import { isMain } from '../../is-main.mjs';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
export const REL = 'art/meshes/at_team.glb';
/** The pre-graft file: at_team.glb as shipped before GH-1706 (last written by 7dae29e2f, PR 445). The pass always
 *  starts from these bytes, so it can be re-run with other numbers. */
export const BASE_REV = '7dae29e2f';

export const BINO_DROP = 0.3;
export const BINO_R = 0.034;
export const BINO_LEN = 0.16;
export const BINO_SPACING = 0.11;
/** Blender frame: x deep, y across, z up. */
export const BINO_BRIDGE: readonly [number, number, number] = [0.03, 0.05, 0.04];
export const BINO_GAP = 0.005;
export const BINO_SIDES = 8;
/** Lean of the barrels from vertical, top toward the chest (degrees): the lead's option B, 26 Nov 2026. */
export const BINO_TILT_DEG = 25;
/** The neck strap (the lead, 26 Nov 2026): two flat bands from each barrel's eyepiece end to his collar. */
export const STRAP_WIDTH = 0.02;
export const STRAP_THICK = 0.004;
/** Where each band meets the collar: this height (glTF y, absolute), this far either side of his centre line. */
export const COLLAR_HEIGHT = 1.45;
export const COLLAR_OFF = 0.07;
/** The band's back face sits this far off the collar surface. */
export const STRAP_LIFT = 0.001;
/** The lug: this far below the barrel's top, on its outer side. */
export const LUG_DOWN = 0.012;
/** A plate-carrier texel is "black" below this luminance (sRGB-encoded); the strap takes the median of those. */
export const STRAP_DARK_LUM = 0.12;
/** A strap texel keeps this far (in pixels of the decoded atlas) from every edge of the figure's half of the atlas. */
export const ATLAS_MARGIN_PX = 32;
/** Half the glasses' width across the figure, for the footprint they rest against: 0.11 / 2 + 0.034. */
export const BINO_HALF_WIDTH = BINO_SPACING / 2 + BINO_R;
/** The old box sat this far ahead of the figure's centre (`kit.binoculars`: `x0 + 0.16`). */
export const OLD_BOX_AHEAD = 0.16;
export const HELMET_CROWN = 0.08;
export const HELMET_DARK_Q = 0.2;

type V3 = [number, number, number];
/** A part: Blender-frame vertices and polygons; a barrel also carries its axis, for smooth side normals. */
export interface Part { verts: V3[]; faces: number[][]; axis?: [V3, V3] }
export interface Geometry {
  /** glTF frame: three vertices per triangle. Barrel sides smooth, everything else flat. */
  pos: Float32Array;
  nrm: Float32Array;
  tris: number;
  /** The first strap vertex; every vertex before it is the glasses (= vertex count when there is no strap). */
  strapFrom: number;
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/** Blender (x, y, z) -> glTF (x, z, -y). */
const toGl = ([x, y, z]: V3): V3 => [x, z, -y];

/** `kit.prism`'s vertices and faces, a straight barrel standing on +z from `at` (Blender frame). */
export function prism(r: number, height: number, at: V3, sides = BINO_SIDES): Part {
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
  return { verts, faces, axis: [[at[0], at[1], at[2]], [at[0], at[1], at[2] + height]] };
}

/** `kit.box`: a cuboid of `size` centred on `at` (Blender frame). */
export function box(size: V3, at: V3): Part {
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

/** A flat band `width` x `thick` running from `a` to `b` (Blender frame), its width across the figure (y). Same
 *  vertex layout as `box`: the ring at `a` first. */
export function band(a: V3, b: V3, width = STRAP_WIDTH, thick = STRAP_THICK): Part {
  const d = unit(sub(b, a));
  const across: V3 = [0, 1, 0];
  const w = unit(sub(across, [d[0] * dot(across, d), d[1] * dot(across, d), d[2] * dot(across, d)]));
  const t = cross(d, w);
  const verts: V3[] = [];
  for (const e of [a, b]) {
    for (const [sw, st] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      verts.push([0, 1, 2].map((k) => e[k] + (sw * width * w[k]) / 2 + (st * thick * t[k]) / 2) as V3);
    }
  }
  return { verts, faces: box([1, 1, 1], [0, 0, 0]).faces };
}

/**
 * Fan-triangulate each part's faces into the glTF frame, wound and lit away from the part's own centre. A barrel's
 * four-sided SIDE faces take smooth normals, each vertex's pointing straight out from the barrel axis, so eight
 * facets read as a round tube; its caps and every other part stay flat.
 */
export function flatten(parts: Part[]): Geometry {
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
        const smooth = part.axis && f.length === 4 ? part.axis : null;
        for (const v of tri) {
          pos.push(...toGl(v));
          if (smooth) {
            const u = unit(sub(smooth[1], smooth[0]));
            const r = sub(v, smooth[0]);
            const along = dot(r, u);
            nrm.push(...toGl(unit([r[0] - along * u[0], r[1] - along * u[1], r[2] - along * u[2]])));
          } else nrm.push(...toGl(n));
        }
      }
    }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), tris: pos.length / 9, strapFrom: pos.length / 3 };
}

/** The flat back face's horizontal distance from a barrel's axis, for a barrel leaning `tiltDeg`. */
export const backOffset = (tiltDeg: number): number => (BINO_R * Math.cos(Math.PI / BINO_SIDES)) / Math.cos((tiltDeg * Math.PI) / 180);

/**
 * The approved glasses (Blender frame: x deep, y across, z up). `axisX` is the barrels' axis at the centre height
 * `zc`; `y` the figure's centre line. A `tiltDeg` leans the pair about its centre, top toward -x (the chest).
 */
export function binoculars(axisX: number, y: number, zc: number, tiltDeg = BINO_TILT_DEG, collars?: readonly [V3, V3]): Geometry & { lugs: [V3, V3] } {
  const parts: Part[] = [-1, 1].map((side) => prism(BINO_R, BINO_LEN, [0, y + (side * BINO_SPACING) / 2, zc - BINO_LEN / 2]));
  parts.push(box([...BINO_BRIDGE] as V3, [0, y, zc + BINO_LEN / 2 - BINO_BRIDGE[2] / 2]));
  const t = (tiltDeg * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
  const lean = ([x, py, z]: V3): V3 => [axisX + x * c - (z - zc) * sn, py, zc + x * sn + (z - zc) * c];
  for (const part of parts) {
    part.verts = part.verts.map(lean);
    if (part.axis) part.axis = [lean(part.axis[0]), lean(part.axis[1])];
  }
  // Each lug on the barrel's OUTER side, just below its eyepiece end; side -1 is the -y barrel.
  const lugs = [-1, 1].map((side) => lean([0, y + side * (BINO_SPACING / 2 + BINO_R), zc + BINO_LEN / 2 - LUG_DOWN])) as [V3, V3];
  const glasses = flatten(parts);
  if (!collars) return { ...glasses, lugs };
  const strap = flatten([band(lugs[0], collars[0]), band(lugs[1], collars[1])]);
  const cat = (a: Float32Array, b: Float32Array): Float32Array => { const o = new Float32Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
  return { pos: cat(glasses.pos, strap.pos), nrm: cat(glasses.nrm, strap.nrm), tris: glasses.tris + strap.tris, strapFrom: glasses.pos.length / 3, lugs };
}

/**
 * Where the barrels' axis rests: slid back toward the body until their flat back face is `BINO_GAP` from the most
 * forward body vertex inside their own footprint (the spotter's front-half vertices within `BINO_HALF_WIDTH` of his
 * centre line and inside the barrels' height span). `chest` is (x, height) pairs, Blender x / glTF y.
 * Returns the axis x, and the gap behind the back face at the lowest, contact and highest chest samples.
 */
export function restAxisX(chest: readonly (readonly [number, number])[], zc: number, tiltDeg = BINO_TILT_DEG): { axisX: number; contactHeight: number; gapTop: number; gapBottom: number } {
  const t = (tiltDeg * Math.PI) / 180;
  const half = (BINO_LEN / 2) * Math.cos(t);
  const span = chest.filter(([, h]) => h >= zc - half && h <= zc + half);
  if (span.length === 0) throw new Error('binoculars-graft: no chest vertex behind the glasses');
  const need = ([x, h]: readonly [number, number]): number => x + BINO_GAP + backOffset(tiltDeg) + (h - zc) * Math.tan(t);
  let best = span[0];
  for (const p of span) if (need(p) > need(best)) best = p;
  const axisX = need(best);
  const gap = ([x, h]: readonly [number, number]): number => axisX - (h - zc) * Math.tan(t) - backOffset(tiltDeg) - x;
  const near = (target: number): number => Math.min(...span.filter(([, h]) => Math.abs(h - target) <= 0.0101).map(gap));
  return { axisX, contactHeight: best[1], gapTop: near(zc + half - 0.02), gapBottom: near(zc - half + 0.02) };
}

const arr = (a: Accessor | null, what: string): ArrayLike<number> => {
  if (!a) throw new Error(`binoculars-graft: no ${what}`);
  return a.getArray() as ArrayLike<number>;
};

export interface Measured {
  figX: number;
  figY: number;
  eye: number;
  /** The barrels' centre below the eye, m. */
  drop: number;
  /** The spotter's front surface behind the glasses, ray-cast: (x, height), glTF x / y. */
  chest: [number, number][];
  /** Where each strap meets the collar, Blender frame, the -y side first (pairs with `binoculars`' lugs). */
  collars: [V3, V3];
  uv: [number, number];
  rgb: [number, number, number];
  olive: number;
  crown: number;
  strapUv: [number, number];
  strapRgb: [number, number, number];
  dark: number;
}

/** Everything the graft needs, read off the shipped file (see the header). */
export function measure(doc: Document, jpegBytes: Uint8Array, drop = BINO_DROP): Measured {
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
  const zc = eye - drop;

  const up = uniformPrim(uniform);
  const pos = arr(up.getAttribute('POSITION'), 'uniform POSITION');
  const jt = arr(up.getAttribute('JOINTS_0'), 'uniform JOINTS_0');
  const wt = arr(up.getAttribute('WEIGHTS_0'), 'uniform WEIGHTS_0');
  const uv = arr(up.getAttribute('TEXCOORD_0'), 'uniform TEXCOORD_0');
  const idx = arr(up.getIndices(), 'uniform indices');
  const rigidOn = (v: number, j: number): boolean => jt[v * 4] === j && wt[v * 4] === 1;
  // The body the glasses rest against, as a SURFACE: horizontal rays cast toward the spotter (-x) at 5 mm steps of
  // height through the barrels' span, at five lines across their width, each meeting his triangles; the most forward
  // hit per ray is a chest sample. Vertices alone are too sparse (the plate carrier's front is a few large
  // triangles) and his widest point is the wrong one: the first build took a vertex 0.29 m to his side (x -0.121)
  // and stood the glasses 3-12 cm off his chest.
  const spotBone = new Set(joints.map((j, i) => (j.getName().startsWith('at_spot_') ? i : -1)).filter((i) => i >= 0));
  const tri: number[][] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const vs = [idx[t], idx[t + 1], idx[t + 2]];
    if (!vs.every((v) => spotBone.has(jt[v * 4]))) continue;
    if (vs.every((v) => pos[v * 3] <= figX)) continue;
    tri.push(vs.flatMap((v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]));
  }
  const chest: [number, number][] = [];
  const zFig = -figY;
  for (let h = zc - BINO_LEN / 2 - 0.02; h <= zc + BINO_LEN / 2 + 0.02 + 1e-9; h += 0.005) {
    for (let k = -2; k <= 2; k++) {
      const zr = zFig + (k / 2) * (BINO_HALF_WIDTH - 0.005);
      let best = -Infinity;
      for (const q of tri) {
        // Barycentric in the (height, across) plane: does the ray (h, zr) cross this triangle, and at what x?
        const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = q;
        const d = (y1 - y0) * (z2 - z0) - (y2 - y0) * (z1 - z0);
        if (Math.abs(d) < 1e-12) continue;
        const a = ((h - y0) * (z2 - z0) - (y2 - y0) * (zr - z0)) / d;
        const b = ((y1 - y0) * (zr - z0) - (h - y0) * (z1 - z0)) / d;
        if (a < 0 || b < 0 || a + b > 1) continue;
        best = Math.max(best, x0 + a * (x1 - x0) + b * (x2 - x0));
      }
      if (best > figX) chest.push([best, h]);
    }
  }
  if (chest.length === 0) throw new Error('binoculars-graft: no at_spot surface behind the glasses');
  // The collar: one ray per strap at COLLAR_HEIGHT, COLLAR_OFF either side of his centre line.
  const castX = (h: number, zr: number): number => {
    let best = -Infinity;
    for (const q of tri) {
      const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = q;
      const d = (y1 - y0) * (z2 - z0) - (y2 - y0) * (z1 - z0);
      if (Math.abs(d) < 1e-12) continue;
      const a = ((h - y0) * (z2 - z0) - (y2 - y0) * (zr - z0)) / d;
      const b = ((y1 - y0) * (zr - z0) - (h - y0) * (z1 - z0)) / d;
      if (a < 0 || b < 0 || a + b > 1) continue;
      best = Math.max(best, x0 + a * (x1 - x0) + b * (x2 - x0));
    }
    return best;
  };
  const collars = [-1, 1].map((side) => {
    const yB = figY + side * COLLAR_OFF; // Blender y; glTF z is -yB
    const x = castX(COLLAR_HEIGHT, -yB);
    if (!(x > figX)) throw new Error(`binoculars-graft: no collar surface at height ${COLLAR_HEIGHT}, y ${yB.toFixed(3)}`);
    return [x + STRAP_THICK / 2 + STRAP_LIFT, yB, COLLAR_HEIGHT] as V3;
  }) as [V3, V3];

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
  // The strap's black: his spine-bound front triangles (the plate carrier and its pouches) whose texel is dark; the
  // median of those by luminance.
  const dark: { u: number; v: number; rgb: [number, number, number]; lum: number }[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const vs = [idx[t], idx[t + 1], idx[t + 2]];
    if (!vs.every((v) => rigidOn(v, spine) && pos[v * 3] > figX)) continue;
    const u = vs.reduce((s2, v) => s2 + uv[v * 2], 0) / 3, v0 = vs.reduce((s2, v) => s2 + uv[v * 2 + 1], 0) / 3;
    const rgb = sample(u, v0);
    const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    const mu = ATLAS_MARGIN_PX / img.width, mv = ATLAS_MARGIN_PX / img.height;
    const inside = u >= mu && u <= 0.5 - mu && v0 >= mv && v0 <= 1 - mv;
    if (lum < STRAP_DARK_LUM && inside) dark.push({ u, v: v0, rgb, lum });
  }
  if (dark.length === 0) throw new Error('binoculars-graft: no dark plate-carrier texel for the strap');
  dark.sort((a, b) => a.lum - b.lum);
  const blk = dark[Math.floor((dark.length - 1) / 2)];
  return {
    figX, figY, eye, drop, chest, collars, uv: [pick.t.u, pick.t.v], rgb: pick.rgb, olive: olive.length, crown: crown.length,
    strapUv: [blk.u, blk.v], strapRgb: blk.rgb, dark: dark.length,
  };
}

function uniformPrim(uniform: Node): Primitive {
  const prims = uniform.getMesh()?.listPrimitives() ?? [];
  if (prims.length !== 1) throw new Error('binoculars-graft: uniform is not one primitive');
  return prims[0];
}

/** Drop `metal`; append the glasses to `uniform`, rigid on at_spot_spine. Mutates `doc`. */
export function graft(doc: Document, m: Measured, tiltDeg = BINO_TILT_DEG): ReturnType<typeof binoculars> & { rest: ReturnType<typeof restAxisX> } {
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0];
  const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
  const metal = byName.get('metal')!;
  const uniform = byName.get('uniform')!;
  const spine = uniform.getSkin()!.listJoints().findIndex((j) => j.getName() === 'at_spot_spine');
  // `binoculars` takes the Blender frame: glTF x is Blender x; height is glTF y.
  const rest = restAxisX(m.chest, m.eye - m.drop, tiltDeg);
  const g = binoculars(rest.axisX, m.figY, m.eye - m.drop, tiltDeg, m.collars);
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
    const tex = i < g.strapFrom ? m.uv : m.strapUv;
    uvs[i * 2] = tex[0];
    uvs[i * 2 + 1] = tex[1];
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
  return { ...g, rest };
}

const same = (a: ArrayLike<number> | null | undefined, b: ArrayLike<number> | null | undefined, upTo?: number): boolean => {
  if (!a || !b) return a === b;
  const len = upTo ?? a.length;
  if (upTo === undefined && a.length !== b.length) return false;
  if (b.length < len) return false;
  for (let i = 0; i < len; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** A material's content, for the proof: its factors and modes, and its base-colour texture's bytes (as a hash). */
function materialKey(m: Material | null): string {
  if (!m) return 'none';
  const img = m.getBaseColorTexture()?.getImage();
  let h = 0;
  if (img) for (let i = 0; i < img.length; i++) h = (h * 31 + img[i]) >>> 0;
  return JSON.stringify([m.getName(), m.getBaseColorFactor(), m.getMetallicFactor(), m.getRoughnessFactor(), m.getEmissiveFactor(), m.getAlphaMode(), m.getAlphaCutoff(), m.getDoubleSided(), img?.length ?? 0, h, m.getExtras()]);
}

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
  for (const name of na.keys()) if (!nb.has(name)) bad.push(`node ${name} added`);
  for (const [name, b] of nb) {
    if (name === 'metal') {
      if (na.has('metal')) bad.push('metal is still there');
      continue;
    }
    const a = na.get(name);
    if (!a) { bad.push(`node ${name} is gone`); continue; }
    for (const k of ['getTranslation', 'getRotation', 'getScale'] as const) if (!same(b[k](), a[k]())) bad.push(`node ${name} ${k} moved`);
    if (b.getParentNode()?.getName() !== a.getParentNode()?.getName()) bad.push(`node ${name} reparented`);
    const mb = b.getMesh(), ma = a.getMesh();
    if (!mb) continue;
    const pb = mb.listPrimitives(), pa = ma?.listPrimitives() ?? [];
    if (pb.length !== pa.length) { bad.push(`${name}: ${pb.length} -> ${pa.length} primitives`); continue; }
    pb.forEach((p, i) => {
      const q = pa[i];
      const prefix = name === 'uniform' ? p.getAttribute('POSITION')!.getCount() : undefined;
      if (p.listSemantics().join() !== q.listSemantics().join()) bad.push(`${name} attributes ${p.listSemantics()} -> ${q.listSemantics()}`);
      for (const sem of p.listSemantics()) {
        const xb = p.getAttribute(sem)!, xa = q.getAttribute(sem);
        const ab = xb.getArray(), aa = xa?.getArray();
        if (!xa || xb.getComponentType() !== xa.getComponentType() || xb.getNormalized() !== xa.getNormalized() || xb.getType() !== xa.getType()) bad.push(`${name} ${sem} type changed`);
        if (!same(ab, aa, prefix === undefined ? undefined : prefix * xb.getElementSize())) bad.push(`${name} ${sem} changed`);
      }
      const ib = p.getIndices()?.getArray(), ia = q.getIndices()?.getArray();
      if (!same(ib, ia, prefix === undefined ? undefined : ib?.length)) bad.push(`${name} indices changed`);
      if (materialKey(p.getMaterial()) !== materialKey(q.getMaterial())) bad.push(`${name} material changed`);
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
  const arg = (n: string): string | undefined => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
  const tilt = Number(arg('tilt') ?? BINO_TILT_DEG);
  const file = arg('out') ?? path.join(REPO, REL);
  const bytes = new Uint8Array(execFileSync('/usr/bin/git', ['-C', REPO, 'show', `${BASE_REV}:${REL}`], { maxBuffer: 1 << 28 }));
  const before = await io.readBinary(bytes);
  const doc = await io.readBinary(bytes);
  const tex = doc.getRoot().listTextures()[0];
  if (!tex || tex.getMimeType() !== 'image/jpeg') throw new Error('binoculars-graft: no JPEG base colour');
  const m = measure(doc, tex.getImage()!, Number(arg('drop') ?? BINO_DROP));
  const g = graft(doc, m, tilt);
  const out = await io.writeBinary(doc);
  const bad = proveUntouched(before, await io.readBinary(out));
  if (bad.length > 0) throw new Error(`binoculars-graft: refusing to write, the graft moved more than the glasses:\n  ${bad.join('\n  ')}`);
  writeFileSync(file, out);
  const r = (x: number): string => x.toFixed(3);
  console.log(
    `BINOCULARS GRAFT at_spot at (${r(m.figX)}, ${r(m.figY)}), eye ${r(m.eye)}; tilt ${tilt} deg; barrel axis x ${r(g.rest.axisX)} at height ${r(m.eye - m.drop)} (drop ${m.drop}), ` +
      `resting on the body at height ${r(g.rest.contactHeight)} (gap ${BINO_GAP}); gap behind the top ${(g.rest.gapTop * 1000).toFixed(0)} mm, the bottom ${(g.rest.gapBottom * 1000).toFixed(0)} mm; ` +
      `${g.tris} tris on at_spot_spine (${g.strapFrom / 3} glasses, ${g.tris - g.strapFrom / 3} strap); helmet uv (${m.uv.map((x) => x.toFixed(4)).join(', ')}) rgb (${m.rgb.map(r).join(', ')}) ` +
      `(q${HELMET_DARK_Q} of ${m.olive} olive of ${m.crown} crown triangles); strap lugs ${g.lugs.map((l) => `(${l.map(r).join(', ')})`).join(' ')} -> collars ` +
      `${m.collars.map((c) => `(${c.map(r).join(', ')})`).join(' ')}, lengths ${g.lugs.map((l, i) => r(Math.hypot(...sub(m.collars[i], l)))).join(' ')} m, ` +
      `black uv (${m.strapUv.map((x) => x.toFixed(4)).join(', ')}) rgb (${m.strapRgb.map(r).join(', ')}) (median of ${m.dark} dark carrier triangles); ` +
      `proof: nothing else moved; wrote ${path.relative(REPO, file)} -- encode next`
  );
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
