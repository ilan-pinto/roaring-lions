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
import { scaleSignature, transitionIsCut } from '../../packages/render/src/three/units/mesh-clip';
import { computeSkinMats, measureArmInBody, measureHeldWeaponInBody, nodeWorlds, readAccessor, readClip, readGlb, skinPoint } from './mesh_gait';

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
/** Furthest a torso reaches ahead of its figure's root. Pouches end at 0.251;
 *  sap's glove shard read 0.341. */
const TORSO_FRONT_MAX_M = 0.27;
/** What a team lays down to huddle, and how high it may stand lying there. */
const LAID: Readonly<Record<string, string>> = { officer_fires: 'prop', officer_engineer: 'dalia_probe' };
/** How far from the team's centre it may reach, m. A team can huddle half a tile, 1.5 m, from a wall: the tripod keeps inside
 *  that (laid straight ahead it read 2.11). Dalia's probe reads 1.57, a thin rod that looks fine: it may not get longer. */
const LAID_REACH_MAX_M: Readonly<Record<string, number>> = { officer_fires: 1.5, officer_engineer: 1.6 };
const LAID_TOP_MAX_M = 0.75;
const LAID_CLEAR_M = 0.05;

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

function load(id: string, figures: readonly string[] = FIGURES[id] ?? []) {
  const glb = readGlb(`${MESHES}${id}.glb`);
  const nodes = glb.json.nodes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  const figureOf = (joint: string): string =>
    [...figures].sort((a, b) => b.length - a.length).find((f) => joint.startsWith(`${f}_`)) ?? '';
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
  const rootX = (figure: string): number => {
    const n = nodes.find((x) => x.name === `${figure}_root`);
    if (!n) throw new Error(`${id}: no ${figure}_root`);
    return (n as { translation?: number[] }).translation?.[0] ?? 0;
  };
  /** Skinned positions of every living vertex at the start of `clip`. */
  const posed = (clip: string): { v: Vert; p: readonly number[] }[] => {
    const { tracks, start } = readClip(glb, clip);
    const worlds = nodeWorlds(glb, tracks, start);
    return parts.flatMap((part) => {
      const mats = computeSkinMats(part.skin, worlds, part.ibm);
      return part.verts.flatMap((v, i) =>
        v.joint.includes('_death') || v.figure === 'sagiw' ? [] : [{ v, p: skinPoint(part.pos, part.joints, part.weights, i, mats) }]
      );
    });
  };
  /** Skinned positions of the vertices `keep` accepts, `s` fortieths of the way through `clip`. */
  const posedAt = (clip: string, s: number, keep: (v: Vert) => boolean): { v: Vert; p: readonly number[] }[] => {
    const { tracks, start, end } = readClip(glb, clip);
    const worlds = nodeWorlds(glb, tracks, start + ((end - start) * s) / 40);
    return parts.flatMap((part) => {
      const mats = computeSkinMats(part.skin, worlds, part.ibm);
      return part.verts.flatMap((v, i) => (keep(v) ? [{ v, p: skinPoint(part.pos, part.joints, part.weights, i, mats) }] : []));
    });
  };
  /** The renderer's own key for a clip, from the file's scale tracks. */
  const signature = (clip: string): string | null => {
    const { tracks } = readClip(glb, clip);
    // `scaleSignature` reads each track's name, times and values and nothing else.
    const out: { name: string; times: Float64Array; values: Float64Array }[] = [];
    for (const [key, tr] of tracks) {
      const [node, path] = key.split(':');
      if (path === 'scale') out.push({ name: `${names[Number(node)]}.scale`, times: tr.times, values: tr.values });
    }
    return scaleSignature({ tracks: out } as unknown as Parameters<typeof scaleSignature>[0]);
  };
  return { tris, extremes, rootX, rootZ, posed, posedAt, signature, names };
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

  it('has no finger of cloth standing out ahead of the torso', () => {
    for (const f of figures.filter((x) => !RIGID_TORSO.has(x))) {
      const x = file.rootX(f);
      const reach = Math.max(...of(f).flatMap((t) => t.v).filter((v) => v.joint === `${f}_spine` && v.role === 'uniform').map((v) => v.rest[0] - x));
      expect(reach, `${f}: torso forward reach, m`).toBeLessThan(TORSO_FRONT_MAX_M);
    }
  });

  it('blends into pinned: the renderer does not cut from idle or fire', () => {
    for (const from of ['idle', 'fire']) {
      expect(transitionIsCut(file.signature(from), file.signature('pinned')), `${from} -> pinned is a hard cut`).toBe(false);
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

type Plan = readonly [number, number];
/** The outline of points on the ground, counter-clockwise. */
function outline(points: readonly Plan[]): Plan[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: readonly Plan[]): Plan[] => {
    const out: Plan[] = [];
    for (const p of from) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}
/** From a point to an outline: 0 inside it. */
function clearOf(line: readonly Plan[], p: Plan): number {
  let inside = true;
  let gap = Infinity;
  line.forEach((a, i) => {
    const b = line[(i + 1) % line.length];
    const [ex, ey, px, py] = [b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]];
    if (ex * py - ey * px < 0) inside = false;
    const t = Math.max(0, Math.min(1, (px * ex + py * ey) / (ex * ex + ey * ey)));
    gap = Math.min(gap, Math.hypot(px - t * ex, py - t * ey));
  });
  return inside ? 0 : gap;
}

it('clearOf reads the gap to an outline, and 0 inside it', () => {
  const square = outline([[1, 1], [0, 0], [1, 0], [0.5, 0.5], [0, 1]]);
  expect(square.length).toBe(4);
  expect(clearOf(square, [0.9, 0.1])).toBe(0);
  expect(clearOf(square, [1.3, 0.5])).toBeCloseTo(0.3, 9);
  expect(clearOf(square, [1.3, 1.4])).toBeCloseTo(0.5, 9);
});

describe.each(Object.entries(LAID))('%s: what is laid down in pinned', (id, bone) => {
  it('lies on the ground, clear of the men', () => {
    const file = load(id);
    const all = file.posed('pinned');
    const thing = all.filter((q) => q.v.joint === bone);
    expect(thing.length, `${bone}: vertices`).toBeGreaterThan(10);
    const low = Math.min(...thing.map((q) => q.p[1]));
    expect(low, `${bone}: lowest, m`).toBeGreaterThanOrEqual(0);
    expect(low, `${bone}: lowest, m`).toBeLessThan(0.02);
    expect(Math.max(...thing.map((q) => q.p[1])), `${bone}: highest, m`).toBeLessThan(LAID_TOP_MAX_M);
    // In ground plan, against its own outline and over the whole loop: nothing of a man stands or hangs over where it lies.
    for (let s = 0; s <= 40; s += 5) {
      const line = outline(file.posedAt('pinned', s, (v) => v.joint === bone).map((q) => [q.p[0], q.p[2]]));
      const men = file.posedAt('pinned', s, (v) => v.joint !== bone && v.joint !== 'prop' && v.figure !== 'sagiw' && !v.joint.includes('_death'));
      expect(men.length, `${id}: vertices of the men`).toBeGreaterThan(1000);
      const over = men.filter((q) => clearOf(line, [q.p[0], q.p[2]]) < LAID_CLEAR_M);
      expect(over.length, `${bone} at ${s}/40: a man's vertices over it (${[...new Set(over.map((q) => q.v.joint))].join(', ')})`).toBe(0);
    }
  });

  it('lies within reach of the team, not through the next wall', () => {
    const file = load(id);
    for (let s = 0; s <= 40; s += 5) {
      const thing = file.posedAt('pinned', s, (v) => v.joint === bone);
      expect(thing.length, `${bone}: vertices`).toBeGreaterThan(10);
      expect(Math.max(...thing.map((q) => Math.hypot(q.p[0], q.p[2]))), `${bone} at ${s}/40: farthest from the team's centre, m`).toBeLessThan(LAID_REACH_MAX_M[id]);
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

// ---------------------------------------------------------------------------
// GH-2841 S8: the lead's infantry rules on the three riflemen -- a two-hand hold, the rifle in the right shoulder,
// halt and kneel to fire. `mesh_hold.test.ts` (both hands within 0.1 m of the weapon, the eye over the bore) and
// `mesh_gait.test.ts` (the kneel on the ground) read them through `MOTION_TEAMS`; what follows is what those two
// cannot see. Every bound is a literal.
// ---------------------------------------------------------------------------

/** The riflemen: `sig` and `rto` are at_team's man, `sap` demo_squad's. */
const RIFLEMEN: Readonly<Record<string, string>> = { officer_infantry: 'sig', officer_fires: 'rto', officer_engineer: 'sap' };
/** Who is down on a knee in `fire`: the rifleman and the officer beside him. Sagi kneels at rest. */
const KNEEL_TO_FIRE: Readonly<Record<string, readonly string[]>> = {
  officer_infantry: ['maya', 'sig'],
  officer_fires: ['rto', 'sagi'],
  officer_engineer: ['dalia', 'sap'],
};
/** Where the hands close along the rifle, as fractions of its length from the butt: the pistol grip and the handguard. */
const GRIP_FRAC = 0.3;
const GUARD_FRAC = 0.62;
/** ...and how far back along it a short arm's support hand may close instead: the magazine well. */
const GUARD_BACK_FRAC = 0.42;
/**
 * A hand (the lowest tenth of a forearm's own vertices at rest, where the arms hang) to its station on the bore line:
 * the right hand to the pistol grip, the left to the nearest point of the handguard span. The worst of 41 instants a
 * clip, metres. The shipped formula-grip riflemen by this same reading, in idle / move / fire / moveFire, read 22 Dec:
 *
 *                            pistol grip                    handguard
 *   recon_zikit zk_rifle     0.054 / 0.059 / 0.062 / 0.062  0.062 / 0.060 / 0.048 / 0.049
 *   sarim_rifles sar0        0.074 / 0.077 / 0.065 / 0.065  0.062 / 0.061 / 0.064 / 0.058
 *   militia_cell mil0        0.073 / 0.080 / 0.065 / 0.065  0.059 / 0.060 / 0.063 / 0.064
 *   at_nlos_team nl_lead     0.065 / 0.065 / 0.069 / 0.069  0.084 / 0.083 / 0.074 / 0.074
 *   rpg_team rpg_load        0.079 / 0.083 / 0.079 / 0.079  0.125 / 0.124 / 0.102 / 0.091
 *
 * The officers after S8: sig and rto 0.074 / 0.075 / 0.077 / 0.077 and 0.071 / 0.070 / 0.049 / 0.058; sap 0.081 / 0.082 /
 * 0.088 / 0.088 and 0.067 / 0.067 / 0.049 / 0.050 (his support hand closes at the magazine well: his upper arm is the
 * plain cut's 0.16 m). The reading is from a hand's own centroid, so 0.05-0.09 is a hand closed on the rifle. Before S8
 * (a82d442e9) the rifle rode the right forearm and the left hand hung: see the commit's red run.
 */
const STATION_MAX_M = 0.1;
/** The bore in `fire` and `moveFire`: this near level, and this near the figure's own forward (+X), at every instant.
 *  Read after S8: 0.5 off level, 0.0 off forward, in both; the shipped riflemen above read 0.5-1.8 and 0.0-1.1. */
const AIMED_BORE_MAX_DEG = 3;
/** A kneeling man's hips (the mean height of his pelvis' own vertices). Read after S8: 0.41-0.46 m in `fire` (Sagi 0.43);
 *  standing in `idle` they read 0.81-0.88. */
const KNEEL_HIPS_MAX_M = 0.62;
/**
 * A rifle's samples inside its holder's head, neck and torso (`measureHeldWeaponInBody`), and his arms' vertices inside
 * them (`measureArmInBody`), per clip. Ceilings: the worst shipped rifleman on the same kit rifle and the same count
 * (recon_zikit's zk_rifle, 1,268 samples), read 22 Dec: weapon idle 162 / move 164 / fire 80 / moveFire 107; arms 342 /
 * 332 / 249 / 265 of 998. The officers read: sig and rto 41 / 43 / 49 / 21 and 193 / 86 / 96 / 15 of 1,109; sap 138 / 133 /
 * 79 / 80 and 303 / 268 / 153 / 125 of 691 (as a share of his arm, 44% in idle against zk_rifle's 34%: his upper arm is
 * the plain cut's, most of it on the torso). Falsified on sap with his pocket unshifted: 164 in idle and 93 in fire.
 */
const RIFLE_IN_BODY_MAX: Readonly<Record<string, number>> = { idle: 162, move: 164, fire: 80, moveFire: 107 };
const ARMS_IN_BODY_MAX: Readonly<Record<string, number>> = { idle: 342, move: 332, fire: 249, moveFire: 265 };

/** An aiming rifleman's head, turned down from how it sits at rest. The first S8 bytes read 77 / 62 on sap (fire / moveFire)
 *  and the game camera saw a helmet and no face; he reads 48 / 31 now. */
const HEAD_BOW_MAX_DEG = 55;

type P3 = readonly number[];
const mean = (ps: readonly P3[]): number[] => [0, 1, 2].map((k) => ps.reduce((a, q) => a + q[k], 0) / ps.length);
const dist = (a: P3, b: P3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * One rifleman's rifle and hands through a clip: per instant the butt and the muzzle (the rifle's vertices within 2 cm
 * of its two ends at rest, where it lies along +X) and each hand's distance to its station.
 */
function rifleReading(file: ReturnType<typeof load>, p: string, clip: string): { grip: number; guard: number; pitch: number; yaw: number }[] {
  const out: { grip: number; guard: number; pitch: number; yaw: number }[] = [];
  for (let s = 0; s <= 40; s++) {
    const rifle = file.posedAt(clip, s, (v) => v.role === 'weapon' && v.figure === p);
    if (rifle.length < 100) throw new Error(`${p} ${clip}: ${rifle.length} rifle vertices`);
    const x0 = Math.min(...rifle.map((q) => q.v.rest[0]));
    const x1 = Math.max(...rifle.map((q) => q.v.rest[0]));
    if (x1 - x0 < 0.5) throw new Error(`${p}: the rifle is ${(x1 - x0).toFixed(2)} m along x at rest`);
    const butt = mean(rifle.filter((q) => q.v.rest[0] < x0 + 0.02).map((q) => q.p));
    const muzzle = mean(rifle.filter((q) => q.v.rest[0] > x1 - 0.02).map((q) => q.p));
    const at = (f: number): number[] => butt.map((b, k) => b + (muzzle[k] - b) * f);
    const hands = (['L', 'R'] as const).map((side) => {
      const arm = file.posedAt(clip, s, (v) => v.joint === `${p}_forearm_${side}` && v.role !== 'weapon' && v.role !== 'metal');
      if (arm.length < 40) throw new Error(`${p} ${clip}: forearm_${side} owns ${arm.length} vertices`);
      const cut = [...arm.map((q) => q.v.rest[1])].sort((a, b) => a - b)[Math.floor(arm.length * 0.1)];
      const hand = arm.filter((q) => q.v.rest[1] <= cut);
      return { restZ: mean(hand.map((q) => q.v.rest))[2], at: mean(hand.map((q) => q.p)) };
    });
    // The figure's right is +Z: that hand is on the pistol grip, the other on the handguard.
    const [left, right] = hands[0].restZ < hands[1].restZ ? hands : [hands[1], hands[0]];
    const d = muzzle.map((m, k) => m - butt[k]);
    out.push({
      grip: dist(right.at, at(GRIP_FRAC)),
      guard: Math.min(...Array.from({ length: 21 }, (_, i) => dist(left.at, at(GUARD_BACK_FRAC + ((GUARD_FRAC - GUARD_BACK_FRAC) * i) / 20)))),
      pitch: (Math.atan2(d[1], Math.hypot(d[0], d[2])) * 180) / Math.PI,
      yaw: (Math.atan2(d[2], d[0]) * 180) / Math.PI,
    });
  }
  return out;
}

describe.each(Object.entries(RIFLEMEN))('%s: the rifleman holds his rifle as the lead rules', (id, p) => {
  const file = load(id);
  const path = `${MESHES}${id}.glb`;

  it('carries the rifle on a bone of its own', () => {
    expect(file.names, `${p}_weapon`).toContain(`${p}_weapon`);
    const rifle = file.tris.flatMap((t) => t.v).filter((v) => v.role === 'weapon' && v.figure === p);
    expect(rifle.length, `${p}: rifle vertices`).toBeGreaterThan(100);
    expect([...new Set(rifle.map((v) => v.joint))], `${p}: the joints his rifle rides`).toEqual([`${p}_weapon`]);
  });

  for (const clip of ['idle', 'move', 'fire', 'moveFire']) {
    it(`${clip}: the right hand on the pistol grip and the left on the handguard, at every instant`, () => {
      const r = rifleReading(file, p, clip);
      expect(r).toHaveLength(41);
      expect(Math.max(...r.map((x) => x.grip)), `${p} ${clip}: right hand to the grip station, m`).toBeLessThan(STATION_MAX_M);
      expect(Math.max(...r.map((x) => x.guard)), `${p} ${clip}: left hand to the handguard station, m`).toBeLessThan(STATION_MAX_M);
    });

    it(`${clip}: neither the rifle nor his arms go deeper into him than a shipped rifleman's`, () => {
      const w = measureHeldWeaponInBody(path, clip, p);
      expect(w.instants, `${p} ${clip}: instants with the rifle drawn`).toBeGreaterThan(0);
      expect(w.samples, `${p} ${clip}: rifle samples`).toBeGreaterThan(1000);
      expect(w.worstInside, `${p} ${clip}: rifle samples inside him`).toBeLessThanOrEqual(RIFLE_IN_BODY_MAX[clip]);
      const a = measureArmInBody(path, clip, p);
      expect(a.samples, `${p} ${clip}: arm vertices`).toBeGreaterThan(400);
      expect(a.worstInside, `${p} ${clip}: arm vertices inside him`).toBeGreaterThan(0);
      expect(a.worstInside, `${p} ${clip}: arm vertices inside him`).toBeLessThanOrEqual(ARMS_IN_BODY_MAX[clip]);
    }, 60_000);
  }

  for (const clip of ['fire', 'moveFire']) {
    it(`${clip}: his head is up behind the sights, not bowed onto the stock`, () => {
      const rest = file.tris.flatMap((t) => t.v).filter((v) => v.joint === `${p}_head`);
      const xs = rest.map((v) => v.rest[0]);
      const [back, front] = [Math.min(...xs) + 0.03, Math.max(...xs) - 0.03];
      const pitch = (at: (v: Vert) => readonly number[], vs: readonly Vert[]): number => {
        const [f, b] = [mean(vs.filter((v) => v.rest[0] > front).map(at)), mean(vs.filter((v) => v.rest[0] < back).map(at))];
        return (Math.atan2(f[1] - b[1], Math.hypot(f[0] - b[0], f[2] - b[2])) * 180) / Math.PI;
      };
      const down = Array.from({ length: 41 }, (_, s) => {
        const at = new Map(file.posedAt(clip, s, (v) => v.joint === `${p}_head`).map((q) => [q.v, q.p]));
        return pitch((v) => v.rest, [...at.keys()]) - pitch((v) => at.get(v)!, [...at.keys()]);
      });
      expect(Math.min(...down), `${p} ${clip}: head bowed, degrees`).toBeGreaterThan(5);
      expect(Math.max(...down), `${p} ${clip}: head bowed, degrees`).toBeLessThan(HEAD_BOW_MAX_DEG);
    });

    it(`${clip}: the muzzle points forward and near level`, () => {
      const r = rifleReading(file, p, clip);
      expect(Math.max(...r.map((x) => Math.abs(x.yaw))), `${p} ${clip}: the bore off his forward, degrees`).toBeLessThan(AIMED_BORE_MAX_DEG);
      expect(Math.max(...r.map((x) => Math.abs(x.pitch))), `${p} ${clip}: the bore off level, degrees`).toBeLessThan(AIMED_BORE_MAX_DEG);
    });
  }
});

describe.each(Object.entries(KNEEL_TO_FIRE))('%s: the team kneels to fire', (id, kneelers) => {
  const file = load(id);
  it('has every hip down in fire, from the first instant to the last', () => {
    for (const f of kneelers) {
      const hips = Array.from({ length: 41 }, (_, s) => mean(file.posedAt('fire', s, (v) => v.joint === `${f}_pelvis`).map((q) => q.p))[1]);
      expect(Math.max(...hips), `${f}: hips in fire, m`).toBeLessThan(KNEEL_HIPS_MAX_M);
      expect(Math.min(...hips), `${f}: hips in fire, m`).toBeGreaterThan(0.25);
    }
  });
});

/** Every clip a living team plays. */
const LIVING = ['idle', 'move', 'fire', 'moveFire', 'kneelIn', 'kneel', 'kneelOut', 'pinned'];
type Pt = readonly [number, number, number];
type Face = readonly [Pt, Pt, Pt];
const minus = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Pt, b: Pt): Pt => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Does the segment `a`-`b` pass through the triangle (Moller-Trumbore)? */
function pierces(a: Pt, b: Pt, t: Face): boolean {
  const d = minus(b, a);
  const e1 = minus(t[1], t[0]);
  const e2 = minus(t[2], t[0]);
  const p = cross(d, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return false;
  const s = minus(a, t[0]);
  const u = dot(s, p) / det;
  if (u < 0 || u > 1) return false;
  const q = cross(s, e1);
  const v = dot(d, q) / det;
  if (v < 0 || u + v > 1) return false;
  const k = dot(e2, q) / det;
  return k >= 0 && k <= 1;
}
const edges = (t: Face): [Pt, Pt][] => [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]];
const boxOf = (ts: readonly Face[]): [number, number][] =>
  [0, 1, 2].map((i) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const t of ts) for (const q of t) { lo = Math.min(lo, q[i]); hi = Math.max(hi, q[i]); }
    return [lo, hi];
  });
const apart = (a: [number, number][], b: [number, number][]): boolean => a.some((r, i) => r[0] > b[i][1] || r[1] < b[i][0]);
/** How many pairs of triangles, one from each, pass through each other. */
function crossings(a: readonly Face[], b: readonly Face[]): number {
  const whole = boxOf(b);
  const near = b.map((t) => ({ t, box: boxOf([t]) }));
  let n = 0;
  for (const t of a) {
    const box = boxOf([t]);
    if (apart(box, whole)) continue;
    for (const u of near) {
      if (apart(box, u.box)) continue;
      if (edges(t).some(([p, q]) => pierces(p, q, u.t)) || edges(u.t).some(([p, q]) => pierces(p, q, t))) n++;
    }
  }
  return n;
}

// The art review of 22 Dec: with the rifle in both hands sap's crossed Dalia's probe in idle, move and the kneel, and her
// forearm in the huddle; two grey rods read as one, and the probe as his.
describe.each(Object.entries(FIGURES))('%s: nobody, and nothing he holds, passes through his team mate', (id, figures) => {
  const file = load(id);
  // `sagi` and `sagiw` are one man; `figureOf` tells them apart.
  const second = figures.find((f) => !f.startsWith('sagi') && f !== 'maya' && f !== 'dalia')!;
  it.each(LIVING)('%s', (clip) => {
    for (let s = 0; s <= 40; s += 2.5) {
      const at = new Map(file.posedAt(clip, s, () => true).map((q) => [q.v, q.p as unknown as Pt]));
      const own = (mine: boolean): Face[] =>
        file.tris.filter((t) => t.v[0].figure !== '' && (t.v[0].figure === second) === mine).map((t) => t.v.map((v) => at.get(v)!) as unknown as Face);
      const [a, b] = [own(true), own(false)];
      expect(Math.min(a.length, b.length), `${id}: triangles of each`).toBeGreaterThan(1000);
      expect(crossings(a, b), `${id} ${clip} at ${s}/40: triangles of ${second} through his team mate`).toBe(0);
    }
  }, 60_000);
});

/** The manager's rule on the S8 sheets (22 Dec): a soldier never aims past his officer's head from close by. */
const MUZZLE_LINE_MIN_M = 0.4;
/** Whose officer is beside whom. `sagiw` is drawn in move and moveFire, `sagi` in the rest; the other is scaled to a point. */
const OFFICER_OF: Readonly<Record<string, (clip: string) => string>> = {
  officer_infantry: () => 'maya',
  officer_fires: (clip) => (clip === 'move' || clip === 'moveFire' ? 'sagiw' : 'sagi'),
  officer_engineer: () => 'dalia',
};

describe.each(Object.entries(RIFLEMEN))('%s: the muzzle line keeps clear of the officer', (id, p) => {
  const file = load(id);
  it.each(LIVING)('%s: no part of the officer ahead of the butt is near the bore, measured sideways', (clip) => {
    const who = OFFICER_OF[id](clip);
    let gap = Infinity;
    let seen = 0;
    for (let s = 0; s <= 40; s += 2.5) {
      const rifle = file.posedAt(clip, s, (v) => v.role === 'weapon' && v.figure === p);
      const xs = rifle.map((q) => q.p[0]);
      const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
      const butt = mean(rifle.filter((q) => q.p[0] < x0 + 0.04).map((q) => q.p));
      const muzzle = mean(rifle.filter((q) => q.p[0] > x1 - 0.04).map((q) => q.p));
      const slope = (muzzle[2] - butt[2]) / (muzzle[0] - butt[0]);
      for (const { p: q } of file.posedAt(clip, s, (v) => v.figure === who && !v.joint.endsWith('_probe') && !v.joint.includes('_death'))) {
        if (q[0] < butt[0]) continue;
        seen++;
        gap = Math.min(gap, Math.abs(q[2] - butt[2] - slope * (q[0] - butt[0])));
      }
    }
    expect(seen, `${id} ${clip}: ${who}'s vertices ahead of the butt`).toBeGreaterThan(1000);
    expect(gap, `${id} ${clip}: ${p}'s bore to ${who}, m sideways`).toBeGreaterThan(MUZZLE_LINE_MIN_M);
  });
});

describe("officer_engineer: Dalia's probe", () => {
  const file = load('officer_engineer');
  it.each(LIVING)('%s: touches nothing of hers but the arm that holds it', (clip) => {
    for (let s = 0; s <= 40; s += 2.5) {
      const at = new Map(file.posedAt(clip, s, (v) => v.figure === 'dalia').map((q) => [q.v, q.p as unknown as Pt]));
      const faces = (keep: (joint: string) => boolean): Face[] =>
        file.tris.filter((t) => t.v[0].figure === 'dalia' && keep(t.v[0].joint)).map((t) => t.v.map((v) => at.get(v)!) as unknown as Face);
      const probe = faces((j) => j === 'dalia_probe');
      const body = faces((j) => j !== 'dalia_probe' && j !== 'dalia_forearm_R');
      expect([probe.length >= 20, body.length > 1000], 'the probe and the body').toEqual([true, true]);
      expect(crossings(probe, body), `${clip} at ${s}/40: triangles of her probe through her`).toBe(0);
    }
  }, 60_000);
});

/** How near Maya's rifle may come to an arm, m: it is measured at 52 mm when built. */
const SLUNG_CLEAR_MIN_M = 0.03;
const CARBINE_TRIS = 380;

describe("officer_infantry: Maya's slung rifle", () => {
  const file = load('officer_infantry');
  const ARM = /^maya_(upperarm|forearm)_/;
  it.each(LIVING)('%s: it touches nothing of hers, and its strap no more than her hair', (clip) => {
    let near = Infinity;
    for (let s = 0; s <= 40; s += 2.5) {
      const at = new Map(file.posedAt(clip, s, (v) => v.figure === 'maya').map((q) => [q.v, q.p as unknown as Pt]));
      const faces = (keep: (v: { joint: string; role: string }) => boolean): Face[] =>
        file.tris.filter((t) => t.v[0].figure === 'maya' && keep(t.v[0])).map((t) => t.v.map((v) => at.get(v)!) as unknown as Face);
      const slung = faces((v) => v.role === 'weapon');
      const body = (but: string): Face[] => faces((v) => v.role !== 'weapon' && v.joint !== 'maya_spine' && v.joint !== but);
      // The carbine is the first 380 triangles, the strap the rest: were they ever swapped, the strap's would fail here.
      const [rifle, strap] = [slung.slice(0, CARBINE_TRIS), slung.slice(CARBINE_TRIS)];
      expect([rifle.length, strap.length > 100, body('').length > 1000], 'the rifle, its strap and the body').toEqual([CARBINE_TRIS, true, true]);
      expect(crossings(rifle, body('')), `${clip} at ${s}/40: triangles of her rifle through her`).toBe(0);
      // Her hair hangs over her shoulders on the neck's bone, and the strap passes under it.
      expect(crossings(strap, body('maya_neck')), `${clip} at ${s}/40: triangles of the strap through her`).toBe(0);
      const arms = faces((v) => ARM.test(v.joint)).flat();
      for (const p of rifle.flat()) for (const q of arms) near = Math.min(near, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    }
    expect(near, `${clip}: her rifle to her nearest arm, m`).toBeGreaterThan(SLUNG_CLEAR_MIN_M);
  }, 60_000);
});

describe.each([
  ['officer_infantry', 'maya', ['L', 'R']],
  ['officer_engineer', 'dalia', ['L']],
] as const)('%s: %s runs with her arms in', (id, p, arms) => {
  const file = load(id);
  it.each(['move', 'moveFire'])('%s: an empty hand swings by her side, not at arm\'s length', (clip) => {
    for (const side of arms) {
      const fore = file.tris.flatMap((t) => t.v).filter((v) => v.joint === `${p}_forearm_${side}`);
      const wrist = [...fore.map((v) => v.rest[1])].sort((a, b) => a - b)[Math.floor(fore.length / 10)];
      const back = Array.from({ length: 41 }, (_, s) => {
        const chest = mean(file.posedAt(clip, s, (v) => v.joint === `${p}_spine`).map((q) => q.p));
        const h = mean(file.posedAt(clip, s, (v) => v.joint === `${p}_forearm_${side}` && v.rest[1] < wrist).map((q) => q.p));
        return chest[0] - h[0];
      });
      expect(Math.max(...back), `${p} ${clip} ${side}: the hand behind her chest, m`).toBeLessThan(0.1);
    }
  });
});
