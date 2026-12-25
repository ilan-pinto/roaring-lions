/**
 * The closed body inside a man's trunk (GH-3105). The bought sculpts have no surface where the arm, the rifle or the vest lay against the chest, so one
 * looks into him. Three things close it, all at the end of his `uniform` mesh, at most `BUDGET_TRIS` faces a man:
 *
 *  - FANS over the open edges of his own trunk and collar. Their rim corners are copies of his, so they move with his cloth.
 *  - a BARREL of `SIDES` corners a ring inside the trunk, closed at both ends, riding spine and pelvis. It takes what the fans leave of the budget,
 *    and every corner is pulled in until it stays under the cloth in every pose looked at.
 *  - SECOND SIDES, last, where the back of a single sheet of his cloth still shows (a collar flap, the foot of a vest): nothing stands behind it, so
 *    no inner body can. The face again, turned round and `LINING_M` behind, with its own corners' picture. The game drew that cloth from both sides
 *    already, so these change what is closed and not what is seen. They are chosen from this pass's own views of him, the fewest it can find.
 *
 * Nothing of the man is changed. Fans and barrel are one texel of his own shirt, the one of middle lightness: no picture is added and none changed.
 */
import type { Document, Primitive } from '@gltf-transform/core';
import { decodeImage, lumaGamma8 } from '../../art-inspector/pixels';
import { lowest, PosedMesh } from './posed-mesh';
import { clipRange, Rig, tracksOf } from './rig';

export const BUDGET_TRIS = 300;
export const SIDES = 10;
const MOST_RINGS = 11;
/** Faces of a barrel of `rings` rings: the bands between them, and the two ends. */
export const barrelTris = (rings: number): number => SIDES * (rings - 1) * 2 + (SIDES - 2) * 2;
/** How far inside the outermost cloth a corner stands as he was made, metres, and how far inside it he stays in a pose. */
const INSET_M = 0.018;
const UNDER_CLOTH_M = 0.012;
/** The most a corner may stand off the middle: fore-and-aft, and to the side. His pack and his elbows are not his trunk. */
const DEEP_M = 0.14;
const WIDE_M = 0.19;
/** The barrel's ends, against the pelvis and the neck bones, metres. */
const FROM_PELVIS_M = -0.16;
const UNDER_NECK_M = -0.08;
/** Above the collar it is a plug in his neck: nothing was sculpted at the back of it, and bowed over (pinned) one looks in. */
const NECK_M = 0.06;
/** A hole with fewer rim edges than this gets no fan: it is too small to look through, and a fan in it showed its own back beside an arm. */
const SHORTEST_LOOP = 10;
/** A fan's middle corner is drawn this far from the middle of its rim towards the trunk's axis. */
const DISH = 0.3;
/** A face with an edge longer than this (m) and over three times its made length, at any of `LOOKS_PER_S` instants of any clip, is a sheet pulled out
 *  of him (GH-3112): none is added. A second side of a sheet that pulls would be a second sheet. */
const PULLED_M = 0.08;
const LOOKS_PER_S = 30;
/** Kept back from the barrel for second sides, faces. */
const LINING_ROOM = 36;
/** How far behind its sheet a second side lies, metres: enough that the two never fight for a pixel. */
const LINING_M = 0.001;
/** The views second sides are chosen from: eight facings at these heights (degrees), at this many pixels a metre (zoom 2.5 on a 2x screen), and no
 *  patch of a sheet's back may reach this many pixels in any of them. */
const HEIGHTS = [30, 89];
const PX_A_METRE = 75.4;
const PATCH_PX = 22;
/** The poses a corner is held under: three instants of each living clip, the last frame of each death (a clip named `fall...` or `down`). A file
 *  with other clips to be seen in gives its own list (`liner-pass.ts`). */
export const HELD_IN: readonly string[] = ['idle', 'move', 'fire', 'kneel', 'pinned', 'down', 'fall'];

type V = [number, number, number];

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** How far along the ray from `o` in `d` the triangle is, or undefined. */
function hit(o: V, d: V, a: V, b: V, c: V): number | undefined {
  const [e1, e2] = [sub(b, a), sub(c, a)];
  const h = cross(d, e2);
  const det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return undefined;
  const s = sub(o, a);
  const u = dot(s, h) / det;
  if (u < 0 || u > 1) return undefined;
  const q = cross(s, e1);
  const v = dot(d, q) / det;
  if (v < 0 || u + v > 1) return undefined;
  const t = dot(e2, q) / det;
  return t > 0 ? t : undefined;
}

const middle = (of: number[]): number => [...of].sort((x, y) => x - y)[Math.floor(of.length / 2)];

export interface Barrel {
  readonly man: string;
  /** Corners, ring by ring from the pelvis up. */
  readonly at: V[];
  /** Outward, unit length. */
  readonly normal: V[];
  /** Corner numbers, three a face, counter-clockwise from outside. */
  readonly tris: number[];
}

