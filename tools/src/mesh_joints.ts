/**
 * GH-2998: has a piece of a man's arm come off him? Measured on the shipped
 * bytes, posed at five instants of every clip, for ONE figure (its joints'
 * `prefix`), without the weapon, the sling or the upgrade kit. Both in metres:
 *
 * - `piece`: the farthest any separate piece of an arm sits from the rest of
 *   him, and `what` names that piece.
 * - `hand`: the farthest a mitten sits from the sleeve of its own forearm, or
 *   null for a man whose hands are not their own mesh.
 *
 * Both are nearest points, so a mitten that touches its sleeve at one point
 * reads 0. It says NOTHING about an elbow or a shoulder that gapes, or a ragged
 * sleeve: a measure of open edges there read 9 cm on a sound living man, so
 * those are judged from renders.
 */
import { computeSkinMats, nodeWorlds, readAccessor, readClip, readGlb, skinPoint } from './mesh_gait';

/** Mittens are their own nodes in these roles; the sleeve is the forearm's uniform. */
const MITTEN = /^(skin|skin_shadow|glove)$/;

type V = [number, number, number];
interface Tri {
  p: [V, V, V];
  lo: V;
  hi: V;
}

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a: V, b: V, k: number): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sq = (p: V, q: V): number => dot(sub(p, q), sub(p, q));

