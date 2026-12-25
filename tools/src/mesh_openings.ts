/**
 * What of a man is open (GH-3105), and what of his cloth is pulled (GH-3112), as the player's camera sees it. A small rasteriser with its own
 * arithmetic: it shares the skinning (`posed-mesh.ts`) with the pass that repairs both, and no measure of it.
 *
 * Every infantry material is double-sided, so a hole draws either the INSIDE of his cloth or, where two holes line up, the ground behind him.
 * An opening is a patch of such pixels. A part that was built inside out (a headcloth, a shield) draws its back everywhere and is no hole: each
 * part is first looked at by itself from six sides, and turned round if it shows mostly backs.
 */
import type { Document } from '@gltf-transform/core';
import { PosedMesh } from './meshes/motion/posed-mesh';
import { clipRange, Rig, tracksOf } from './meshes/motion/rig';

/** Pixels a metre at zoom 2.5 on a screen of two pixels a point. */
export const PX_PER_M = 75.4;
/** The play camera's height over the ground, radians. */
const ELEVATION = Math.PI / 6;
const FACINGS = 8;
const SIZE = 240;

export interface Opening {
  readonly man: string;
  readonly clip: string;
  readonly t: number;
  readonly facing: number;
  /** The largest patch, pixels at `PX_PER_M`. */
  readonly px: number;
}

export interface Pulled {
  readonly faces: number;
  readonly longestM: number;
  readonly where: string;
}

/** The men of a file, by the bone every one of them has. */
export const menOf = (rig: Rig): string[] => [...new Set(rig.nodes.map((n) => n.getName()).filter((n) => n.endsWith('_pelvis')).map((n) => n.slice(0, -'_pelvis'.length)))];

type Axes = readonly [right: readonly number[], up: readonly number[], toEye: readonly number[]];

const along = (a: readonly number[], x: number, y: number, z: number): number => a[0] * x + a[1] * y + a[2] * z;

/** Draws faces nearest first wins; calls `put(pixel, faceNumber, frontFacing)` for each pixel that ends up seen. */
function draw(pos: Float32Array, faces: Uint32Array, centre: readonly number[], axes: Axes, scale: number, size: number, put: (pixel: number, face: number, front: boolean) => void): void {
  const depth = new Float32Array(size * size).fill(-Infinity);
  const seen = new Int32Array(size * size).fill(-1);
  const facing = new Uint8Array(size * size);
  const [x, y, z] = [new Float64Array(3), new Float64Array(3), new Float64Array(3)];
  for (let f = 0; f * 3 < faces.length; f++) {
    for (let k = 0; k < 3; k++) {
      const v = faces[f * 3 + k] * 3;
      const [px, py, pz] = [pos[v] - centre[0], pos[v + 1] - centre[1], pos[v + 2] - centre[2]];
      x[k] = along(axes[0], px, py, pz) * scale + size / 2;
      y[k] = along(axes[1], px, py, pz) * scale + size / 2;
      z[k] = along(axes[2], px, py, pz);
    }
    const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
    if (Math.abs(area) < 1e-12) continue;
    const [x0, x1] = [Math.max(0, Math.ceil(Math.min(x[0], x[1], x[2]) - 0.5)), Math.min(size - 1, Math.floor(Math.max(x[0], x[1], x[2]) - 0.5))];
    const [y0, y1] = [Math.max(0, Math.ceil(Math.min(y[0], y[1], y[2]) - 0.5)), Math.min(size - 1, Math.floor(Math.max(y[0], y[1], y[2]) - 0.5))];
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const [dx, dy] = [i + 0.5 - x[0], j + 0.5 - y[0]];
        const b = (dx * (y[2] - y[0]) - (x[2] - x[0]) * dy) / area;
        const c = ((x[1] - x[0]) * dy - dx * (y[1] - y[0])) / area;
        if (b < 0 || c < 0 || b + c > 1) continue;
        const h = z[0] + b * (z[1] - z[0]) + c * (z[2] - z[0]);
        const at = j * size + i;
        if (h > depth[at]) {
          depth[at] = h;
          seen[at] = f;
          facing[at] = area > 0 ? 1 : 0;
        }
      }
    }
  }
  for (let at = 0; at < seen.length; at++) if (seen[at] >= 0) put(at, seen[at], facing[at] === 1);
}