/** The corners and faces of one man's barrel, from his trunk as he was made. */
export function barrel(man: string, trunk: readonly [V, V, V][], pelvis: V, neck: V, rings: number): Barrel {
  const [y0, y1] = [pelvis[1] + FROM_PELVIS_M, neck[1] - UNDER_NECK_M];
  const radius: (number | undefined)[][] = [];
  const centre: V[] = [];
  const points = trunk.flat();
  for (let r = 0; r < rings; r++) {
    const f = r / (rings - 1);
    const y = y0 + (y1 - y0) * f;
    const axis: V = [pelvis[0] + (neck[0] - pelvis[0]) * f, y, pelvis[2] + (neck[2] - pelvis[2]) * f];
    const slice = points.filter((p) => Math.abs(p[1] - y) < 0.05 && Math.hypot(p[0] - axis[0], p[2] - axis[2]) < 0.25);
    const mid = (k: 0 | 2): number => {
      if (slice.length === 0) return axis[k];
      const all = slice.map((p) => p[k]);
      return Math.min(axis[k] + 0.05, Math.max(axis[k] - 0.05, (Math.min(...all) + Math.max(...all)) / 2));
    };
    const c: V = [mid(0), y, mid(2)];
    centre.push(c);
    const above = y > neck[1] - 0.02;
    radius.push(
      Array.from({ length: SIDES }, (_, s) => {
        const a = (s * 2 * Math.PI) / SIDES;
        const d: V = [Math.cos(a), 0, Math.sin(a)];
        const cap = above ? NECK_M : 1 / Math.hypot(d[0] / DEEP_M, d[2] / WIDE_M);
        let far: number | undefined;
        for (const [p, q, w] of trunk) {
          if (Math.min(p[1], q[1], w[1]) > y || Math.max(p[1], q[1], w[1]) < y) continue;
          const t = hit(c, d, p, q, w);
          if (t !== undefined && t < cap + 0.1 && (far === undefined || t > far)) far = t;
        }
        return far === undefined ? (above ? cap : undefined) : Math.max(0.02, Math.min(cap, far - INSET_M));
      }),
    );
  }
  const around = (r: number, s: number): number[] => {
    const out: number[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let ds = -1; ds <= 1; ds++) {
        const v = radius[r + dr]?.[(s + ds + SIDES) % SIDES];
        if ((dr !== 0 || ds !== 0) && v !== undefined) out.push(v);
      }
    }
    return out;
  };
  // Where nothing of him was found, the corner takes the middle of its neighbours.
  for (let pass = 0; pass < rings + SIDES; pass++) {
    const fill: [number, number, number][] = [];
    for (let r = 0; r < rings; r++) for (let s = 0; s < SIDES; s++) if (radius[r][s] === undefined && around(r, s).length > 0) fill.push([r, s, middle(around(r, s))]);
    for (const [r, s, v] of fill) radius[r][s] = v;
  }
  // A corner that found only something standing off him (a pouch, the pack) comes back to its neighbours.
  const smooth = radius.map((row, r) => row.map((v, s) => Math.min(v ?? 0.08, middle([...around(r, s), v ?? 0.08]) + 0.015)));
  const at: V[] = [];
  const normal: V[] = [];
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < SIDES; s++) {
      const a = (s * 2 * Math.PI) / SIDES;
      at.push([centre[r][0] + Math.cos(a) * smooth[r][s], centre[r][1], centre[r][2] + Math.sin(a) * smooth[r][s]]);
      normal.push([Math.cos(a), 0, Math.sin(a)]);
    }
  }
  const tris: number[] = [];
  const corner = (r: number, s: number): number => r * SIDES + (s % SIDES);
  for (let r = 0; r + 1 < rings; r++) {
    for (let s = 0; s < SIDES; s++) {
      // Seen from outside with y up, the angle from x towards z runs to the LEFT, so up comes before round.
      tris.push(corner(r, s), corner(r + 1, s), corner(r + 1, s + 1), corner(r, s), corner(r + 1, s + 1), corner(r, s + 1));
    }
  }
  for (let s = 1; s + 1 < SIDES; s++) {
    tris.push(corner(0, 0), corner(0, s), corner(0, s + 1));
    tris.push(corner(rings - 1, 0), corner(rings - 1, s + 1), corner(rings - 1, s));
  }
  return { man, at, normal, tris };
}

/** Appends `values` to one of a primitive's corner lists, keeping its type and every byte it had. */
function longer(doc: Document, prim: Primitive, semantic: string, values: readonly (readonly number[])[]): void {
  const old = prim.getAttribute(semantic)!;
  const from = old.getArray()!;
  const Data = from.constructor as new (n: number) => typeof from;
  const to = new Data(from.length + values.length * old.getElementSize());
  to.set(from as never, 0);
  to.set(values.flat() as never, from.length);
  prim.setAttribute(semantic, doc.createAccessor(old.getName()).setType(old.getType()).setNormalized(old.getNormalized()).setArray(to).setBuffer(old.getBuffer()));
  if (!old.listParents().some((p) => p !== doc.getRoot())) old.dispose();
}

