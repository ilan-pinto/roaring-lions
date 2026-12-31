/**
 * The Breach Team's point man runs behind a ballistic shield, and on the march
 * his knees and boots came through it: up to 399 mm past its back face (an
 * orange knee pad showing on the front of the plate). `motion/carry.ts` now
 * tilts the plate about his grip as he runs.
 *
 * Read from the drawn bytes, in the plate's own frame: the plate is the
 * vertices bound to `brc_point_shield`, its three edges are taken from four of
 * its corners in `idle`, where it stands square to the man facing +x. Nothing
 * here reads the pass's own numbers.
 *
 * FALSIFICATION, run: on the file as it stood before (f68a5c178) both "legs"
 * rows fail, at 399 mm (`move`) and 390 mm (`moveFire`) through. With the
 * plate swung but not carried to the hand, both hand rows and both rifle rows
 * fail.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeSkinMats, nodeWorlds, readAccessor, readClip, readGlb, skinPoint } from './mesh_gait';

const GLB = fileURLToPath(new URL('../../art/meshes/breach_team.glb', import.meta.url));
const LEG = /^brc_point_(thigh|shin|foot)_[LR]$/;
/** How far behind the plate's back face a leg stays. */
const BEHIND_M = 0.005;
/** How close behind the back face a hand vertex is at rest to count as holding it. */
const GRIP_REACH_M = 0.04;

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const glb = readGlb(GLB);
const nodes = glb.json.nodes ?? [];
const prims = nodes
  .filter((n) => n.mesh !== undefined && n.skin !== undefined && !(n.name ?? '').startsWith('kit_'))
  .flatMap((n) =>
    (glb.json.meshes ?? [])[n.mesh!].primitives.map((p) => {
      const skin = (glb.json.skins ?? [])[n.skin!];
      const joints = readAccessor(glb, p.attributes.JOINTS_0);
      const weights = readAccessor(glb, p.attributes.WEIGHTS_0);
      const pos = readAccessor(glb, p.attributes.POSITION);
      const bone = Array.from({ length: pos.count }, (_, v) => {
        let best = 0;
        for (let k = 1; k < 4; k++) if (weights.data[v * 4 + k] > weights.data[v * 4 + best]) best = k;
        return nodes[skin.joints[joints.data[v * 4 + best]]]?.name ?? '';
      });
      return { role: n.name ?? '', skin, joints, weights, pos, bone };
    })
  );

interface Ref {
  readonly prim: number;
  readonly v: number;
}
const where = (keep: (role: string, bone: string) => boolean): Ref[] =>
  prims.flatMap((p, prim) => p.bone.flatMap((b, v) => (keep(p.role, b) ? [{ prim, v }] : [])));

const plate = where((_, b) => b === 'brc_point_shield');
const legs = where((_, b) => LEG.test(b));
const torsoUniform = where((role, b) => role === 'uniform' && b === 'brc_point_spine');

/** Every vertex in `refs`, skinned at `t` of `clip`. */
function poseAt(clip: string, t: number, refs: readonly Ref[]): V[] {
  const worlds = nodeWorlds(glb, readClip(glb, clip).tracks, t);
  const mats = prims.map((p) =>
    computeSkinMats(p.skin, worlds, p.skin.inverseBindMatrices === undefined ? null : readAccessor(glb, p.skin.inverseBindMatrices))
  );
  return refs.map((r) => skinPoint(prims[r.prim].pos, prims[r.prim].joints, prims[r.prim].weights, r.v, mats[r.prim]));
}

/** The keys of a clip and the midpoint of every pair of them. */
function times(clip: string): number[] {
  const keys = [...new Set([...readClip(glb, clip).tracks.values()].flatMap((tr) => Array.from(tr.times)))].sort((a, b) => a - b);
  return keys.flatMap((k, i) => (i + 1 < keys.length ? [k, (k + keys[i + 1]) / 2] : [k]));
}

// The plate's corner and its three edges, chosen in `idle`: x is through it
// (the man is behind, at smaller x), y up it, z across it.
const idle = poseAt('idle', readClip(glb, 'idle').start, plate);
const lo: V = [0, 1, 2].map((k) => Math.min(...idle.map((p) => p[k]))) as V;
const hi: V = [0, 1, 2].map((k) => Math.max(...idle.map((p) => p[k]))) as V;
const mid = lo.map((v, k) => (v + hi[k]) / 2) as V;
/** The plate's corner furthest toward `sign` of each of its three extents (it stands rolled a little, so its
 *  corners are not its bounding box's). */