interface Man {
  readonly name: string;
  readonly faces: Uint32Array;
  /** By face: on the rifle, on the trunk (spine or pelvis), in a part that is inside out. */
  readonly gun: Uint8Array;
  readonly trunk: Uint8Array;
  readonly turned: Uint8Array;
  /** By face: on the trunk, the collar or the neck. */
  readonly core: Uint8Array;
}

/** The parts a list of faces falls into: faces whose corners stand on one spot belong together. Each part is a list of face numbers. */
function partsOf(made: Float32Array, faces: Uint32Array): number[][] {
  const up = new Map<number, number>();
  const root = (v: number): number => {
    let r = v;
    while (up.get(r)! !== r) r = up.get(r)!;
    up.set(v, r);
    return r;
  };
  const spot = new Map<string, number>();
  for (const v of new Set(faces)) {
    const key = `${Math.round(made[v * 3] * 2e4)},${Math.round(made[v * 3 + 1] * 2e4)},${Math.round(made[v * 3 + 2] * 2e4)}`;
    const there = spot.get(key);
    if (there === undefined) spot.set(key, v);
    up.set(v, there ?? v);
  }
  for (let i = 0; i < faces.length; i += 3) {
    up.set(root(faces[i]), root(faces[i + 1]));
    up.set(root(faces[i + 1]), root(faces[i + 2]));
  }
  const parts = new Map<number, number[]>();
  for (let f = 0; f * 3 < faces.length; f++) {
    const r = root(faces[f * 3]);
    const p = parts.get(r);
    if (p) p.push(f);
    else parts.set(r, [f]);
  }
  return [...parts.values()];
}

function manOf(mesh: PosedMesh, made: Float32Array, name: string): Man {
  const list: number[] = [];
  const gun: number[] = [];
  const trunk: number[] = [];
  const core: number[] = [];
  for (const p of mesh.pieces) {
    if (p.man !== name || p.mesh.startsWith('kit_')) continue;
    for (let i = 0; i < p.tris.length; i += 3) {
      list.push(p.tris[i], p.tris[i + 1], p.tris[i + 2]);
      gun.push(p.weapon ? 1 : 0);
      trunk.push(!p.weapon && /_(spine|pelvis)$/.test(mesh.dominant[p.tris[i]].getName()) ? 1 : 0);
      core.push(!p.weapon && /_(spine|pelvis|neck)$/.test(mesh.dominant[p.tris[i]].getName()) ? 1 : 0);
    }
  }
  const faces = Uint32Array.from(list);
  const parts = partsOf(made, faces);
  const turned = new Uint8Array(faces.length / 3);
  const SIDES: readonly Axes[] = [
    [[0, 0, -1], [0, 1, 0], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[1, 0, 0], [0, 0, 1], [0, -1, 0]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  ];
  for (const part of parts) {
    const own = Uint32Array.from(part.flatMap((f) => [faces[f * 3], faces[f * 3 + 1], faces[f * 3 + 2]]));
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const v of own) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], made[v * 3 + k]); hi[k] = Math.max(hi[k], made[v * 3 + k]); }
    const reach = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 1e-9;
    let fronts = 0;
    for (const side of SIDES) draw(made, own, lo.map((l, k) => (l + hi[k]) / 2), side, 48 / reach, 48, (_at, _f, front) => { fronts += front ? 1 : -1; });
    if (fronts < 0) for (const f of part) turned[f] = 1;
  }
  return { name, faces, gun: Uint8Array.from(gun), trunk: Uint8Array.from(trunk), turned, core: Uint8Array.from(core) };
}

/** The pixels of the largest patch that is set, side by side. */
function largest(open: Uint8Array, size: number): number {
  let best = 0;
  const left = Uint8Array.from(open);
  for (let start = 0; start < left.length; start++) {
    if (!left[start]) continue;
    left[start] = 0;
    const queue = [start];
    for (let n = 0; n < queue.length; n++) {
      const at = queue[n];
      const x = at % size;
      for (const to of [x > 0 ? at - 1 : -1, x < size - 1 ? at + 1 : -1, at - size, at + size]) {
        if (to >= 0 && to < left.length && left[to]) {
          left[to] = 0;
          queue.push(to);
        }
      }
    }
    best = Math.max(best, queue.length);
  }
  return best;
}