/** The faces this pass adds, a man: `fans` over his open edges, `barrel` inside him, `sides` behind his single sheets. */
export interface Lined {
  readonly man: string;
  readonly fans: number;
  readonly barrel: number;
  readonly sides: number;
}

/** Closes every man of the file. */
export function lineTrunks(doc: Document, men: readonly string[], heldIn: readonly string[] = HELD_IN, overGround = false): Lined[] {
  const node = doc.getRoot().listNodes().find((n) => n.getName() === 'uniform');
  const prims = node?.getMesh()?.listPrimitives() ?? [];
  if (prims.length !== 1) throw new Error(`liner: the uniform mesh has ${prims.length} primitives, not one`);
  const prim = prims[0];
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, men);
  const rest = new Map(rig.rest);
  const made = mesh.positions(rest);
  const joints = doc.getRoot().listSkins()[0].listJoints().map((j) => j.getName());
  const texture = prim.getMaterial()?.getBaseColorTexture();
  if (!texture) throw new Error('liner: the uniform has no picture to take a colour from');
  const picture = decodeImage(texture.getImage()!, texture.getMimeType());
  const uv = prim.getAttribute('TEXCOORD_0')!;
  const [jo, we] = [prim.getAttribute('JOINTS_0')!, prim.getAttribute('WEIGHTS_0')!];
  const index = prim.getIndices()!.getArray()!;
  // The uniform's own corners in the posed list begin after every mesh before it.
  let base = 0;
  for (const n of rig.skinNode) {
    if (n === node) break;
    for (const p of n.getMesh()?.listPrimitives() ?? []) base += p.getAttribute('POSITION')!.getCount();
  }
  const at = (v: number): V => [made[(base + v) * 3], made[(base + v) * 3 + 1], made[(base + v) * 3 + 2]];
  const spot = (v: number): string => at(v).map((x) => Math.round(x * 2e3)).join();
  const add: Record<string, number[][]> = {};
  for (const s of prim.listSemantics()) add[s] = [];
  const addTris: number[] = [];
  const first = prim.getAttribute('POSITION')!.getCount();
  let count = first;
  /** The corners this pass places itself: the fans' middles and the barrels. A rim corner is a copy of his and is where he is. */
  const placed: { v: number; man: string }[] = [];
  const barrels: { man: string; from: number; middle: V[] }[] = [];
  const out: Lined[] = [];
  for (const man of men) {
    const on = (v: number, bones: RegExp): boolean => {
      const name = mesh.dominant[base + v].getName();
      return name.startsWith(`${man}_`) && bones.test(name.slice(man.length + 1));
    };
    const isTrunk = (v: number): boolean => on(v, /^(spine|pelvis)$/);
    const collar = (v: number): boolean => on(v, /^(spine|pelvis|neck)$/);
    const faces: [V, V, V][] = [];
    const own = new Set<number>();
    const throat = new Set<number>();
    const edges = new Map<string, { n: number; a: number; b: number }>();
    for (let i = 0; i < index.length; i += 3) {
      if (!on(index[i], /^(?!weapon)/)) continue;
      const corners = [index[i], index[i + 1], index[i + 2]];
      for (let k = 0; k < 3; k++) {
        const [a, b] = [corners[k], corners[(k + 1) % 3]];
        const key = [spot(a), spot(b)].sort().join('|');
        const e = edges.get(key) ?? { n: 0, a, b };
        e.n++;
        edges.set(key, e);
      }
      for (const v of corners) if (collar(v)) throat.add(v);
      if (!isTrunk(index[i])) continue;
      faces.push([at(corners[0]), at(corners[1]), at(corners[2])]);
      for (const v of corners) if (isTrunk(v)) own.add(v);
    }
    const bone = (b: string): V => rig.worldOf(rig.node(`${man}_${b}`), rest).t as V;
    const [low, high] = [bone('pelvis'), bone('neck')];
    // The shirt: of all his trunk's corners, the texel in the middle by lightness.
    const lit = [...own].map((v) => {
      const [u, w] = uv.getElement(v, [0, 0]);
      const x = Math.min(picture.w - 1, Math.max(0, Math.floor((u - Math.floor(u)) * picture.w)));
      const y = Math.min(picture.h - 1, Math.max(0, Math.floor((w - Math.floor(w)) * picture.h)));
      const p = (y * picture.w + x) * 4;
      return { v, luma: lumaGamma8(picture.data[p], picture.data[p + 1], picture.data[p + 2]) };
    }).sort((a, b) => a.luma - b.luma || a.v - b.v);
    const shirt = lit[Math.floor(lit.length / 2)].v;
    /** The weights of `pairs` over spine, pelvis and neck, as the two lists a corner carries. */
    const skin = (by: Map<number, number>, semantic: string): number[] => {
      const pairs = [...by].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const kept = pairs.reduce((a, [, w]) => a + w, 0);
      if (!(kept > 0)) throw new Error(`liner: a corner of ${man}'s has no cloth near it`);
      return [0, 1, 2, 3].map((k) => (semantic === 'JOINTS_0' ? (pairs[k]?.[0] ?? 0) : (pairs[k]?.[1] ?? 0) / kept));
    };
    const taken = (corners: readonly { v: number; share: number }[]): Map<number, number> => {
      const by = new Map<number, number>();
      for (const { v, share } of corners) {
        const [j, w] = [jo.getElement(v, []), we.getElement(v, [])];
        for (let k = 0; k < 4; k++) if (w[k] > 0 && /_(spine|pelvis|neck)$/.test(joints[j[k]])) by.set(j[k], (by.get(j[k]) ?? 0) + w[k] * share);
      }
      return by;
    };
    /** Adds a corner: `copy` is a corner of his to take everything but the picture from; the rest is given. */
    const corner = (copy: number | undefined, position: V, normal: V, by: Map<number, number> | undefined): number => {
      for (const s of prim.listSemantics()) {
        if (s.startsWith('TEXCOORD_')) add[s].push(prim.getAttribute(s)!.getElement(shirt, []));
        else if (copy !== undefined) add[s].push(prim.getAttribute(s)!.getElement(copy, []));
        else if (s === 'POSITION') add[s].push(position);
        else if (s === 'NORMAL') add[s].push(normal);
        else if (s === 'JOINTS_0' || s === 'WEIGHTS_0') add[s].push(skin(by!, s));
        else throw new Error(`liner: the uniform carries ${s}, which this pass does not know how to make`);
      }
      if (copy === undefined) placed.push({ v: count, man });
      return count++;
    };

    // The fans. An open edge is walked the way its one face walks it, so a fan's face runs the other way.
    const rim = [...edges.values()].filter((e) => e.n === 1 && collar(e.a) && collar(e.b));
    const up = new Map<string, string>();
    const root = (x: string): string => { while (up.get(x) !== x) x = up.get(x)!; return x; };
    for (const e of rim) {
      const [a, b] = [spot(e.a), spot(e.b)];
      if (!up.has(a)) up.set(a, a);
      if (!up.has(b)) up.set(b, b);
      up.set(root(a), root(b));
    }
    const loops = new Map<string, typeof rim>();
    for (const e of rim) { const r = root(spot(e.a)); (loops.get(r) ?? loops.set(r, []).get(r)!).push(e); }
    let fans = 0;
    // Longest first: if the budget ran out, it is the smallest holes that stay.
    for (const loop of [...loops.values()].sort((a, b) => b.length - a.length)) {
      if (loop.length < SHORTEST_LOOP || fans + loop.length > BUDGET_TRIS - barrelTris(2)) continue;
      const ends = loop.flatMap((e) => [e.a, e.b]);
      const mean = [0, 1, 2].map((k) => ends.reduce((a, v) => a + at(v)[k], 0) / ends.length) as V;
      const f = Math.min(1, Math.max(0, (mean[1] - low[1]) / (high[1] - low[1])));
      const axis: V = [low[0] + (high[0] - low[0]) * f, mean[1], low[2] + (high[2] - low[2]) * f];
      const centre = [0, 1, 2].map((k) => mean[k] + (axis[k] - mean[k]) * DISH) as V;
      const away = sub(mean, axis);
      const long = Math.hypot(...away) || 1;
      const hub = corner(undefined, centre, away.map((x) => x / long) as V, taken(ends.map((v) => ({ v, share: 1 }))));
      const copies = new Map<number, number>();
      const copy = (v: number): number => copies.get(v) ?? copies.set(v, corner(v, at(v), [0, 0, 0], undefined)).get(v)!;
      for (const e of loop) addTris.push(copy(e.b), copy(e.a), hub);
      fans += loop.length;
    }

    // The barrel takes what is left.
    const rings = Math.min(MOST_RINGS, Math.floor((BUDGET_TRIS - LINING_ROOM - fans - barrelTris(1)) / (2 * SIDES)) + 1);
    // A barrel needs two rings; a man whose open edges have taken the room has none.
    const shape = rings >= 2 ? barrel(man, faces, low, high, rings) : { man, at: [], normal: [], tris: [] };
    const mine = [...throat];
    const from = count;
    for (const [n, p] of shape.at.entries()) {
      // It moves as the cloth nearest it does, spine, pelvis and neck only.
      const near = mine.map((v) => ({ v, d: Math.hypot(...sub(at(v), p)) })).sort((a, b) => a.d - b.d).slice(0, 8);
      corner(undefined, p, shape.normal[n], taken(near.map(({ v, d }) => ({ v, share: 1 / (d + 0.02) }))));
    }
    for (const c of shape.tris) addTris.push(from + c);
    // Each corner's ring middle, to pull it towards.
    barrels.push({ man, from, middle: shape.at.map((_p, n) => {
      const ring = shape.at.slice(Math.floor(n / SIDES) * SIDES, Math.floor(n / SIDES) * SIDES + SIDES);
      return [0, 1, 2].map((k) => ring.reduce((a, q) => a + q[k], 0) / SIDES) as V;
    }) });
    out.push({ man, fans, barrel: shape.tris.length / 3, sides: 0 });
  }
  for (const s of prim.listSemantics()) longer(doc, prim, s, add[s]);
  const indices = prim.getIndices()!;
  const Index = count > 65535 ? Uint32Array : (indices.getArray()!.constructor as Uint16ArrayConstructor);
  const all = new Index(index.length + addTris.length);
  all.set(index as never, 0);
  all.set(addTris, index.length);
  prim.setIndices(doc.createAccessor(indices.getName()).setType('SCALAR').setArray(all).setBuffer(indices.getBuffer()));
  if (!indices.listParents().some((p) => p !== doc.getRoot())) indices.dispose();
  holdUnder(doc, men, base, index, barrels, heldIn);
  if (overGround) holdOverLowest(doc, men, base, first, placed);
  // Which fan and barrel faces would be sheets is only known once they are in the file. Those come out again, and their men's counts with them.
  const sheets = pulls(doc, men, index.length / 3);
  if (sheets.size > 0) {
    const kept: number[] = [];
    let face = index.length / 3;
    const out2 = out.map((l) => {
      let [fans, barrel] = [0, 0];
      for (let f = 0; f < l.fans + l.barrel; f++, face++) {
        if (sheets.has(face)) continue;
        if (f < l.fans) fans++;
        else barrel++;
        for (let k = 0; k < 3; k++) kept.push(all[face * 3 + k]);
      }
      return { ...l, fans, barrel };
    });
    const next = new Index(index.length + kept.length);
    next.set(index as never, 0);
    next.set(kept, index.length);
    prim.getIndices()!.setArray(next);
    return secondSides(doc, out2, pulls(doc, men, 0), heldIn);
  }
  return secondSides(doc, out, pulls(doc, men, 0), heldIn);
}