const corner = (sign: V): number => {
  const score = (p: V): number => sign.reduce((sum, s, k) => sum + (s * (p[k] - mid[k])) / (hi[k] - lo[k]), 0);
  return idle.reduce((best, p, i) => (score(p) > score(idle[best]) ? i : best), 0);
};
const corners = [corner([-1, -1, -1]), corner([1, -1, -1]), corner([-1, 1, -1]), corner([-1, -1, 1])];

/** A point in the plate's frame: [past the back face, up from its foot, across]. */
function inPlate(clip: string, t: number): { size: V; of: (q: V) => V } {
  const [a, x, y, z] = poseAt(clip, t, corners.map((i) => plate[i]));
  const edges = [sub(x, a), sub(y, a), sub(z, a)];
  const size = edges.map((e) => Math.hypot(...e)) as V;
  return { size, of: (q) => edges.map((e, k) => dot(sub(q, a), e) / size[k]) as V };
}
const onFace = (p: V, size: V): boolean => p[1] >= 0 && p[1] <= size[1] && p[2] >= 0 && p[2] <= size[2];

describe("the Breach Team's point man and his own shield", () => {
  it('reads a plate, a pair of legs and a hand', () => {
    // Four different corners, and their three edges square to each other.
    expect(new Set(corners).size).toBe(4);
    const [a, x, y, z] = corners.map((i) => idle[i]);
    const [e, u, r] = [sub(x, a), sub(y, a), sub(z, a)];
    for (const [m, n] of [[e, u], [e, r], [u, r]]) expect(Math.abs(dot(m, n)) / (Math.hypot(...m) * Math.hypot(...n))).toBeLessThan(0.01);
    expect(hi[0] - lo[0]).toBeLessThan(0.08);
    expect(hi[1] - lo[1]).toBeGreaterThan(1);
    expect(legs.length).toBeGreaterThan(500);
  });

  it.each(['move', 'moveFire'])('%s: no leg comes through the plate', (clip) => {
    const ts = times(clip);
    let deepest = -Infinity;
    let seen = 0;
    for (const t of ts) {
      const plateAt = inPlate(clip, t);
      for (const q of poseAt(clip, t, legs)) {
        const p = plateAt.of(q);
        if (!onFace(p, plateAt.size)) continue;
        seen++;
        deepest = Math.max(deepest, p[0]);
      }
    }
    expect(ts.length).toBeGreaterThan(100);
    expect(seen).toBeGreaterThan(0);
    expect(deepest).toBeLessThanOrEqual(-BEHIND_M);
  });

  /** The hand: the man's own uniform against the back face, standing. */
  const restHand = (): { i: number; p: V }[] => {
    const rest = inPlate('idle', readClip(glb, 'idle').start);
    return poseAt('idle', readClip(glb, 'idle').start, torsoUniform)
      .map((q, i) => ({ i, p: rest.of(q) }))
      .filter(({ p }) => onFace(p, rest.size) && p[0] <= 0 && p[0] >= -GRIP_REACH_M);
  };

  it.each(['move', 'moveFire'])('%s: the hand stays on the plate', (clip) => {
    const held = restHand();
    expect(held.length).toBeGreaterThan(0);
    const standing = Math.max(...held.map(({ p }) => p[0]));
    // The top of the hand, to measure how far it slides along the plate.
    const top = held.reduce((best, h, k) => (h.p[1] > held[best].p[1] ? k : best), 0);
    for (const t of times(clip)) {
      const plateAt = inPlate(clip, t);
      const now = poseAt(clip, t, held.map(({ i }) => torsoUniform[i])).map((q) => plateAt.of(q));
      // As near the face as standing: it neither lets go nor sinks in.
      expect(Math.abs(Math.max(...now.map((p) => p[0])) - standing)).toBeLessThan(0.002);
      // And it has slid along the plate by less than the run used to slide it (183 mm).
      expect(Math.abs(now[top][1] - held[top].p[1])).toBeLessThan(0.183);
    }
  });

  // What the tilt costs, pinned: the plate's top swings back into the rifle held behind it. Standing, the rifle is
  // 33 mm past the back face already, inside the plate's 55 mm; on the march it is 88 mm, so its end shows.
  it.each(['move', 'moveFire'])('%s: the rifle goes no further through the plate than the named 90 mm', (clip) => {
    const rifle = where((role, b) => role === 'weapon' && b === 'brc_point_spine');
    expect(rifle.length).toBeGreaterThan(100);
    let deepest = -Infinity;
    for (const t of times(clip)) {
      const plateAt = inPlate(clip, t);
      for (const q of poseAt(clip, t, rifle)) {
        const p = plateAt.of(q);
        if (onFace(p, plateAt.size)) deepest = Math.max(deepest, p[0]);
      }
    }
    expect(deepest).toBeGreaterThan(0);
    expect(deepest).toBeLessThanOrEqual(0.09);
  });
});