/** The largest opening of one man from one facing. `coreOnly`: of his trunk, collar and neck alone (GH-3105's ruling), not his arms and legs. */
function openingOf(man: Man, pos: Float32Array, centre: readonly number[], facing: number, coreOnly: boolean): number {
  const az = (facing * 2 * Math.PI) / FACINGS;
  const [s, c, se, ce] = [Math.sin(az), Math.cos(az), Math.sin(ELEVATION), Math.cos(ELEVATION)];
  const axes: Axes = [[s, 0, -c], [-se * c, ce, -se * s], [ce * c, se, ce * s]];
  const open = new Uint8Array(SIZE * SIZE);
  const him = new Uint8Array(SIZE * SIZE);
  draw(pos, man.faces, centre, axes, PX_PER_M, SIZE, (at, f, front) => {
    him[at] = 1;
    if (!man.gun[f] && front === (man.turned[f] === 1) && (!coreOnly || man.core[f] === 1)) open[at] = 1;
  });
  // Ground his trunk closes in on every side, and nothing of him in front of it: seen THROUGH him.
  const trunk = new Uint8Array(SIZE * SIZE);
  draw(pos, Uint32Array.from(man.faces).filter((_v, i) => man.trunk[Math.floor(i / 3)] === 1), centre, axes, PX_PER_M, SIZE, (at) => { trunk[at] = 1; });
  const outside = new Uint8Array(SIZE * SIZE);
  const queue: number[] = [];
  const go = (at: number): void => { if (!outside[at] && !trunk[at]) { outside[at] = 1; queue.push(at); } };
  for (let i = 0; i < SIZE; i++) [i, (SIZE - 1) * SIZE + i, i * SIZE, i * SIZE + SIZE - 1].forEach(go);
  for (let n = 0; n < queue.length; n++) {
    const at = queue[n];
    if (at % SIZE > 0) go(at - 1);
    if (at % SIZE < SIZE - 1) go(at + 1);
    if (at >= SIZE) go(at - SIZE);
    if (at < SIZE * (SIZE - 1)) go(at + SIZE);
  }
  for (let at = 0; at < open.length; at++) if (!outside[at] && !trunk[at] && !him[at]) open[at] = 1;
  return largest(open, SIZE);
}

/** The largest opening of every man in every clip named (three instants of a living clip, the last frame of a death), from eight facings. */
export function openings(doc: Document, clips: readonly string[], coreOnly = false): Opening[] {
  const rig = new Rig(doc);
  const men = menOf(rig);
  const mesh = new PosedMesh(rig, men);
  const made = mesh.positions(new Map(rig.rest));
  const figures = men.map((m) => manOf(mesh, made, m));
  const out: Opening[] = [];
  for (const anim of doc.getRoot().listAnimations()) {
    const clip = anim.getName();
    if (!clips.includes(clip)) continue;
    const tracks = tracksOf(anim);
    const [t0, t1] = clipRange(tracks);
    for (const t of /^(fall|down|wreck)/.test(clip) ? [t1] : [0, 1, 2].map((i) => t0 + ((t1 - t0) * i) / 3)) {
      const pose = rig.sample(tracks, t);
      const pos = mesh.positions(pose);
      for (const man of figures) {
        const centre = rig.worldOf(rig.node(`${man.name}_spine`), pose).t;
        for (let facing = 0; facing < FACINGS; facing++) out.push({ man: man.name, clip, t, facing: (facing * 360) / FACINGS, px: openingOf(man, pos, centre, facing, coreOnly) });
      }
    }
  }
  return out;
}

/**
 * The surrender's worn arms and their armhole liner (GH-2817, `motion/surrender-arms.ts`). Each is a part on a bone of its own that
 * RESTS AT NO SIZE and is given its size only by the two clips that show it, so in the rest pose it is a point and has no made shape
 * to be pulled from. `pulledCloth` reads these parts as made at their full size. By part name, held to the step's own list in the
 * test: a part that is no worn arm is still read from its rest, and a worn arm drawn larger than it was made is still pulled cloth.
 */
export const WORN_AT_NO_SIZE = /_(open(up|fore)_[LR]|openliner)$/;