/** Pulls every barrel corner in until, in every pose looked at, the outermost cloth of his trunk and legs still lies `UNDER_CLOTH_M` outside it. A
 *  corner that looks out through a hole, where there is no cloth to be under, is left where it is. */
function holdUnder(doc: Document, men: readonly string[], base: number, oldIndex: ArrayLike<number>, barrels: readonly { man: string; from: number; middle: V[] }[], heldIn: readonly string[]): void {
  const prim = doc.getRoot().listNodes().find((n) => n.getName() === 'uniform')!.getMesh()!.listPrimitives()[0];
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, men);
  const position = prim.getAttribute('POSITION')!;
  const scale = new Map<number, number>();
  const spot = (pos: Float32Array, v: number): V => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const shells = barrels.map(({ man }) => {
    const faces: number[] = [];
    for (let i = 0; i < oldIndex.length; i += 3) {
      const name = mesh.dominant[base + oldIndex[i]].getName();
      if (name.startsWith(`${man}_`) && /_(spine|pelvis|neck|thigh_[LR])$/.test(name)) faces.push(base + oldIndex[i], base + oldIndex[i + 1], base + oldIndex[i + 2]);
    }
    return faces;
  });
  for (const anim of doc.getRoot().listAnimations()) {
    const clip = anim.getName();
    if (!heldIn.includes(clip)) continue;
    const tracks = tracksOf(anim);
    const [t0, t1] = clipRange(tracks);
    for (const t of /^(fall|down)/.test(clip) ? [t1] : [0, 1, 2].map((i) => t0 + ((t1 - t0) * i) / 3)) {
      const pose = rig.sample(tracks, t);
      const pos = mesh.positions(pose);
      for (const [m, { man, from, middle }] of barrels.entries()) {
        const bone = (b: string): V => rig.worldOf(rig.node(`${man}_${b}`), pose).t as V;
        const [low, high] = [bone('pelvis'), bone('neck')];
        for (let n = 0; n < middle.length; n++) {
          const v = from + n;
          const p = spot(pos, base + v);
          // The trunk's axis as posed, level with the corner along it.
          const spine = sub(high, low);
          const f = Math.min(1, Math.max(0, dot(sub(p, low), spine) / dot(spine, spine)));
          const c: V = [low[0] + spine[0] * f, low[1] + spine[1] * f, low[2] + spine[2] * f];
          const d = sub(p, c);
          const reach = Math.hypot(...d);
          if (reach < 1e-6) continue;
          let far: number | undefined;
          const faces = shells[m];
          for (let i = 0; i < faces.length; i += 3) {
            const got = hit(c, d, spot(pos, faces[i]), spot(pos, faces[i + 1]), spot(pos, faces[i + 2]));
            if (got !== undefined && got * reach < 0.3 && (far === undefined || got > far)) far = got;
          }
          if (far === undefined) continue;
          const most = Math.max(0.35, far - UNDER_CLOTH_M / reach);
          if (most < 1) scale.set(v, Math.min(scale.get(v) ?? 1, most));
        }
      }
    }
  }
  for (const { from, middle } of barrels) {
    for (let n = 0; n < middle.length; n++) {
      const by = scale.get(from + n);
      if (by === undefined) continue;
      const p = position.getElement(from + n, []);
      position.setElement(from + n, p.map((x, k) => middle[n][k] + (x - middle[n][k]) * by));
    }
  }
}