/** Squared distance from a point to a triangle (Ericson, Real-Time Collision Detection 5.1.5). */
function toTriangle(p: V, [a, b, c]: [V, V, V]): number {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return sq(p, a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return sq(p, b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0 && d1 !== d3) return sq(p, along(a, ab, d1 / (d1 - d3)));
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return sq(p, c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0 && d2 !== d6) return sq(p, along(a, ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0 && d4 - d3 + (d5 - d6) !== 0) return sq(p, along(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const den = 1 / (va + vb + vc);
  // A triangle with no area: its corners are all there is.
  if (!Number.isFinite(den)) return Math.min(sq(p, a), sq(p, b), sq(p, c));
  return sq(p, along(along(a, ab, vb * den), ac, vc * den));
}

const tri = (p: [V, V, V]): Tri => ({
  p,
  lo: [0, 1, 2].map((k) => Math.min(p[0][k], p[1][k], p[2][k])) as V,
  hi: [0, 1, 2].map((k) => Math.max(p[0][k], p[1][k], p[2][k])) as V,
});

/** Least squared distance from a point to any of the triangles, no farther than `best`. */
function toSurface(p: V, tris: readonly Tri[], best = Infinity): number {
  for (const t of tris) {
    let box = 0;
    for (let k = 0; k < 3; k++) {
      const out = Math.max(t.lo[k] - p[k], 0, p[k] - t.hi[k]);
      box += out * out;
    }
    if (box < best) best = Math.min(best, toTriangle(p, t.p));
  }
  return best;
}

export interface ArmGaps {
  piece: number;
  what: string;
  hand: number | null;
}

export function armGaps(path: string, prefix: string, clips: readonly string[]): ArmGaps {
  const glb = readGlb(path);
  const names = (glb.json.nodes ?? []).map((n) => n.name ?? '');
  // One man: his body's triangles, welded by bind position, each vertex with its leading bone.
  const prims: { skin: { joints: number[]; inverseBindMatrices?: number }; prim: { attributes: Record<string, number> } }[] = [];
  const verts: { prim: number; v: number; bone: string }[] = [];
  const tris: [number, number, number][] = [];
  const roles: string[] = []; // per triangle
  const welded = new Map<string, number>();
  for (const node of glb.json.nodes ?? []) {
    const role = (node.name ?? '').split('.')[0];
    if (node.mesh === undefined || node.skin === undefined || role === 'weapon' || role === 'sling' || role.startsWith('kit_')) continue;
    const skin = glb.json.skins![node.skin];
    for (const prim of glb.json.meshes![node.mesh].primitives) {
      const pos = readAccessor(glb, prim.attributes.POSITION).data;
      const joints = readAccessor(glb, prim.attributes.JOINTS_0).data;
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0).data;
      const index = readAccessor(glb, prim.indices!).data;
      const at = prims.push({ skin, prim }) - 1;
      const ids = Array.from({ length: pos.length / 3 }, (_, v) => {
        const key = [0, 1, 2].map((k) => pos[v * 3 + k].toFixed(4)).join(',');
        let id = welded.get(key);
        if (id === undefined) {
          let lead = 0;
          for (let k = 1; k < 4; k++) if (weights[v * 4 + k] > weights[v * 4 + lead]) lead = k;
          id = verts.push({ prim: at, v, bone: names[skin.joints[joints[v * 4 + lead]]] }) - 1;
          welded.set(key, id);
        }
        return id;
      });
      for (let i = 0; i < index.length; i += 3) {
        const t: [number, number, number] = [ids[index[i]], ids[index[i + 1]], ids[index[i + 2]]];
        if (!verts[t[0]].bone.startsWith(prefix)) continue;
        tris.push(t);
        roles.push(role);
      }
    }
  }
  if (tris.length === 0) throw new Error(`${path}: no triangles for the man "${prefix}"`);

  // His separate pieces.
  const up = verts.map((_, i) => i);
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])));
  for (const [a, b, c] of tris) {
    up[find(a)] = find(b);
    up[find(b)] = find(c);
  }
  const byRoot = new Map<number, number[]>();
  tris.forEach((t, i) => byRoot.set(find(t[0]), [...(byRoot.get(find(t[0])) ?? []), i]));
  const pieces = [...byRoot.values()].sort((a, b) => b.length - a.length);

  const bone = (t: number): string => verts[tris[t][0]].bone.slice(prefix.length);
  const isArm = (t: number): boolean => /arm|hand/.test(bone(t));
  const where = (re: RegExp, role: (r: string) => boolean): number[] => tris.map((_, i) => i).filter((i) => re.test(bone(i)) && role(roles[i]));
  const vertsOf = (set: readonly number[]): Set<number> => new Set(set.flatMap((i) => tris[i]));
  const wrists = ['L', 'R']
    .map((side) => ({
      mitten: where(new RegExp(`^(forearm|hand)_${side}`), (r) => MITTEN.test(r)),
      sleeve: where(new RegExp(`^forearm_${side}`), (r) => r === 'uniform'),
    }))
    .filter((w) => w.mitten.length > 0 && w.sleeve.length > 0);

  const gaps: ArmGaps = { piece: 0, what: 'every piece touches', hand: wrists.length > 0 ? 0 : null };
  for (const clip of clips) {
    const { tracks, start, end } = readClip(glb, clip);
    for (let k = 0; k <= 4; k++) {
      const worlds = nodeWorlds(glb, tracks, start + ((end - start) * k) / 4);
      const skinning = prims.map(({ skin, prim }) => ({
        mats: computeSkinMats(skin, worlds, skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices)),
        pos: readAccessor(glb, prim.attributes.POSITION),
        joints: readAccessor(glb, prim.attributes.JOINTS_0),
        weights: readAccessor(glb, prim.attributes.WEIGHTS_0),
      }));
      const posed = verts.map(({ prim, v }) => skinPoint(skinning[prim].pos, skinning[prim].joints, skinning[prim].weights, v, skinning[prim].mats));
      const surface = (set: readonly number[]): Tri[] => set.map((i) => tri([posed[tris[i][0]], posed[tris[i][1]], posed[tris[i][2]]]));
      const points = (set: readonly number[]): V[] => [...vertsOf(set)].map((v) => posed[v]);

      // Join every piece to the biggest one, nearest first. The longest join an arm piece needs is the gap.
      const made = pieces.map((p) => ({ tris: surface(p), points: points(p), arm: p.some(isArm) }));
      const between = (a: number, b: number, best: number): number => {
        for (const p of made[a].points) best = toSurface(p, made[b].tris, best);
        for (const p of made[b].points) best = toSurface(p, made[a].tris, best);
        return best;
      };
      const reach = new Map(made.map((_, i) => [i, i === 0 ? 0 : between(i, 0, Infinity)]));
      reach.delete(0);
      while (reach.size > 0) {
        const [next, d] = [...reach].reduce((a, b) => (b[1] < a[1] ? b : a));
        reach.delete(next);
        if (made[next].arm && Math.sqrt(d) > gaps.piece) {
          gaps.piece = Math.sqrt(d);
          gaps.what = `${pieces[next].length} triangles on ${[...new Set(pieces[next].map(bone))].join('+')}, in ${clip}`;
        }
        for (const [j, had] of reach) reach.set(j, between(j, next, had));
      }

      for (const { mitten, sleeve } of wrists) {
        const a = surface(mitten);
        const b = surface(sleeve);
        let best = Infinity;
        for (const p of points(mitten)) best = toSurface(p, b, best);
        for (const p of points(sleeve)) best = toSurface(p, a, best);
        gaps.hand = Math.max(gaps.hand ?? 0, Math.sqrt(best));
      }
    }
  }
  return gaps;
}