/** Cloth pulled between his arms and his body: faces with a corner off his arms and none on his legs, with an edge over `overM` that was made less than
 *  a third as long, at any of `perS` instants a second of any clip. */
export function pulledCloth(doc: Document, overM: number, perS: number): Pulled {
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, menOf(rig));
  const asMade = new Map(rig.rest);
  for (const [node, at] of rig.rest) if (WORN_AT_NO_SIZE.test(node.getName())) asMade.set(node, { ...at, s: 1 });
  const made = mesh.positions(asMade);
  const bone = (v: number): string => mesh.dominant[v].getName();
  const edges: [face: string, a: number, b: number, madeM: number][] = [];
  for (const [n, p] of mesh.pieces.entries()) {
    if (p.weapon || p.mesh.startsWith('kit_') || p.mesh === 'weapon') continue;
    for (let i = 0; i < p.tris.length; i += 3) {
      const v = [p.tris[i], p.tris[i + 1], p.tris[i + 2]];
      if (v.some((x) => /_(thigh|shin|foot)_[LR]$/.test(bone(x))) || v.every((x) => /_(upperarm|forearm|hand)_[LR]$/.test(bone(x)))) continue;
      for (let k = 0; k < 3; k++) {
        const [a, b] = [v[k], v[(k + 1) % 3]];
        edges.push([`${n} ${i}`, a, b, Math.hypot(made[a * 3] - made[b * 3], made[a * 3 + 1] - made[b * 3 + 1], made[a * 3 + 2] - made[b * 3 + 2])]);
      }
    }
  }
  const faces = new Set<string>();
  let longestM = 0;
  let where = '';
  for (const anim of doc.getRoot().listAnimations()) {
    const tracks = tracksOf(anim);
    const [t0, t1] = clipRange(tracks);
    const steps = Math.max(1, Math.round((t1 - t0) * perS));
    for (let i = 0; i <= steps; i++) {
      const t = t0 + ((t1 - t0) * i) / steps;
      const pos = mesh.positions(rig.sample(tracks, t));
      for (const [face, a, b, madeM] of edges) {
        const m = Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
        if (m <= overM || m <= 3 * madeM) continue;
        faces.add(face);
        if (m > longestM) {
          longestM = m;
          where = `${anim.getName()} at ${t.toFixed(2)} s, ${bone(a)} to ${bone(b)}`;
        }
      }
    }
  }
  return { faces: faces.size, longestM, where };
}

export interface Loose {
  readonly man: string;
  readonly bone: string;
  readonly faces: number;
  /** The most air there is round it in any pose looked at (m). */
  readonly airM: number;
  readonly clip: string;
  readonly t: number;
  /** It was sculpted on his rifle, and rides him. */
  readonly ofRifle: boolean;
}

/** How far a point is from a triangle. */
function toTriangle(p: readonly number[], a: readonly number[], b: readonly number[], c: readonly number[]): number {
  const sub = (x: readonly number[], y: readonly number[]): number[] => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  const dot = (x: readonly number[], y: readonly number[]): number => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const toEdge = (x: readonly number[], y: readonly number[]): number => {
    const [e, d] = [sub(y, x), sub(p, x)];
    const u = Math.min(1, Math.max(0, dot(d, e) / (dot(e, e) || 1)));
    return Math.hypot(d[0] - u * e[0], d[1] - u * e[1], d[2] - u * e[2]);
  };
  const [ab, ac, ap] = [sub(b, a), sub(c, a), sub(p, a)];
  const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
  const nn = dot(n, n);
  if (nn > 0) {
    const [v, w] = [dot([ap[1] * ac[2] - ap[2] * ac[1], ap[2] * ac[0] - ap[0] * ac[2], ap[0] * ac[1] - ap[1] * ac[0]], n) / nn, dot([ab[1] * ap[2] - ab[2] * ap[1], ab[2] * ap[0] - ab[0] * ap[2], ab[0] * ap[1] - ab[1] * ap[0]], n) / nn];
    if (v >= 0 && w >= 0 && v + w <= 1) return Math.abs(dot(ap, n)) / Math.sqrt(nn);
  }
  return Math.min(toEdge(a, b), toEdge(b, c), toEdge(c, a));
}