/** How far over the lowest corner of the man himself a corner of this pass stays, metres. */
const OVER_LOWEST_M = 0.002;

/**
 * For a man who sits or lies (`overGround`): moves every corner this pass placed until, at `LOOKS_PER_S` instants a second of EVERY clip, none is
 * lower than the lowest corner of the man himself. He is over the ground wherever he is drawn (`mesh_gait.test.ts`), so the lining is too. The
 * barrel reaches 16 cm under the pelvis bone, which is inside a standing man and under the ground of one sitting on it, and it looks out through
 * the open back of a man lying on it.
 *
 * A corner's height in a pose is linear in where it was made, so each pose asks for a half-space and the corner is moved the shortest way into
 * each in turn until it is in all of them. It throws if that does not settle.
 */
function holdOverLowest(doc: Document, men: readonly string[], base: number, first: number, placed: readonly { v: number; man: string }[]): void {
  const prim = doc.getRoot().listNodes().find((n) => n.getName() === 'uniform')!.getMesh()!.listPrimitives()[0];
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, men);
  const position = prim.getAttribute('POSITION')!;
  const end = base + position.getCount();
  // The man himself: his own corners, his rifle and the upgrade kit left out, and nothing this pass added.
  const body = new Map(men.map((man) => [man, Uint32Array.from(new Set(mesh.pieces.filter((p) => p.man === man && !p.weapon && !p.mesh.startsWith('kit_')).flatMap((p) => [...p.verts]).filter((v) => v < base + first || v >= end)))]));
  const verts = placed.map(({ v }) => base + v);
  const asks: { rows: Float64Array; floor: Float64Array }[] = [];
  for (const anim of doc.getRoot().listAnimations()) {
    const tracks = tracksOf(anim);
    const [t0, t1] = clipRange(tracks);
    const steps = Math.max(1, Math.round((t1 - t0) * LOOKS_PER_S));
    for (let i = 0; i <= steps; i++) {
      const pose = rig.sample(tracks, t0 + ((t1 - t0) * i) / steps);
      const pos = mesh.positions(pose);
      const low = new Map(men.map((man) => [man, lowest(pos, body.get(man)!)]));
      asks.push({ rows: mesh.heightRows(pose, verts), floor: Float64Array.from(placed, ({ man }) => low.get(man)! + OVER_LOWEST_M) });
    }
  }
  const at = placed.map(({ v }): V => {
    const p = position.getElement(v, [0, 0, 0]);
    return [p[0], p[1], p[2]];
  });
  const moved = new Set<number>();
  for (let round = 0; ; round++) {
    let worst = 0;
    for (const { rows, floor } of asks) {
      for (let n = 0; n < at.length; n++) {
        const [a, b, c, d] = [rows[n * 4], rows[n * 4 + 1], rows[n * 4 + 2], rows[n * 4 + 3]];
        const need = floor[n] - (a * at[n][0] + b * at[n][1] + c * at[n][2] + d);
        if (need <= 1e-6) continue;
        const by = need / (a * a + b * b + c * c);
        at[n] = [at[n][0] + a * by, at[n][1] + b * by, at[n][2] + c * by];
        moved.add(n);
        worst = Math.max(worst, need);
      }
    }
    if (worst === 0) break;
    if (round === 500) throw new Error(`liner: a corner could not be held over the lowest of its man in every clip (still ${(worst * 1000).toFixed(2)} mm under)`);
  }
  for (const n of moved) position.setElement(placed[n].v, at[n]);
}

