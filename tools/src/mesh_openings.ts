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
}

function manOf(mesh: PosedMesh, made: Float32Array, name: string): Man {
  const list: number[] = [];
  const gun: number[] = [];
  const trunk: number[] = [];
  for (const p of mesh.pieces) {
    if (p.man !== name || p.mesh.startsWith('kit_')) continue;
    for (let i = 0; i < p.tris.length; i += 3) {
      list.push(p.tris[i], p.tris[i + 1], p.tris[i + 2]);
      gun.push(p.weapon ? 1 : 0);
      trunk.push(!p.weapon && /_(spine|pelvis)$/.test(mesh.dominant[p.tris[i]].getName()) ? 1 : 0);
    }
  }
  const faces = Uint32Array.from(list);
  // Parts: faces whose corners stand on one spot belong together.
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
  const turned = new Uint8Array(faces.length / 3);
  const SIDES: readonly Axes[] = [
    [[0, 0, -1], [0, 1, 0], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[1, 0, 0], [0, 0, 1], [0, -1, 0]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  ];
  for (const part of parts.values()) {
    const own = Uint32Array.from(part.flatMap((f) => [faces[f * 3], faces[f * 3 + 1], faces[f * 3 + 2]]));
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const v of own) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], made[v * 3 + k]); hi[k] = Math.max(hi[k], made[v * 3 + k]); }
    const reach = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 1e-9;
    let fronts = 0;
    for (const side of SIDES) draw(made, own, lo.map((l, k) => (l + hi[k]) / 2), side, 48 / reach, 48, (_at, _f, front) => { fronts += front ? 1 : -1; });
    if (fronts < 0) for (const f of part) turned[f] = 1;
  }
  return { name, faces, gun: Uint8Array.from(gun), trunk: Uint8Array.from(trunk), turned };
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

/** The largest opening of one man from one facing. */
function openingOf(man: Man, pos: Float32Array, centre: readonly number[], facing: number): number {
  const az = (facing * 2 * Math.PI) / FACINGS;
  const [s, c, se, ce] = [Math.sin(az), Math.cos(az), Math.sin(ELEVATION), Math.cos(ELEVATION)];
  const axes: Axes = [[s, 0, -c], [-se * c, ce, -se * s], [ce * c, se, ce * s]];
  const open = new Uint8Array(SIZE * SIZE);
  const him = new Uint8Array(SIZE * SIZE);
  draw(pos, man.faces, centre, axes, PX_PER_M, SIZE, (at, f, front) => {
    him[at] = 1;
    if (!man.gun[f] && front === (man.turned[f] === 1)) open[at] = 1;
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
export function openings(doc: Document, clips: readonly string[]): Opening[] {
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
        for (let facing = 0; facing < FACINGS; facing++) out.push({ man: man.name, clip, t, facing: (facing * 360) / FACINGS, px: openingOf(man, pos, centre, facing) });
      }
    }
  }
  return out;
}

/** Cloth pulled between his arms and his body: faces with a corner off his arms and none on his legs, with an edge over `overM` that was made less than
 *  a third as long, at any of `perS` instants a second of any clip. */
export function pulledCloth(doc: Document, overM: number, perS: number): Pulled {
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, menOf(rig));
  const made = mesh.positions(new Map(rig.rest));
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