/** Pieces that hang in the air: a part of at most 200 faces, on a bone of his body, with more than `airM` between it and everything bigger the man is
 *  or holds, in a clip named (four instants of a living one, the last frame of a death). A part shrunk to nothing is not there. It is a measure for a
 *  man bought as ONE sculpt: one built of parts has an arm of nothing but small ones. `ofRifle` says what is wrong with it: as he was sculpted it is
 *  within 20 mm of his rifle, so it is a piece of that on the wrong bone (his magazine, GH-3112), to be moved and not cut off. */
export function loosePieces(doc: Document, clips: readonly string[], airM: number): Loose[] {
  const SMALL = 200;
  const BODY = /_(pelvis|spine|neck|head|shreds|(upperarm|forearm|hand|thigh|shin|foot)_[LR])$/;
  const rig = new Rig(doc);
  const men = menOf(rig);
  const mesh = new PosedMesh(rig, men);
  const made = mesh.positions(new Map(rig.rest));
  const figures = men.map((man) => {
    const faces = Uint32Array.from(mesh.pieces.filter((p) => p.man === man && !p.mesh.startsWith('kit_')).flatMap((p) => [...p.tris]));
    return { man, faces, parts: partsOf(made, faces) };
  });
  const ON_RIFLE_M = 0.02;
  const guns = new Map(men.map((man) => [man, mesh.dominant.flatMap((b, v) => (b.getName() === `${man}_weapon` ? [v] : []))]));
  const ofRifle = (man: string, vs: readonly number[]): boolean =>
    vs.some((v) => guns.get(man)!.some((g) => Math.hypot(made[v * 3] - made[g * 3], made[v * 3 + 1] - made[g * 3 + 1], made[v * 3 + 2] - made[g * 3 + 2]) <= ON_RIFLE_M));
  const worst = new Map<string, Loose>();
  for (const anim of doc.getRoot().listAnimations()) {
    const clip = anim.getName();
    if (!clips.includes(clip)) continue;
    const tracks = tracksOf(anim);
    const [t0, t1] = clipRange(tracks);
    for (const t of /^(fall|down|wreck)/.test(clip) ? [t1] : [0, 1, 2, 3].map((i) => t0 + ((t1 - t0) * i) / 4)) {
      const pos = mesh.positions(rig.sample(tracks, t));
      const at = (v: number): number[] => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      for (const { man, faces, parts } of figures) {
        const big = parts.filter((p) => p.length > SMALL).flat();
        for (const [n, part] of parts.entries()) {
          if (part.length > SMALL || !BODY.test(mesh.dominant[faces[part[0] * 3]].getName())) continue;
          const own = [...new Set(part.flatMap((f) => [faces[f * 3], faces[f * 3 + 1], faces[f * 3 + 2]]))].map(at);
          const lo = [0, 1, 2].map((k) => Math.min(...own.map((p) => p[k])));
          const hi = [0, 1, 2].map((k) => Math.max(...own.map((p) => p[k])));
          if (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 0.01) continue;
          let air = Infinity;
          for (const f of big) {
            const [i, j, l] = [faces[f * 3] * 3, faces[f * 3 + 1] * 3, faces[f * 3 + 2] * 3];
            let far = false;
            for (let k = 0; k < 3 && !far; k++) far = Math.min(pos[i + k], pos[j + k], pos[l + k]) - hi[k] > air || lo[k] - Math.max(pos[i + k], pos[j + k], pos[l + k]) > air;
            if (far) continue;
            const [a, b, c] = [at(faces[f * 3]), at(faces[f * 3 + 1]), at(faces[f * 3 + 2])];
            for (const p of own) air = Math.min(air, toTriangle(p, a, b, c));
            if (air <= airM) break;
          }
          if (air <= airM) continue;
          const was = worst.get(`${man} ${n}`);
          if (!was || air > was.airM) worst.set(`${man} ${n}`, { man, bone: mesh.dominant[faces[part[0] * 3]].getName(), faces: part.length, airM: air, clip, t, ofRifle: ofRifle(man, [...new Set(part.flatMap((f) => [faces[f * 3], faces[f * 3 + 1], faces[f * 3 + 2]]))]) });
        }
      }
    }
  }
  return [...worst.values()];
}