/** Which faces of the uniform's index list from `from` on stretch into a sheet: their first index, over three. Cloth all on the arms and cloth with a
 *  corner on a leg stretches as a limb does and is left out. */
function pulls(doc: Document, men: readonly string[], from: number): Set<number> {
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, men);
  const made = mesh.positions(new Map(rig.rest));
  const prim = doc.getRoot().listNodes().find((n) => n.getName() === 'uniform')!.getMesh()!.listPrimitives()[0];
  let base = 0;
  for (const n of rig.skinNode) {
    if (n.getName() === 'uniform') break;
    for (const p of n.getMesh()?.listPrimitives() ?? []) base += p.getAttribute('POSITION')!.getCount();
  }
  const index = prim.getIndices()!.getArray()!;
  const length = (pos: Float32Array, a: number, b: number): number => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
  const edges: [face: number, a: number, b: number, madeM: number][] = [];
  for (let i = from * 3; i < index.length; i += 3) {
    const v = [base + index[i], base + index[i + 1], base + index[i + 2]];
    const bone = v.map((x) => mesh.dominant[x].getName());
    if (bone.some((b) => /_(thigh|shin|foot)_[LR]$/.test(b)) || bone.every((b) => /_(upperarm|forearm|hand)_[LR]$/.test(b))) continue;
    for (let k = 0; k < 3; k++) edges.push([i / 3, v[k], v[(k + 1) % 3], length(made, v[k], v[(k + 1) % 3])]);
  }
  const out = new Set<number>();
  for (const anim of doc.getRoot().listAnimations()) {
    const tracks = tracksOf(anim);
    const [t0, t1] = clipRange(tracks);
    const steps = Math.max(1, Math.round((t1 - t0) * LOOKS_PER_S));
    for (let i = 0; i <= steps; i++) {
      const pos = mesh.positions(rig.sample(tracks, t0 + ((t1 - t0) * i) / steps));
      for (const [face, a, b, madeM] of edges) {
        if (out.has(face)) continue;
        const m = length(pos, a, b);
        if (m > PULLED_M && m > 3 * madeM) out.add(face);
      }
    }
  }
  return out;
}

