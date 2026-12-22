/**
 * The officer teams' own shape gates (GH-2841, the two art reviews): what the
 * tree-wide gait and ground sweeps cannot see, because they read one lowest
 * vertex a figure or only the legs.
 *
 * Every bound is a literal, set between the defective bytes the reviews read
 * (29c92ceb1) and the fixed ones.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeSkinMats, nodeWorlds, readAccessor, readClip, readGlb, skinPoint } from './mesh_gait';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

const FIGURES: Readonly<Record<string, readonly string[]>> = {
  officer_infantry: ['maya', 'sig'],
  officer_fires: ['rto', 'sagi', 'sagiw'],
  officer_engineer: ['dalia', 'sap'],
};
/** Sagi's upper body is one rigid part, arms and rifle included: its width is
 *  his arms, not a shard. */
const RIGID_TORSO = new Set(['sagi', 'sagiw']);

/** An island of at most this many triangles... */
const CHIP_TRIS = 8;
/** ...this far from the rest of its figure, is a chip left by the cut. */
const CHIP_GAP_M = 0.05;
/** Widest a torso reaches from its figure's own centre line. Fixed bytes read
 *  0.239-0.283; with shards 0.311 (dalia) to 0.578 (maya). */
const TORSO_REACH_MAX_M = 0.29;
/** A kneeler's two boots rest on the ground. Read before: 78 mm and 169 mm. */
const KNEEL_SOLE_MAX_M = 0.01;
/** A pinned officer's head is down on a knee. Read before: sig 1.20 (good),
 *  rto 1.36, sagi 1.37, dalia 1.53. */
const PINNED_HEAD_MAX_M = 1.3;

interface Vert {
  readonly joint: string;
  readonly role: string;
  readonly figure: string;
  /** Bind-pose position. */
  readonly rest: readonly [number, number, number];
}
interface Tri {
  readonly v: readonly [Vert, Vert, Vert];
}

function load(id: string) {
  const glb = readGlb(`${MESHES}${id}.glb`);
  const nodes = glb.json.nodes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const figureOf = (joint: string): string =>
    [...(FIGURES[id] ?? [])].sort((a, b) => b.length - a.length).find((f) => joint.startsWith(`${f}_`)) ?? '';
  const parts = nodes
    .filter((n) => n.mesh !== undefined && n.skin !== undefined)
    .flatMap((n) => {
      const skin = glb.json.skins![n.skin!];
      return glb.json.meshes![n.mesh!].primitives.map((prim) => {
        const pos = readAccessor(glb, prim.attributes.POSITION);
        const joints = readAccessor(glb, prim.attributes.JOINTS_0);
        const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
        const index = readAccessor(glb, prim.indices!).data;
        const verts: Vert[] = [];
        for (let i = 0; i < pos.count; i++) {
          let b = 0;
          for (let k = 1; k < 4; k++) if (weights.data[i * 4 + k] > weights.data[i * 4 + b]) b = k;
          const joint = names[skin.joints[joints.data[i * 4 + b]]];
          const rest = [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]] as const;
          verts.push({ joint, role: n.name ?? '', figure: figureOf(joint), rest });
        }
        const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
        return { skin, pos, joints, weights, ibm, verts, index };
      });
    });
  /** The living triangles: no corpse, no ground prop. */
  const tris: Tri[] = parts.flatMap((p) => {
    const out: Tri[] = [];
    for (let t = 0; t < p.index.length; t += 3) {
      const v = [p.verts[p.index[t]], p.verts[p.index[t + 1]], p.verts[p.index[t + 2]]] as const;
      if (!v[0].joint.includes('_death') && v[0].joint !== 'prop') out.push({ v });
    }
    return out;
  });
  /** Every vertex `keep` accepts, skinned at 41 instants of `clip`: the
   *  lowest and highest point of them at each. */
  const extremes = (clip: string, keep: (v: Vert) => boolean): { lo: number; hi: number }[] => {
    const { tracks, start, end } = readClip(glb, clip);
    return Array.from({ length: 41 }, (_, s) => {
      const worlds = nodeWorlds(glb, tracks, start + ((end - start) * s) / 40);
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of parts) {
        const mats = computeSkinMats(p.skin, worlds, p.ibm);
        p.verts.forEach((v, i) => {
          if (!keep(v)) return;
          const y = skinPoint(p.pos, p.joints, p.weights, i, mats)[1];
          lo = Math.min(lo, y);
          hi = Math.max(hi, y);
        });
      }
      return { lo, hi };
    });
  };
  const rootZ = (figure: string): number => {
    const n = nodes.find((x) => x.name === `${figure}_root`);
    if (!n) throw new Error(`${id}: no ${figure}_root`);
    return (n as { translation?: number[] }).translation?.[2] ?? 0;
  };
  return { tris, extremes, rootZ };
}