/** For every man, in every view: the face of his that shows its BACK at each pixel, or -1. Faces are numbered in the order of his posed pieces. */
function backsSeen(doc: Document, man: string, rig: Rig, mesh: PosedMesh, heldIn: readonly string[]): Int32Array[] {
  const SIZE = 240;
  const views: Int32Array[] = [];
  for (const anim of doc.getRoot().listAnimations()) {
    const clip = anim.getName();
    if (!heldIn.includes(clip)) continue;
    const tracks = tracksOf(anim);
    const [t0, t1] = clipRange(tracks);
    for (const t of /^(fall|down)/.test(clip) ? [t1] : [0, 1, 2].map((i) => t0 + ((t1 - t0) * i) / 3)) {
      const pose = rig.sample(tracks, t);
      const pos = mesh.positions(pose);
      const c = rig.worldOf(rig.node(`${man}_spine`), pose).t;
      for (const height of HEIGHTS) {
        for (let f = 0; f < 8; f++) {
          const [az, el] = [(f * Math.PI) / 4, (height * Math.PI) / 180];
          const axes: V[] = [[Math.sin(az), 0, -Math.cos(az)], [-Math.sin(el) * Math.cos(az), Math.cos(el), -Math.sin(el) * Math.sin(az)], [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)]];
          const depth = new Float32Array(SIZE * SIZE).fill(-Infinity);
          const seen = new Int32Array(SIZE * SIZE).fill(-1);
          let n = 0;
          for (const p of mesh.pieces) {
            if (p.man !== man || p.mesh.startsWith('kit_')) continue;
            for (let i = 0; i < p.tris.length; i += 3, n++) {
              const q = [0, 1, 2].map((k) => {
                const v = p.tris[i + k] * 3;
                const d: V = [pos[v] - c[0], pos[v + 1] - c[1], pos[v + 2] - c[2]];
                return [dot(axes[0], d) * PX_A_METRE + SIZE / 2, dot(axes[1], d) * PX_A_METRE + SIZE / 2, dot(axes[2], d)];
              });
              const area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]);
              if (Math.abs(area) < 1e-12) continue;
              // A sheet of his trunk or collar seen from behind.
              const back = area < 0 && !p.weapon && p.mesh === 'uniform' && /_(spine|pelvis|neck)$/.test(mesh.dominant[p.tris[i]].getName());
              for (let y = Math.max(0, Math.ceil(Math.min(q[0][1], q[1][1], q[2][1]) - 0.5)); y <= Math.min(SIZE - 1, Math.floor(Math.max(q[0][1], q[1][1], q[2][1]) - 0.5)); y++) {
                for (let x = Math.max(0, Math.ceil(Math.min(q[0][0], q[1][0], q[2][0]) - 0.5)); x <= Math.min(SIZE - 1, Math.floor(Math.max(q[0][0], q[1][0], q[2][0]) - 0.5)); x++) {
                  const [dx, dy] = [x + 0.5 - q[0][0], y + 0.5 - q[0][1]];
                  const b = (dx * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * dy) / area;
                  const g = ((q[1][0] - q[0][0]) * dy - dx * (q[1][1] - q[0][1])) / area;
                  if (b < 0 || g < 0 || b + g > 1) continue;
                  const h = q[0][2] + b * (q[1][2] - q[0][2]) + g * (q[2][2] - q[0][2]);
                  const at = y * SIZE + x;
                  if (h > depth[at]) {
                    depth[at] = h;
                    seen[at] = back ? n : -1;
                  }
                }
              }
            }
          }
          views.push(seen);
        }
      }
    }
  }
  return views;
}

/** The patches of `PATCH_PX` or more in a view, faces not yet in `done`, each as the faces under its pixels. */
function patches(view: Int32Array, done: ReadonlySet<number>): number[][] {
  const SIZE = 240;
  const open = new Uint8Array(view.length);
  for (let i = 0; i < view.length; i++) if (view[i] >= 0 && !done.has(view[i])) open[i] = 1;
  const out: number[][] = [];
  for (let start = 0; start < open.length; start++) {
    if (!open[start]) continue;
    open[start] = 0;
    const queue = [start];
    for (let n = 0; n < queue.length; n++) {
      const at = queue[n];
      const x = at % SIZE;
      for (const to of [x > 0 ? at - 1 : -1, x < SIZE - 1 ? at + 1 : -1, at - SIZE, at + SIZE]) {
        if (to >= 0 && to < open.length && open[to]) {
          open[to] = 0;
          queue.push(to);
        }
      }
    }
    if (queue.length >= PATCH_PX) out.push(queue.map((i) => view[i]));
  }
  return out;
}

/** Gives a second side to the fewest faces it can find, until no sheet's back shows a patch of `PATCH_PX`, or the man's budget is spent. */
function secondSides(doc: Document, lined: readonly Lined[], sheets: ReadonlySet<number>, heldIn: readonly string[]): Lined[] {
  const node = doc.getRoot().listNodes().find((n) => n.getName() === 'uniform')!;
  const prim = node.getMesh()!.listPrimitives()[0];
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, lined.map((l) => l.man));
  const made = mesh.positions(new Map(rig.rest));
  let base = 0;
  for (const n of rig.skinNode) {
    if (n === node) break;
    for (const p of n.getMesh()?.listPrimitives() ?? []) base += p.getAttribute('POSITION')!.getCount();
  }
  const add: Record<string, number[][]> = {};
  for (const s of prim.listSemantics()) add[s] = [];
  const addTris: number[] = [];
  let count = prim.getAttribute('POSITION')!.getCount();
  // A face of the uniform, by its three corners: its place in the index list.
  const uniformFace = new Map<string, number>();
  const listed = prim.getIndices()!.getArray()!;
  for (let i = 0; i < listed.length; i += 3) uniformFace.set(`${listed[i]},${listed[i + 1]},${listed[i + 2]}`, i / 3);
  const out = lined.map((l) => {
    // His faces' corners, numbered as `backsSeen` numbers them.
    const faces: number[][] = [];
    /** Of those, the ones whose second side would be a sheet. */
    const barred = new Set<number>();
    for (const p of mesh.pieces) {
      if (p.man !== l.man || p.mesh.startsWith('kit_')) continue;
      for (let i = 0; i < p.tris.length; i += 3) {
        const face = [p.tris[i], p.tris[i + 1], p.tris[i + 2]];
        if (p.mesh === 'uniform' && !p.weapon && sheets.has(uniformFace.get(face.map((v) => v - base).join())!)) barred.add(faces.length);
        faces.push(face);
      }
    }
    const views = backsSeen(doc, l.man, rig, mesh, heldIn);
    const chosen = new Set<number>();
    while (chosen.size < BUDGET_TRIS - l.fans - l.barrel) {
      const weight = new Map<number, number>();
      // A face in a patch that is nearly small enough counts for more.
      for (const view of views) for (const patch of patches(view, chosen)) for (const f of patch) if (!barred.has(f)) weight.set(f, (weight.get(f) ?? 0) + 1 / (patch.length - PATCH_PX + 1));
      if (weight.size === 0) break;
      chosen.add([...weight].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]);
    }
    for (const f of [...chosen].sort((a, b) => a - b)) {
      const [a, b, c] = faces[f].map((v): V => [made[v * 3], made[v * 3 + 1], made[v * 3 + 2]]);
      const n = cross(sub(b, a), sub(c, a));
      const long = Math.hypot(...n) || 1;
      const copies = faces[f].map((v) => {
        for (const s of prim.listSemantics()) {
          const e = prim.getAttribute(s)!.getElement(v - base, []);
          if (s === 'POSITION') add[s].push(e.map((x, k) => x - (n[k] / long) * LINING_M));
          else if (s === 'NORMAL') add[s].push(e.map((x) => -x));
          else add[s].push(e);
        }
        return count++;
      });
      addTris.push(copies[0], copies[2], copies[1]);
    }
    return { ...l, sides: chosen.size };
  });
  if (addTris.length > 0) {
    const indices = prim.getIndices()!;
    const old = indices.getArray()!;
    for (const s of prim.listSemantics()) longer(doc, prim, s, add[s]);
    const Index = count > 65535 ? Uint32Array : (old.constructor as Uint16ArrayConstructor);
    const all = new Index(old.length + addTris.length);
    all.set(old as never, 0);
    all.set(addTris, old.length);
    prim.setIndices(doc.createAccessor(indices.getName()).setType('SCALAR').setArray(all).setBuffer(indices.getBuffer()));
    if (!indices.listParents().some((p) => p !== doc.getRoot())) indices.dispose();
  }
  return out;
}