const key = (p: readonly number[]): string => p.map((c) => c.toFixed(5)).join(',');

/** Islands of one figure's triangles, welded by bind position. */
function chips(tris: readonly Tri[]): { tris: number; gapM: number }[] {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  for (const t of tris) for (const v of t.v) parent.set(find(key(v.rest)), find(key(t.v[0].rest)));
  const islands = new Map<string, Tri[]>();
  for (const t of tris) {
    const r = find(key(t.v[0].rest));
    islands.set(r, [...(islands.get(r) ?? []), t]);
  }
  const out: { tris: number; gapM: number }[] = [];
  for (const [r, island] of islands) {
    if (island.length > CHIP_TRIS) continue;
    let gap = Infinity;
    for (const [other, rest] of islands) {
      if (other === r) continue;
      for (const a of island.flatMap((t) => t.v)) {
        for (const b of rest.flatMap((t) => t.v)) gap = Math.min(gap, Math.hypot(a.rest[0] - b.rest[0], a.rest[1] - b.rest[1], a.rest[2] - b.rest[2]));
      }
    }
    if (gap > CHIP_GAP_M) out.push({ tris: island.length, gapM: Number(gap.toFixed(3)) });
  }
  return out;
}

describe.each(Object.entries(FIGURES))('%s: the officer figures', (id, figures) => {
  const file = load(id);
  const of = (f: string): Tri[] => file.tris.filter((t) => t.v[0].figure === f);

  it('reads every figure', () => {
    for (const f of figures) expect(of(f).length, `${f}: triangles`).toBeGreaterThan(500);
  });

  it('has no loose chip', () => {
    for (const f of figures) expect(chips(of(f)), `${f}: detached islands`).toEqual([]);
  });

  it('carries no shard of an arm on the torso', () => {
    for (const f of figures.filter((x) => !RIGID_TORSO.has(x))) {
      const z = file.rootZ(f);
      const reach = Math.max(
        ...of(f).flatMap((t) => t.v).filter((v) => v.joint === `${f}_spine` && v.role === 'uniform').map((v) => Math.abs(v.rest[2] - z))
      );
      expect(reach, `${f}: torso reach, m`).toBeLessThan(TORSO_REACH_MAX_M);
    }
  });

  it('huddles with every head down in pinned', () => {
    // sagiw is the walker: not drawn in pinned.
    for (const f of figures.filter((x) => x !== 'sagiw')) {
      const head = file.extremes('pinned', (v) => v.joint === `${f}_head`);
      expect(Math.max(...head.map((e) => e.hi)), `${f}: head top in pinned, m`).toBeLessThan(PINNED_HEAD_MAX_M);
    }
  });
});

describe('officer_fires: Sagi kneels on the ground', () => {
  const file = load('officer_fires');
  for (const clip of ['idle', 'fire', 'pinned']) {
    it(`${clip}: the front sole and the rear toe are both on it`, () => {
      for (const [boot, joint] of [['front sole', 'sagi_shin_f'], ['rear toe', 'sagi_shin_r']] as const) {
        const lows = file.extremes(clip, (v) => v.joint === joint && v.role === 'boot').map((e) => e.lo);
        expect(Math.max(...lows), `${clip} ${boot}: highest it gets, m`).toBeLessThan(KNEEL_SOLE_MAX_M);
        expect(Math.min(...lows), `${clip} ${boot}: lowest it gets, m`).toBeGreaterThanOrEqual(0);
      }
    });
  }
});
