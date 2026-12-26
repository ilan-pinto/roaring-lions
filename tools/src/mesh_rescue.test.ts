// The Nemala Medic Team (`inf_medic_squad`, GH-707 P2): what the tree-wide gait, hold and ground
// censuses in `mesh_gait.test.ts` cannot see, because it is the only team that carries a casualty.
//
//   - two DIFFERENT bodies (the lead's standing infantry rule, 22 Oct), measured off the bytes;
//   - the folded-stretcher bundle stands `BUNDLE_ABOVE_HELMET` over the helmet, the lever against
//     at_team / demo_squad / breach_team / inf_squad;
//   - every figure carries a weapon on its own bone, SLUNG (behind the back, muzzle up, rigid to the
//     spine) in `carry`, `drag` and `treat`, low-ready in `idle` (the census gates that one);
//   - the litter is scale 0 in every clip but `carry`, and the casualty in every clip but `carry`, `drag`, `roll` and `treat`;
//   - `carry`: each bearer's both hands CLOSE ON the litter's own grip geometry, the men stand inside
//     the lead's +-1.35 m, nothing is under the ground, and a planted foot moves at the unit's own
//     CARRYING speed (`carry` is not a locomotion clip, so the renderer will not rate-match it);
//   - `drag`: a planted foot moves at the unit's DRAGGING speed, each man's near hand is on the casualty's shoulder strap,
//     the casualty comes behind on his back, head first, heels on the ground, no leg passes through him, and the
//     picture stays inside the lead's +-1.35 m;
//   - `treat`: nothing under the ground, both men kneeling; and from the places the renderer gives them beside a man on the
//     ground (`tend.ts`), no foot or knee is in him and the hands are over him.
//
// Every check below that measures a quantity also runs against an input built to fail (a control),
// inside the spec: a litter moved 0.3 m, a clip with the litter left switched on, a foot speed the
// clip was not authored for, med_b given med_a's own body, a weapon in its low-ready `idle`.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { describe, expect, it, vi } from 'vitest';
import { RESCUE_CLIPS } from '../../packages/render/src/three/units/rescue-pose';
import { DRAG_PLACES, DRAG_TILES_S } from '../../packages/render/src/three/units/take-hold';
import { TEND_PLACES, tendPlace } from '../../packages/render/src/three/units/tend';
import { measureFootSkate, measureJointPoses, measureLowestVertex, WINDING_TEST_HOOK } from './mesh_gait';
import { writeTrack } from './meshes/motion/edit';
import { handPoint } from './meshes/motion/hold';
import { apply, invert, qaxis, qmul } from './meshes/motion/math';
import { MOTION_TEAMS } from './meshes/motion/teams';
import { CASUALTY_HIPS_X, ON_HIS_FRONT } from './meshes/motion/casualty';
import { carry as carryPoint, restVertices, Rig, tracksOf } from './meshes/motion/rig';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const FILE = `${REPO}art/meshes/inf_medic_squad.glb`;
const UNIT = JSON.parse(readFileSync(`${REPO}data/units/kdf/inf_medic_squad.json`, 'utf8')) as {
  mobility: { speed_tiles_s: number };
  rescue: { carry_speed_mult: number; drag_speed_mult: number };
  hull: { figures: number };
};
const TILE_M = 3;
const BODY = ['med_a', 'med_b'] as const;
const LITTER = 'med_a_litter';
const CASUALTY = 'med_a_casualty';
const CASUALTY_LOWER = ['trunk', 'rig', 'nape', 'skull', 'arm_L', 'arm_R', 'fore_L', 'fore_R', 'leg_L', 'leg_R', 'calf_L', 'calf_R', 'boot_L', 'boot_R'].map((b) => `${CASUALTY}_${b}`);
/** The clips he is in: in the medics' own frame, and (`roll`, `treat`) in his own on the ground (GH-3152). */
const HOLDS_HIM: readonly string[] = [RESCUE_CLIPS.medicCarry, 'drag', RESCUE_CLIPS.medicRoll, RESCUE_CLIPS.medicTreat];
const DRAG = 'drag';
// Each measurement skins the whole file at every key and midpoint (a second or two); on a busy machine
// that is minutes of CPU, and the default 5 s is a flake, not a gate.
vi.setConfig({ testTimeout: 120_000 });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.readBinary(new Uint8Array(readFileSync(FILE)));
const scratch = mkdtempSync(join(tmpdir(), 'rescue-'));

/** A copy of the file, edited by `edit`, written to a scratch path (the gates read paths). */
async function mutated(name: string, edit: (d: Document) => void): Promise<string> {
  const d = await io.readBinary(new Uint8Array(readFileSync(FILE)));
  edit(d);
  const out = join(scratch, name);
  await io.write(out, d);
  return out;
}

const scaleOf = (path: string, clip: string, at: 'start' | 'end', joint: string): number =>
  measureJointPoses(path, clip, at).find((j) => j.name === joint)!.scale;

describe('inf_medic_squad: the file', () => {
  it('ships the clips the renderer asks for', () => {
    const names = doc.getRoot().listAnimations().map((a) => a.getName()).sort();
    for (const c of ['idle', 'move', 'moveFire', 'fire', 'kneel', 'kneelIn', 'kneelOut', 'pinned', 'down', 'wreck', RESCUE_CLIPS.medicTreat, RESCUE_CLIPS.medicCarry, RESCUE_CLIPS.medicRoll, DRAG]) {
      expect(names, c).toContain(c);
    }
  });

  it('is two figures, as the unit declares, and both are drawn as separate men', () => {
    const extras = doc.getRoot().listScenes()[0].getExtras() as { rl_figures?: { prefix: string; squad: boolean }[] };
    expect(extras.rl_figures?.map((f) => f.prefix)).toEqual([...BODY]);
    expect(extras.rl_figures?.every((f) => f.squad)).toBe(true);
    expect(UNIT.hull.figures).toBe(2);
  });

  it('keeps the motion team entry, the unit JSON and the clip in step', () => {
    const team = MOTION_TEAMS.inf_medic_squad;
    expect(team.speedTiles).toBe(UNIT.mobility.speed_tiles_s);
    expect(team.rescue?.carryMult).toBe(UNIT.rescue.carry_speed_mult);
    expect(team.rescue?.drag.mult).toBe(UNIT.rescue.drag_speed_mult);
  });
});

/** True when every channel of every clip targets a node one of the two men owns (`squad-rig.ts`'s `ownsTrack`),
 *  which is what lets the renderer split the clips per figure: ONE shared track (a `prop`) makes
 *  `splitClips` return null and the team falls back to one player, the men no longer walking their own
 *  paths. The litter rides `med_a_litter` for exactly this reason. */
function everyTrackIsOwned(d: Document): { ok: boolean; stray: string[] } {
  const stray = new Set<string>();
  for (const anim of d.getRoot().listAnimations()) {
    for (const c of anim.listChannels()) {
      const name = c.getTargetNode()?.getName() ?? '';
      if (!BODY.some((p) => name.startsWith(`${p}_`) || name.startsWith(`${p}k_`) || name.startsWith(`${p}w_`))) stray.add(`${anim.getName()}:${name}`);
    }
  }
  return { ok: stray.size === 0, stray: [...stray] };
}

describe('inf_medic_squad: the per-figure split of the clips', () => {
  it('every track of every clip belongs to one of the two men, the litter included', () => {
    const r = everyTrackIsOwned(doc);
    expect(r.stray, 'tracks that belong to no figure').toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('control: a shared `prop` bone keyed in a clip is read as a stray track', async () => {
    const d = await io.readBinary(new Uint8Array(readFileSync(FILE)));
    const rig = new Rig(d);
    const idle = d.getRoot().listAnimations().find((a) => a.getName() === 'idle')!;
    const prop = d.createNode('prop');
    rig.node('med_a_root').getParentNode()?.addChild(prop);
    writeTrack(d, idle, prop, 'scale', [0, 1], [1, 1, 1, 1, 1, 1]);
    const r = everyTrackIsOwned(d);
    expect(r.ok).toBe(false);
    expect(r.stray).toEqual(['idle:prop']);
  });
});

describe('inf_medic_squad: two different bodies', () => {
  const rig0 = new Rig(doc);
  const verts = restVertices(rig0);
  type Vert = (typeof verts)[number];
  /** Height of a body (head, helmet and boots: the textured roles), and the width of its trunk: twice
   *  the 80th percentile of the textured vertices' distance from his own spine, over the chest band
   *  (a percentile, not the extreme: a sleeve's stray triangle is not his chest). */
  function body(vs: readonly Vert[], prefix: string): { height: number; trunk: number } {
    const mine = vs.filter((v) => v.joint.getName().startsWith(`${prefix}_`) && !/death/.test(v.joint.getName()));
    const worn = mine.filter((v) => v.role === 'uniform' || v.role === 'face' || v.role === 'boot');
    const cz = rig0.restWorld.get(rig0.node(`${prefix}_spine`))!.t[2];
    const trunk = worn
      .filter((v) => v.joint.getName() === `${prefix}_spine` && v.p[1] > 1.0 && v.p[1] < 1.3)
      .map((v) => Math.abs(v.p[2] - cz))
      .sort((x, y) => x - y);
    return { height: Math.max(...worn.map((v) => v.p[1])), trunk: 2 * trunk[Math.floor(0.8 * (trunk.length - 1))] };
  }
  /** The lead's rule, as the conditions it breaks: med_a taller by > 5 cm, med_b wider by > 10 %,
   *  both inside 1.7-1.9 m. Empty when the two bodies differ as they must. */
  function bodyRuleBreaks(vs: readonly Vert[]): string[] {
    const a = body(vs, 'med_a');
    const b = body(vs, 'med_b');
    console.log(`medic bodies: med_a ${a.height.toFixed(3)} m, trunk ${a.trunk.toFixed(3)} m; med_b ${b.height.toFixed(3)} m, trunk ${b.trunk.toFixed(3)} m`);
    const out: string[] = [];
    if (!(a.height - b.height > 0.05)) out.push('not taller');
    if (!(b.trunk / a.trunk > 1.1)) out.push('not wider');
    if (!(Math.max(a.height, b.height) < 1.9)) out.push('too tall');
    if (!(Math.min(a.height, b.height) > 1.7)) out.push('too short');
    return out;
  }

  it('one is taller by at least 5 cm and the other wider through the trunk by at least 10 %', () => {
    expect(bodyRuleBreaks(verts)).toEqual([]);
  });

  it('control: med_b given med_a\'s own body (in memory) is read as neither taller nor wider', () => {
    // Every med_b vertex replaced by med_a's, re-bound to med_b's same-named joint and moved by the
    // two spines' rest offset: one body twice over, which the rule must refuse on both counts.
    const sa = rig0.restWorld.get(rig0.node('med_a_spine'))!.t;
    const sb = rig0.restWorld.get(rig0.node('med_b_spine'))!.t;
    // (med_a's litter has no med_b twin, and is not part of a body: it is left out.)
    const names = new Set(doc.getRoot().listNodes().map((n) => n.getName()));
    const twin = verts
      .filter((v) => v.joint.getName().startsWith('med_a_') && names.has(v.joint.getName().replace(/^med_a_/, 'med_b_')))
      .map((v) => ({
        ...v,
        joint: rig0.node(v.joint.getName().replace(/^med_a_/, 'med_b_')),
        p: [v.p[0] + sb[0] - sa[0], v.p[1], v.p[2] + sb[2] - sa[2]] as typeof v.p,
      }));
    const same = [...verts.filter((v) => !v.joint.getName().startsWith('med_b_')), ...twin];
    const breaks = bodyRuleBreaks(same);
    expect(breaks).toContain('not taller');
    expect(breaks).toContain('not wider');
  });
});

describe('inf_medic_squad: the folded stretcher and the carbine, on each man', () => {
  const verts = restVertices(new Rig(doc));
  for (const p of BODY) {
    it(`${p}: the bundle's top stands 0.25-0.35 m above his helmet`, () => {
      const head = Math.max(...verts.filter((v) => v.joint.getName() === `${p}_head` && (v.role === 'uniform' || v.role === 'face')).map((v) => v.p[1]));
      const bundle = Math.max(
        ...verts.filter((v) => v.joint.getName() === `${p}_spine` && (v.role === 'wood' || v.role === 'metal')).map((v) => v.p[1])
      );
      console.log(`${p}: helmet ${head.toFixed(3)} m, bundle ${bundle.toFixed(3)} m, over ${(bundle - head).toFixed(3)} m`);
      expect(bundle - head).toBeGreaterThan(0.25);
      expect(bundle - head).toBeLessThan(0.35);
    });

    it(`${p}: carries a carbine on his own weapon bone`, () => {
      const w = verts.filter((v) => v.joint.getName() === `${p}_weapon` && v.role === 'weapon');
      expect(w.length, `${p}: weapon vertices`).toBeGreaterThan(60);
    });
  }
});

describe('inf_medic_squad: the litter is scale 0 everywhere but `carry`', () => {
  const clips = doc.getRoot().listAnimations().map((a) => a.getName());
  for (const clip of clips) {
    const want = clip === RESCUE_CLIPS.medicCarry ? 1 : 0;
    it(`${clip}: litter scale ${want}`, () => {
      for (const at of ['start', 'end'] as const) {
        const s = scaleOf(FILE, clip, at, LITTER);
        expect(want === 1 ? s : Math.abs(s), `${clip} ${at}`).toBeCloseTo(want === 1 ? 1 : 0, 6);
      }
    });
  }

  it('control: a clip that keys the litter on is read as on', async () => {
    const path = await mutated('litter-on.glb', (d) => {
      const idle = d.getRoot().listAnimations().find((a) => a.getName() === 'idle')!;
      const rig = new Rig(d);
      writeTrack(d, idle, rig.node(LITTER), 'scale', [0, 1], [1, 1, 1, 1, 1, 1]);
    });
    expect(scaleOf(path, 'idle', 'start', LITTER)).toBeCloseTo(1, 6);
  });
});

describe('inf_medic_squad: the casualty is scale 0 everywhere but `carry`, `drag`, `roll` and `treat`', () => {
  const clips = doc.getRoot().listAnimations().map((a) => a.getName());
  for (const clip of clips) {
    const want = HOLDS_HIM.includes(clip) ? 1 : 0;
    it(`${clip}: casualty scale ${want}, whole`, () => {
      for (const at of ['start', 'end'] as const) {
        // `measureJointPoses` reads world scale: the rest of him goes with his hips
        for (const joint of [CASUALTY, ...CASUALTY_LOWER]) expect(Math.abs(scaleOf(FILE, clip, at, joint)), `${clip} ${at} ${joint}`).toBeCloseTo(want, 6);
      }
    });
  }

  it('control: his trunk left at the 0 the exporter writes under a hidden parent are read as missing', async () => {
    const path = await mutated('no-legs.glb', (d) => {
      const drag = d.getRoot().listAnimations().find((a) => a.getName() === DRAG)!;
      writeTrack(d, drag, new Rig(d).node(CASUALTY_LOWER[0]), 'scale', [0, 0.5], [0, 0, 0, 0, 0, 0]);
    });
    expect(scaleOf(path, DRAG, 'start', CASUALTY)).toBeCloseTo(1, 6);
    expect(scaleOf(path, DRAG, 'start', CASUALTY_LOWER[0])).toBeCloseTo(0, 6);
  });

  it('nothing but the litter rides the litter: its bone holds metal and wood, and none of his uniform, kit, face or boots', () => {
    const roles = new Set(restVertices(new Rig(doc)).filter((v) => v.joint.getName() === LITTER).map((v) => v.role));
    expect([...roles].sort()).toEqual(['metal', 'wood']);
  });
});

describe('inf_medic_squad: carry', () => {
  const carrySpeedMs = UNIT.mobility.speed_tiles_s * UNIT.rescue.carry_speed_mult * TILE_M;

  /** The worst distance, over the clip, from a bearer's hand to the AXIS of a grip of the litter's own
   *  geometry at ITS end. A grip is a wood tube: the file holds its two end rings, so the axis is the
   *  segment between the rings' centres (the distance to a ring vertex would read 0.1 m for a hand
   *  that is on it). */
  function worstGripGap(d: Document, clip: string): number {
    const rig = new Rig(d);
    const verts = restVertices(rig);
    const litter = rig.node(LITTER);
    const anim = d.getRoot().listAnimations().find((a) => a.getName() === clip)!;
    const tracks = tracksOf(anim);
    const ends = verts.filter((v) => v.joint === litter && v.role === 'wood' && Math.abs(v.p[0]) > 0.8);
    expect(ends.length, 'grip vertices on the litter').toBeGreaterThan(50);
    const mid = (pts: number[][]) => [0, 1, 2].map((k) => pts.reduce((s2, q) => s2 + q[k], 0) / pts.length);
    // the four grips: one per (end, pole), told apart by the sign of rest x and z about the litter's centre
    const centre = rig.restWorld.get(litter)!.t;
    const grips = new Map<string, { p: number[]; end: number }[]>();
    for (const v of ends) {
      const key = `${Math.sign(v.p[0] - centre[0])}:${Math.sign(v.p[2] - centre[2])}`;
      if (!grips.has(key)) grips.set(key, []);
      grips.get(key)!.push({ p: v.p, end: Math.sign(v.p[0] - centre[0]) });
    }
    expect(grips.size, 'four grips').toBe(4);
    const axisOf = (pts: { p: number[] }[]): [number[], number[]] => {
      const xs = pts.map((q) => q.p[0]).sort((a, b) => a - b);
      const cut = xs[Math.floor(xs.length / 2)];
      return [mid(pts.filter((q) => q.p[0] < cut).map((q) => q.p)), mid(pts.filter((q) => q.p[0] >= cut).map((q) => q.p))];
    };
    const segs = [...grips].map(([key, pts]) => ({ end: pts[0].end, axis: axisOf(pts), key }));
    let worst = 0;
    for (let k = 0; k <= 16; k++) {
      const t = (k / 16) * [...tracks.values()][0].times.at(-1)!;
      const w = rig.worlds(rig.sample(tracks, t));
      const to = (p: number[]) => carryPoint(rig, w, litter, p as [number, number, number]);
      for (const p of BODY) {
        const root = w(rig.node(`${p}_root`)).t;
        for (const side of ['L', 'R'] as const) {
          const fore = rig.node(`${p}_forearm_${side}`);
          const hand = carryPoint(rig, w, fore, handPoint(rig, verts, fore));
          const near = Math.min(
            ...segs
              .filter((g) => g.end === Math.sign(root[0]))
              .map((g) => {
                const a = to(g.axis[0]);
                const b = to(g.axis[1]);
                const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
                const u = Math.max(0, Math.min(1, ((hand[0] - a[0]) * ab[0] + (hand[1] - a[1]) * ab[1] + (hand[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
                return Math.hypot(a[0] + u * ab[0] - hand[0], a[1] + u * ab[1] - hand[1], a[2] + u * ab[2] - hand[2]);
              })
          );
          worst = Math.max(worst, near);
        }
      }
    }
    return worst;
  }

  it('both hands of both bearers close on the grips at their own end (within 4 cm of the grip axis; the grip is 3 cm in radius)', () => {
    const gap = worstGripGap(doc, RESCUE_CLIPS.medicCarry);
    console.log(`carry: worst hand-to-grip-axis distance ${gap.toFixed(3)} m`);
    expect(gap).toBeLessThan(0.04);
  });

  it('control: a litter moved 0.3 m sideways is read as a miss', async () => {
    const d = await io.readBinary(new Uint8Array(readFileSync(FILE)));
    const rig = new Rig(d);
    const anim = d.getRoot().listAnimations().find((a) => a.getName() === 'carry')!;
    const tr = tracksOf(anim).get(`${LITTER}.translation`)!;
    const moved = Array.from(tr.values).map((v, i) => (i % 3 === 2 ? v + 0.3 : v));
    writeTrack(d, anim, rig.node(LITTER), 'translation', Array.from(tr.times), moved);
    expect(worstGripGap(d, 'carry')).toBeGreaterThan(0.25);
  });

  /** The lead's carrying footprint, as the conditions it breaks: in `carry` each bearer's root
   *  stands between 1.2 and 1.35 m off the litter's centre line, and at rest (`idle`) inside 1.2 m. */
  function spacingBreaks(path: string): string[] {
    const poses = measureJointPoses(path, 'carry', 'start');
    const xs = BODY.map((p) => poses.find((j) => j.name === `${p}_root`)!.translation[0]).sort((a, b) => a - b);
    console.log(`carry: bearers at x ${xs.map((x) => x.toFixed(3)).join(', ')}`);
    const out: string[] = [];
    if (!(xs[0] > -1.35)) out.push('rear bearer outside 1.35 m');
    if (!(xs[0] < -1.2)) out.push('rear bearer inside 1.2 m');
    if (!(xs[1] < 1.35)) out.push('front bearer outside 1.35 m');
    if (!(xs[1] > 1.2)) out.push('front bearer inside 1.2 m');
    const rest = measureJointPoses(path, 'idle', 'start');
    for (const p of BODY) {
      if (!(Math.abs(rest.find((j) => j.name === `${p}_root`)!.translation[0]) < 1.2)) out.push(`${p} at rest outside 1.2 m`);
    }
    return out;
  }

  it('the bearers stand inside the lead\'s +-1.35 m, past the +-1.2 m rest footprint', () => {
    expect(spacingBreaks(FILE)).toEqual([]);
  });

  it('control: bearers 0.1 m further apart are read as outside the allowance', async () => {
    const path = await mutated('apart.glb', (d) => {
      const rig = new Rig(d);
      const anim = d.getRoot().listAnimations().find((x) => x.getName() === 'carry')!;
      for (const [p, dx] of [['med_a', -0.1], ['med_b', 0.1]] as const) {
        const tr = tracksOf(anim).get(`${p}_root.translation`)!;
        writeTrack(d, anim, rig.node(`${p}_root`), 'translation', Array.from(tr.times), Array.from(tr.values).map((v, i) => (i % 3 === 0 ? v + dx : v)));
      }
    });
    const breaks = spacingBreaks(path);
    expect(breaks).toContain('rear bearer outside 1.35 m');
    expect(breaks).toContain('front bearer outside 1.35 m');
  });

  it('a planted foot moves at the unit\'s own carrying speed, not at its walking speed', () => {
    for (const f of measureFootSkate(FILE, 'carry', carrySpeedMs, 1)) {
      expect(f.samples, `${f.figure}: contact samples`).toBeGreaterThan(10);
      expect(f.skate, `${f.figure}: skate at ${carrySpeedMs.toFixed(3)} m/s`).toBeLessThan(0.25);
    }
  });

  it('control: the same clip judged at a speed it was not authored for reads as skating', () => {
    for (const f of measureFootSkate(FILE, 'carry', 4.0, 1)) expect(f.skate, f.figure).toBeGreaterThan(0.25);
  });

  it('nothing is under the ground, and no man floats more than in `move`', () => {
    const moveFloat = new Map(measureLowestVertex(FILE, 'move').map((f) => [f.root, f.floatM] as const));
    const read = measureLowestVertex(FILE, 'carry').filter((f) => f.root.endsWith('_root'));
    expect(read.map((f) => f.root).sort()).toEqual(['med_a_root', 'med_b_root']);
    for (const f of read) {
      expect(f.lowestM, `${f.root}: lowest`).toBeGreaterThanOrEqual(-1e-6);
      // The stride's own aerial moment, the same as `move`'s (0.038-0.040 m on both men): carry is
      // `move`'s legs re-timed, so it may not float more than they do.
      expect(f.floatM, `${f.root}: float`).toBeLessThan(moveFloat.get(f.root)! + 0.005);
    }
  });

  it('control: a root dropped 5 cm is read as under the ground', async () => {
    const path = await mutated('sunk.glb', (d) => {
      const rig = new Rig(d);
      const anim = d.getRoot().listAnimations().find((a) => a.getName() === 'carry')!;
      const tr = tracksOf(anim).get('med_a_root.translation')!;
      writeTrack(d, anim, rig.node('med_a_root'), 'translation', Array.from(tr.times), Array.from(tr.values).map((v, i) => (i % 3 === 1 ? v - 0.05 : v)));
    });
    const read = measureLowestVertex(path, 'carry').find((f) => f.root === 'med_a_root')!;
    expect(read.lowestM).toBeLessThan(-0.02);
  });
});

describe('inf_medic_squad: drag', () => {
  const dragSpeedMs = UNIT.mobility.speed_tiles_s * UNIT.rescue.drag_speed_mult * TILE_M;
  /** Which hand each man has on the casualty: the one nearer him (rig.py calls a man's anatomical right, +z, `_L`). */
  const PULLS = [['med_a', 'R'], ['med_b', 'L']] as const;

  interface Frame { readonly joint: (name: string) => number[]; readonly at: (joint: string, role?: string) => number[][]; readonly hand: (p: string, side: 'L' | 'R') => number[]; readonly tris: (joint: RegExp, role?: string) => Float64Array }
  /** `n` moments of the clip: the drawn vertices and triangles by joint, and a man's hand. */
  function frames(d: Document, n: number): Frame[] {
    const rig = new Rig(d);
    const verts = restVertices(rig);
    const tracks = tracksOf(d.getRoot().listAnimations().find((a) => a.getName() === DRAG)!);
    const end = [...tracks.values()][0].times.at(-1)!;
    const soup: { joint: string; v: (typeof verts)[number][] }[] = [];
    let base = 0;
    for (const node of rig.skinNode) {
      for (const prim of node.getMesh()!.listPrimitives()) {
        const ix = prim.getIndices()!.getArray()!;
        for (let i = 0; i < ix.length; i += 3) {
          const v = [0, 1, 2].map((c) => verts[base + ix[i + c]]);
          if (v.every((x) => x.joint === v[0].joint)) soup.push({ joint: v[0].joint.getName(), v });
        }
        base += prim.getAttribute('POSITION')!.getCount();
      }
    }
    expect(base, 'restVertices walks the meshes in this order').toBe(verts.length);
    return Array.from({ length: n }, (_, i) => {
      const w = rig.worlds(rig.sample(tracks, (i / n) * end));
      return {
        joint: (name) => [...w(rig.node(name)).t],
        at: (joint, role) => verts.filter((v) => v.joint.getName() === joint && (role === undefined || v.role === role)).map((v) => carryPoint(rig, w, v.joint, v.p)),
        hand: (p, side) => carryPoint(rig, w, rig.node(`${p}_forearm_${side}`), handPoint(rig, verts, rig.node(`${p}_forearm_${side}`))),
        tris: (joint, role) => Float64Array.from(soup.filter((t) => joint.test(t.joint) && (role === undefined || t.v[0].role === role)).flatMap((t) => t.v.flatMap((v) => carryPoint(rig, w, v.joint, v.p)))),
      };
    });
  }
  /** The share of the skin of his face that looks up, less the share that looks down: -1 to 1. */
  const looksUp = (t: Float64Array) => {
    let up = 0;
    let all = 0;
    for (let i = 0; i < t.length; i += 9) {
      const [ax, ay, az, bx, by, bz] = [3, 4, 5, 6, 7, 8].map((k) => t[i + k] - t[i + (k % 3)]);
      const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      up += n[1];
      all += Math.hypot(...n);
    }
    return up / all;
  };
  const mean = (ps: number[][]) => [0, 1, 2].map((k) => ps.reduce((a, q) => a + q[k], 0) / ps.length);
  const range = (ps: number[][], k: number) => [Math.min(...ps.map((p) => p[k])), Math.max(...ps.map((p) => p[k]))];

  /** A copy with one node's `drag` translation moved by `by`. */
  const shifted = async (nodes: readonly string[], by: readonly [number, number, number]): Promise<Document> => {
    const d = await io.readBinary(new Uint8Array(readFileSync(FILE)));
    const rig = new Rig(d);
    const anim = d.getRoot().listAnimations().find((a) => a.getName() === DRAG)!;
    for (const n of nodes) {
      const tr = tracksOf(anim).get(`${n}.translation`)!;
      writeTrack(d, anim, rig.node(n), 'translation', Array.from(tr.times), Array.from(tr.values).map((v, i) => v + by[i % 3]));
    }
    return d;
  };
  const saved = async (d: Document, name: string): Promise<string> => {
    const out = join(scratch, name);
    await io.write(out, d);
    return out;
  };

  it('a planted foot moves at the unit\'s dragging speed (1.425 m/s)', () => {
    expect(dragSpeedMs).toBeCloseTo(1.425, 6);
    for (const f of measureFootSkate(FILE, DRAG, dragSpeedMs, 1)) {
      expect(f.samples, `${f.figure}: contact samples`).toBeGreaterThan(10);
      expect(f.skate, `${f.figure}: skate at ${dragSpeedMs.toFixed(3)} m/s`).toBeLessThan(0.1);
    }
  });

  it('the renderer\'s take-hold knows the clip: its speed, and where each medic walks in it', () => {
    expect(DRAG_TILES_S * TILE_M).toBeCloseTo(dragSpeedMs, 6);
    MOTION_TEAMS.inf_medic_squad.rescue!.drag.men.forEach((m, k) => {
      expect(m.prefix).toBe(['med_a', 'med_b'][k]);
      expect([DRAG_PLACES[k].x, DRAG_PLACES[k].z]).toEqual([m.x, m.z]);
    });
  });

  it('control: the same clip judged at the carrying speed, or walked the other way, reads as skating', () => {
    for (const f of measureFootSkate(FILE, DRAG, UNIT.mobility.speed_tiles_s * UNIT.rescue.carry_speed_mult * TILE_M, 1)) expect(f.skate, f.figure).toBeGreaterThan(0.25);
    for (const f of measureFootSkate(FILE, DRAG, -dragSpeedMs, 1)) expect(Math.abs(f.skate), `${f.figure} backwards`).toBeGreaterThan(0.25);
  });

  /** The worst distance, over the clip, from a man's near hand to the casualty's shoulder: the top of his trunk on that man's
   *  side. Read off the drawn vertices alone (the clip's own strap point is not asked). */
  function worstHold(d: Document): number {
    let worst = 0;
    for (const f of frames(d, 16)) {
      const trunk = f.at(`${CASUALTY}_trunk`, 'uniform');
      for (const [p, side] of PULLS) {
        const h = f.hand(p, side);
        worst = Math.max(worst, Math.min(...trunk.map((q) => Math.hypot(q[0] - h[0], q[1] - h[1], q[2] - h[2]))));
      }
    }
    return worst;
  }

  it('each man\'s near hand is on the casualty (within 8 cm of a vertex of his shoulder) in every frame', () => {
    const gap = worstHold(doc);
    console.log(`drag: worst hand-to-shoulder-vertex distance ${gap.toFixed(3)} m`);
    expect(gap).toBeLessThan(0.08);
  });

  it('control: a casualty left 0.3 m behind is read as let go', async () => {
    expect(worstHold(await shifted([CASUALTY], [-0.3, 0, 0]))).toBeGreaterThan(0.12);
  });

  /** Over the clip: how near the two pulling arms come to each other, and how far onto his own side of the casualty the hand of each
   *  man stays, metres (negative: he has reached across him). */
  function pullingArms(d: Document): { apart: number; own: number } {
    let [apart, own] = [Infinity, Infinity];
    for (const f of frames(d, 12)) {
      const [a, b] = PULLS.map(([p, side]) => f.at(`${p}_forearm_${side}`));
      for (const q of a) for (const r of b) apart = Math.min(apart, Math.hypot(q[0] - r[0], q[1] - r[1], q[2] - r[2]));
      for (const [p, side] of PULLS) own = Math.min(own, f.hand(p, side)[2] * (p === 'med_a' ? 1 : -1));
    }
    return { apart, own };
  }

  it('each pulls by the shoulder on his own side: their arms do not cross over his neck', () => {
    const { apart, own } = pullingArms(doc);
    console.log(`drag: the pulling arms ${apart.toFixed(3)} m apart at least, each hand ${own.toFixed(3)} m to its own side`);
    expect(apart).toBeGreaterThan(0.15);
    expect(own).toBeGreaterThan(0.08);
  });

  it('control: a man half a metre over to the other side reaches across him', async () => {
    const { own } = pullingArms(await shifted(['med_a_root'], [0, 0, -0.5]));
    expect(own).toBeLessThan(0);
  });

  /** How he comes along, as the conditions broken: head first (toward +x), on his back (his face looks up), his shoulders up, his
   *  heels trailing on the ground. */
  function lieBreaks(d: Document): string[] {
    const out = new Set<string>();
    for (const f of frames(d, 8)) {
      const face = mean(f.at(`${CASUALTY}_skull`, 'face'));
      const boots = BOOTS.flatMap((b) => f.at(b, 'boot'));
      if (!(face[0] > range(boots, 0)[1] + 1)) out.add('not head first');
      if (!(looksUp(f.tris(new RegExp(`^${CASUALTY}_skull$`), 'face')) > 0.3)) out.add('not on his back');
      if (!(face[1] > 0.45)) out.add('head on the ground');
      if (!(range(boots, 1)[0] < 0.01)) out.add('heels off the ground');
      if (!(range(boots, 1)[0] >= 0)) out.add('heels under the ground');
    }
    return [...out];
  }

  const BOOTS = [`${CASUALTY}_boot_L`, `${CASUALTY}_boot_R`];

  it('he comes behind them on his back, head first, shoulders up and heels on the ground', () => {
    expect(lieBreaks(doc)).toEqual([]);
  });

  it('control: the way he lies on the stretcher, and face down, are not that', async () => {
    const d = await io.readBinary(new Uint8Array(readFileSync(FILE)));
    const rig = new Rig(d);
    const anim = d.getRoot().listAnimations().find((a) => a.getName() === DRAG)!;
    for (const n of [CASUALTY, ...CASUALTY_LOWER]) {
      const at = rig.rest.get(rig.node(n))!;
      writeTrack(d, anim, rig.node(n), 'translation', [0, 0.5], [...at.t, ...at.t]);
      writeTrack(d, anim, rig.node(n), 'rotation', [0, 0.5], [...at.r, ...at.r]);
    }
    expect(lieBreaks(d).sort()).toEqual(['heels off the ground']);
    const hips = rig.rest.get(rig.node(CASUALTY))!.r;
    writeTrack(d, anim, rig.node(CASUALTY), 'rotation', [0, 0.5], [...qmul(qaxis([1, 0, 0], Math.PI), hips), ...qmul(qaxis([1, 0, 0], Math.PI), hips)]);
    expect(lieBreaks(d)).toContain('not on his back');
  });

  /** The most vertices, in any of 12 moments, that a man's legs have inside the casualty or he inside them. (A hand has to be.) */
  function legsInCasualty(d: Document): number {
    let worst = 0;
    const inside = (points: number[][], tris: Float64Array) => {
      const soup = WINDING_TEST_HOOK.buildTriChunks(tris);
      return points.filter((p) => WINDING_TEST_HOOK.windingInside(p[0], p[1], p[2], soup)).length;
    };
    for (const f of frames(d, 12)) {
      let n = 0;
      const his = [CASUALTY, ...CASUALTY_LOWER];
      for (const p of BODY) {
        for (const leg of ['thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']) {
          for (const c of his) n += inside(f.at(`${p}_${leg}`), f.tris(new RegExp(`^${c}$`))) + inside(f.at(c), f.tris(new RegExp(`^${p}_${leg}$`)));
        }
      }
      worst = Math.max(worst, n);
    }
    return worst;
  }

  it('no leg passes through him', () => {
    expect(legsInCasualty(doc)).toBe(0);
  });

  it('control: the men 0.2 m closer in walk through him', async () => {
    const d = await shifted(['med_a_root'], [0, 0, -0.2]);
    expect(legsInCasualty(d)).toBeGreaterThan(5);
  });

  it('nothing is under the ground, no man floats more than in `move`, and all of it is inside +-1.35 m', async () => {
    const moveFloat = new Map(measureLowestVertex(FILE, 'move').map((f) => [f.root, f.floatM] as const));
    const read = measureLowestVertex(FILE, DRAG);
    expect(read.map((f) => f.root).sort()).toEqual([CASUALTY, 'med_a_root', 'med_b_root']);
    for (const f of read) {
      expect(f.lowestM, `${f.root}: lowest`).toBeGreaterThanOrEqual(0);
      expect(f.floatM, `${f.root}: float`).toBeLessThan(f.root === CASUALTY ? 0.005 : moveFloat.get(f.root)! + 0.005);
    }
    const reach = (d: Document) => {
      const all = frames(d, 8).flatMap((f) => [...BODY.flatMap((p) => ['spine', 'head', 'weapon', 'foot_L', 'foot_R', 'forearm_L', 'forearm_R'].flatMap((j) => f.at(`${p}_${j}`))), ...[CASUALTY, ...CASUALTY_LOWER].flatMap((c) => f.at(c))]);
      return Math.max(...range(all, 0).map(Math.abs));
    };
    console.log(`drag: reaches ${reach(doc).toFixed(3)} m from the team's middle`);
    expect(reach(doc)).toBeLessThan(1.35);
    // controls: the casualty 5 cm down, and the whole picture 0.4 m forward
    const sunk = measureLowestVertex(await saved(await shifted([CASUALTY], [0, -0.05, 0]), 'drag-sunk.glb'), DRAG);
    expect(sunk.find((f) => f.root === CASUALTY)!.lowestM).toBeLessThan(-0.02);
    expect(reach(await shifted(['med_a_root', 'med_b_root', CASUALTY], [0.4, 0, 0]))).toBeGreaterThan(1.35);
  });
});

describe('inf_medic_squad: the carbine is slung in carry, drag and treat, ready in idle', () => {
  const rig = new Rig(doc);
  const verts = restVertices(rig);

  /** The weapon of `p` at `t`, read as if he stood straight (his spine where it is at rest, however he bends): its centroid, and its
   *  elevation above level (degrees). */
  function weaponAt(d: Document, clip: string, p: string, t: number): { c: number[]; elev: number; behind: number } {
    const r = new Rig(d);
    const v = restVertices(r).filter((x) => x.joint.getName() === `${p}_weapon` && x.role === 'weapon');
    const anim = d.getRoot().listAnimations().find((a) => a.getName() === clip)!;
    const tracks = tracksOf(anim);
    const w = r.worlds(r.sample(tracks, t));
    const node = r.node(`${p}_spine`);
    const pts = v.map((x) => apply(r.restWorld.get(node)!, apply(invert(w(node)), carryPoint(r, w, x.joint, x.p))));
    const sorted = [...pts].sort((a, b) => a[1] - b[1]);
    const n = Math.max(4, Math.floor(sorted.length / 5));
    const mean = (xs: number[][]) => [0, 1, 2].map((k) => xs.reduce((s, q) => s + q[k], 0) / xs.length);
    const lo = mean(sorted.slice(0, n));
    const hi = mean(sorted.slice(-n));
    const len = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const spine = r.restWorld.get(node)!.t;
    const c = mean(pts);
    // the line's steepness (0 = level, 90 = upright), not which end is the muzzle
    return { c, elev: (Math.asin(Math.abs(hi[1] - lo[1]) / len) * 180) / Math.PI, behind: spine[0] - c[0] };
  }

  for (const clip of [RESCUE_CLIPS.medicCarry, RESCUE_CLIPS.medicTreat]) {
    for (const p of BODY) {
      it(`${clip} ${p}: slung -- the carbine upright on his back (> 55 deg), behind the spine (> 0.25 m), the same pose all clip long`, () => {
        const reads = [0, 0.25, 0.5, 0.75].map((f) => {
          const dur = tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === clip)!).get(`${p}_spine.rotation`)!.times.at(-1)!;
          return weaponAt(doc, clip, p, f * dur);
        });
        for (const r of reads) {
          expect(r.elev, `${clip} ${p}: elevation`).toBeGreaterThan(55);
          expect(r.behind, `${clip} ${p}: behind the spine`).toBeGreaterThan(0.25);
        }
        // Rigid to the spine: its elevation moves only as the torso does (it leans on the kneel).
        expect(Math.max(...reads.map((r) => r.elev)) - Math.min(...reads.map((r) => r.elev)), `${clip} ${p}: steepness swing`).toBeLessThan(25);
      });
    }
  }

  /** The carbine's middle in the frame of his own spine: the same place on his back however he bends. */
  const onBack = (clip: string, p: string, frac: number): number[] => {
    const tracks = tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === clip)!);
    const w = rig.worlds(rig.sample(tracks, frac * [...tracks.values()][0].times.at(-1)!));
    const pts = verts.filter((x) => x.joint.getName() === `${p}_weapon` && x.role === 'weapon').map((x) => carryPoint(rig, w, x.joint, x.p));
    return apply(invert(w(rig.node(`${p}_spine`))), [0, 1, 2].map((k) => pts.reduce((a, q) => a + q[k], 0) / pts.length) as [number, number, number]);
  };
  it('drag: slung at the very place on his back it has in `treat` (a man bent 44 degrees has no "behind him" to read)', () => {
    const off = (clip: string, p: string, frac: number) => Math.hypot(...onBack(clip, p, frac).map((c, k) => c - onBack(RESCUE_CLIPS.medicTreat, p, 0)[k]));
    for (const p of BODY) {
      for (const frac of [0, 0.25, 0.5, 0.75]) expect(off(DRAG, p, frac), `${p} at ${frac}`).toBeLessThan(0.001);
      expect(off('idle', p, 0), `control: ${p}, the low ready`).toBeGreaterThan(0.25);
    }
  });

  it('control: the same reading on `idle` (the hold\'s low ready) is not a sling', () => {
    for (const p of BODY) {
      const r = weaponAt(doc, 'idle', p, 0);
      expect(r.elev, `${p}: idle steepness`).toBeLessThan(45);
      expect(r.behind, `${p}: idle, in front of the spine`).toBeLessThan(0.25);
    }
    expect(verts.length).toBeGreaterThan(1000);
    void rig;
  });
});

describe('inf_medic_squad: treat', () => {
  it('both men kneel over the casualty: nothing under the ground, nothing floating', () => {
    const read = measureLowestVertex(FILE, RESCUE_CLIPS.medicTreat).filter((f) => f.root.endsWith('_root'));
    expect(read.map((f) => f.root).sort()).toEqual(['med_a_root', 'med_b_root']);
    for (const f of read) {
      expect(f.lowestM, `${f.root}: lowest`).toBeGreaterThanOrEqual(0);
      expect(f.floatM, `${f.root}: float`).toBeLessThan(0.01);
    }
  });

  it('they are lower than they stand: the hips of a kneeling man are well under a standing man\'s', () => {
    const hip = (clip: string, p: string) => measureJointPoses(FILE, clip, 'start').find((j) => j.name === `${p}_pelvis`)!.translation[1];
    for (const p of BODY) {
      expect(hip(RESCUE_CLIPS.medicTreat, p), `${p}: treat hips`).toBeLessThan(0.75 * hip('idle', p));
    }
  });
});

const sarim = await io.readBinary(new Uint8Array(readFileSync(`${REPO}art/meshes/sarim_rifles.glb`)));

describe('sarim_rifles: the rifle sling is not the hand (GH-2690, `MotionTeam.sling`)', () => {
  // The motion pass reads the hand off the forearm's own vertices. The sling was bound to `forearm_R` with the rifle until the pass
  // moved it to the weapon bone; left in the reading it pulled the right arm up to 32.7 mm. `handPoint(…, ignoreSling)` keeps it out,
  // and only a team that says so (`kit.py`'s gloves are `webbing` on the forearm and ARE the hand).
  const rig = new Rig(sarim);
  const verts = restVertices(rig);
  const fore = rig.node('sar0_forearm_R');
  const weapon = rig.node('sar0_weapon');
  const slung = verts.filter((v) => v.role === 'webbing' && v.joint === weapon);
  // the file as the importer made it: the sling's vertices on the forearm
  const onForearm = verts.map((v) => (v.role === 'webbing' && v.joint === weapon ? { ...v, joint: fore } : v));
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it('finds the sling on the weapon bone', () => {
    expect(slung.length, 'sling vertices on sar0_weapon').toBeGreaterThan(100);
    expect(MOTION_TEAMS.sarim_rifles.sling, 'the team says it carries a sling').toBe(true);
  });
  it('the hand is where it is without the sling, whichever bone the sling is on', () => {
    const clean = handPoint(rig, verts, fore, true);
    expect(dist(handPoint(rig, onForearm, fore, true), clean)).toBeLessThan(1e-9);
  });
  it('control: without the exclusion the sling on the forearm moves the hand', () => {
    expect(dist(handPoint(rig, onForearm, fore, false), handPoint(rig, verts, fore, false))).toBeGreaterThan(0.005);
  });
});

const militia = await io.readBinary(new Uint8Array(readFileSync(`${REPO}art/meshes/militia_cell.glb`)));

describe('militia_cell: the rifle sling is not the hand (GH-2799, `MotionTeam.sling`)', () => {
  // The same reading as sarim_rifles' above, on the militia's own binding: left on the forearm the sling moves the right hand.
  const rig = new Rig(militia);
  const verts = restVertices(rig);
  const fore = rig.node('mil0_forearm_R');
  const weapon = rig.node('mil0_weapon');
  const slung = verts.filter((v) => v.role === 'webbing' && v.joint === weapon);
  const onForearm = verts.map((v) => (v.role === 'webbing' && v.joint === weapon ? { ...v, joint: fore } : v));
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it('finds the sling on the weapon bone', () => {
    expect(slung.length, 'sling vertices on mil0_weapon').toBeGreaterThan(100);
    expect(MOTION_TEAMS.militia_cell.sling, 'the team says it carries a sling').toBe(true);
  });
  it('the hand is where it is without the sling, whichever bone the sling is on', () => {
    expect(dist(handPoint(rig, onForearm, fore, true), handPoint(rig, verts, fore, true))).toBeLessThan(1e-9);
  });
  it('control: without the exclusion the sling on the forearm moves the hand', () => {
    expect(dist(handPoint(rig, onForearm, fore, false), handPoint(rig, verts, fore, false))).toBeGreaterThan(0.005);
  });
});

describe('two medics beside the man they treat (GH-3158, `tend.ts`)', () => {
  const CELL = 0.04;
  const treat = tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === RESCUE_CLIPS.medicTreat)!);
  const rig = new Rig(doc);
  const end = Math.max(...[...treat.values()].map((t) => t.times[t.times.length - 1]));
  const posed = new Map(
    BODY.map((man) => [
      man,
      Array.from({ length: 3 }, (_, k) => skin(rig, rig.worlds(rig.sample(treat, (end * k) / 3)), (j) => j.startsWith(`${man}_`) && !j.startsWith(CASUALTY))).flat(),
    ])
  );

  /** Points no more than 2 cm apart over every triangle of a posed file (a limb's flat face has no vertex inside it), with
   *  the joint each belongs to. `keep` picks the joints. */
  function skin(r: Rig, w: ReturnType<Rig['worlds']>, keep: (joint: string) => boolean): { p: readonly number[]; j: string }[] {
    const vs = restVertices(r);
    const out: { p: readonly number[]; j: string }[] = [];
    let base = 0;
    for (const node of r.skinNode) {
      for (const prim of node.getMesh()?.listPrimitives() ?? []) {
        const ix = prim.getIndices()!.getArray()!;
        for (let t = 0; t < ix.length; t += 3) {
          const c = [0, 1, 2].map((k) => vs[base + ix[t + k]]);
          const j = c[0].joint.getName();
          if (!keep(j)) continue;
          const [a, b, d] = c.map((v) => carryPoint(r, w, v.joint, v.p));
          const n = Math.ceil(Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]), 0.02) / 0.02);
          for (let u = 0; u <= n; u++) {
            for (let v = 0; v <= n - u; v++) {
              out.push({ p: [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * u + (d[k] - a[k]) * v) / n), j });
            }
          }
        }
        base += prim.getAttribute('POSITION')!.getCount();
      }
    }
    return out;
  }

  /** The top of the lying man, by 4 cm cell of ground, in his own frame: `id` as his own file lies, or the medics' own man
   *  once he is over (`ON_HIS_BACK`). */
  async function lying(id: string): Promise<Map<string, number>> {
    const back = id === ON_HIS_BACK;
    const d = back ? doc : await io.readBinary(new Uint8Array(readFileSync(`${REPO}art/meshes/${id}.glb`)));
    const r = new Rig(d);
    const clip = back ? RESCUE_CLIPS.medicTreat : RESCUE_CLIPS.woundedIdle;
    const w = r.worlds(r.sample(tracksOf(d.getRoot().listAnimations().find((a) => a.getName() === clip)!), 0));
    const top = new Map<string, number>();
    for (const { p } of skin(r, w, (j) => !back || j.startsWith(CASUALTY))) {
      const k = `${Math.round(p[0] / CELL)},${Math.round(p[2] / CELL)}`;
      top.set(k, Math.max(top.get(k) ?? 0, p[1]));
    }
    return top;
  }
  const ON_HIS_BACK = 'on his back';

  /** How many points of `man` are inside the lying man (his hands apart: they work on him), and how near his hands come to the line down the middle of him, metres. */
  function beside(top: ReadonlyMap<string, number>, man: (typeof BODY)[number], at: { x: number; z: number; yaw: number }): { inside: number; hands: number } {
    const root = rig.restWorld.get(rig.node(`${man}_root`))!.t;
    const cos = Math.cos(at.yaw);
    const sin = Math.sin(at.yaw);
    let inside = 0;
    let hands = Infinity;
    for (const { p, j } of posed.get(man)!) {
      const [px, pz] = [p[0] - root[0], p[2] - root[2]];
      const x = at.x + px * cos + pz * sin;
      const z = at.z - px * sin + pz * cos;
      const h = top.get(`${Math.round(x / CELL)},${Math.round(z / CELL)}`);
      if (h !== undefined && p[1] < h - 0.01 && !j.includes('_forearm_')) inside++;
      if (j.includes('_forearm_')) hands = Math.min(hands, Math.abs(z));
    }
    return { inside, hands };
  }

  const MAN = { x: 0, z: 0, yaw: 0 };

  it.each(['wounded_kdf', 'wounded_sarim', ON_HIS_BACK])('%s: neither medic is in him from either side, and their hands are over him', async (id) => {
    const top = await lying(id);
    expect(top.size).toBeGreaterThan(300);
    for (const man of BODY) {
      for (const side of [1, -1] as const) {
        const r = beside(top, man, tendPlace(MAN, side));
        expect(r.inside, `${man} on ${side}`).toBe(0);
        expect(r.hands, `${man} on ${side}`).toBeLessThan(0.3);
      }
    }
  });

  it('control: 15 cm nearer a foot is in him, 60 cm out the hands are not over him, and facing away neither are they', async () => {
    const top = await lying('wounded_kdf');
    expect(beside(top, 'med_a', { x: 0.3, z: 0.67, yaw: Math.PI / 2 }).inside).toBeGreaterThan(20);
    expect(beside(top, 'med_a', { x: 0.3, z: 1.42, yaw: Math.PI / 2 }).hands).toBeGreaterThan(0.6);
    expect(beside(top, 'med_a', { x: 0.3, z: 0.82, yaw: -Math.PI / 2 }).hands).toBeGreaterThan(0.6);
  });

  it('the roll is made for the places the renderer gives them', () => {
    for (const m of MOTION_TEAMS.inf_medic_squad.rescue!.roll.men) expect(TEND_PLACES[m.side], m.prefix).toEqual({ along: m.along, out: m.out });
  });
});

describe('he is turned onto his back (GH-3152, `roll`)', () => {
  const rig = new Rig(doc);
  const verts = restVertices(rig);
  const anim = doc.getRoot().listAnimations().find((a) => a.getName() === RESCUE_CLIPS.medicRoll)!;
  const tracks = tracksOf(anim);
  const end = [...tracks.values()][0].times.at(-1)!;
  type At = (joint: string) => readonly [number, number, number];
  const at = (t: number, from = tracks, r = rig): At => {
    const w = r.worlds(r.sample(from, t));
    return (j) => w(r.node(j)).t as unknown as [number, number, number];
  };
  const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it('starts as the full wounded man lies on his front: every limb within 5 cm of his', async () => {
    const d = await io.readBinary(new Uint8Array(readFileSync(`${REPO}art/meshes/wounded_kdf.glb`)));
    const r = new Rig(d);
    const his = at(0, tracksOf(d.getRoot().listAnimations().find((a) => a.getName() === RESCUE_CLIPS.woundedIdle)!), r);
    const mine = at(0);
    expect(mine(CASUALTY)[0]).toBeCloseTo(CASUALTY_HIPS_X, 3);
    const pairs = [['pelvis', ''], ['upperarm_L', '_arm_L'], ['upperarm_R', '_arm_R'], ['forearm_L', '_fore_L'], ['forearm_R', '_fore_R'], ['thigh_L', '_leg_L'], ['thigh_R', '_leg_R'], ['shin_L', '_calf_L'], ['shin_R', '_calf_R'], ['head', '_skull']] as const;
    const off = pairs.map(([a, b]) => [a, Number(apart(his(`w0_${a}`), mine(`${CASUALTY}${b}`)).toFixed(3))] as const);
    console.log('roll, start:', off.map(([a, m]) => `${a} ${m}`).join(', '));
    for (const [name, m] of off) expect(m, name).toBeLessThan(0.05);
    // the directions the clip starts from are the full man's own
    const dir = (a: string, b: string) => his(`w0_${b}`).map((v, k) => v - his(`w0_${a}`)[k]);
    for (const [part, a, b] of [['arm_L', 'upperarm_L', 'forearm_L'], ['leg_R', 'thigh_R', 'shin_R'], ['leg_L', 'thigh_L', 'shin_L']] as const) expect(apart(dir(a, b), ON_HIS_FRONT[part]), part).toBeLessThan(0.01);
  });

  it('ends as `treat` begins, him and both men', () => {
    const treat = tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === RESCUE_CLIPS.medicTreat)!);
    const [a, b] = [rig.sample(tracks, end), rig.sample(treat, 0)];
    for (const [n, x] of a) {
      const y = b.get(n)!;
      expect(apart(x.t, y.t), n.getName()).toBeLessThan(1e-3);
      expect(Math.abs(x.r.reduce((s2, v, k) => s2 + v * y.r[k], 0)), n.getName()).toBeGreaterThan(0.9999);
    }
  });

  /** What is wrong with the turn, frame by frame. */
  function breaks(edit?: (p: Map<unknown, unknown>) => void): string[] {
    const out = new Set<string>();
    let was: readonly number[] | null = null;
    for (let k = 0; k <= 27; k++) {
      const p = rig.sample(tracks, (end * k) / 27);
      edit?.(p as Map<unknown, unknown>);
      const w = rig.worlds(p);
      const low = verts.filter((v) => v.joint.getName().startsWith(CASUALTY)).reduce((m, v) => Math.min(m, carryPoint(rig, w, v.joint, v.p)[1]), Infinity);
      if (low < 0) out.add('under the ground');
      if (low > 0.02) out.add('off the ground');
      const hips = w(rig.node(CASUALTY)).t;
      if (was && apart(hips, was) > 0.06) out.add('jumps');
      was = [...hips];
      // over him, the two helmets keep clear: the men's places, and their heads in their own slots
      const head = (man: (typeof BODY)[number], side: 1 | -1) => {
        const root = rig.restWorld.get(rig.node(`${man}_root`))!.t;
        return verts.filter((v) => v.joint.getName() === `${man}_head`).map((v) => {
          const q = carryPoint(rig, w, v.joint, v.p);
          return [TEND_PLACES[side].along + side * (q[2] - root[2]), q[1], side * (TEND_PLACES[side].out - (q[0] - root[0]))];
        });
      };
      if (k % 3 === 0) {
        const [a, b] = [head('med_a', 1), head('med_b', -1)];
        if (a.some((x) => b.some((y) => apart(x, y) < 0.08))) out.add('heads touch');
      }
    }
    return [...out].sort();
  }

  it('on the ground all the way, no jump, and the two heads over him clear of each other', () => {
    expect(breaks()).toEqual([]);
  });

  it('control: him 5 cm lower or higher, and a man half a metre further in, are read', () => {
    const move = (joint: string, by: readonly [number, number, number]) => (p: Map<unknown, unknown>) => {
      const n = rig.node(joint);
      const x = p.get(n) as { t: number[] };
      p.set(n, { ...x, t: x.t.map((v, k) => v + by[k]) });
    };
    expect(breaks(move(CASUALTY, [0, -0.05, 0]))).toEqual(['under the ground']);
    expect(breaks(move(CASUALTY, [0, 0.05, 0]))).toEqual(['off the ground']);
    expect(breaks(move('med_a_root', [0.1, 0, 0.34]))).toContain('heads touch');
  });
});

describe('he lies whole and at rest (GH-3152)', () => {
  type P3 = readonly number[];
  interface Tri { readonly joint: string; readonly role: string; readonly p: readonly [P3, P3, P3] }
  /** His triangles `t` seconds into a clip, as drawn. */
  function him(d: Document, clip: string, t = 0): Tri[] {
    const rig = new Rig(d);
    const verts = restVertices(rig);
    const w = rig.worlds(rig.sample(tracksOf(d.getRoot().listAnimations().find((a) => a.getName() === clip)!), t));
    const out: Tri[] = [];
    let base = 0;
    for (const node of rig.skinNode) {
      for (const prim of node.getMesh()!.listPrimitives()) {
        const ix = prim.getIndices()!.getArray()!;
        for (let i = 0; i < ix.length; i += 3) {
          const v = [0, 1, 2].map((c) => verts[base + ix[i + c]]);
          if (v[0].joint.getName().startsWith(CASUALTY)) out.push({ joint: v[0].joint.getName(), role: v[0].role, p: v.map((x) => carryPoint(rig, w, x.joint, x.p)) as unknown as Tri['p'] });
        }
        base += prim.getAttribute('POSITION')!.getCount();
      }
    }
    return out;
  }
  const isArm = (j: string) => /_(arm|fore)_[LR]$/.test(j);

  /** For the line through (u, v) of a triangle seen flat: its depth there, or null where the line misses it. */
  function depthAt(t: readonly (readonly [number, number, number])[], u: number, v: number): number | null {
    const [a, b, c] = t;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-12) return null;
    const p = ((b[0] - u) * (c[1] - v) - (c[0] - u) * (b[1] - v)) / area;
    const q = ((c[0] - u) * (a[1] - v) - (a[0] - u) * (c[1] - v)) / area;
    if (p < -1e-6 || q < -1e-6 || p + q > 1 + 1e-6) return null;
    return p * a[2] + q * b[2] + (1 - p - q) * c[2];
  }

  /** The share of his front, belt to collar and arm to arm, where a line of sight meets the outside of no cloth: from above, and
   *  50 degrees off it on either side. His arms are left out, so nothing they hide passes. */
  function open(tris: readonly Tri[], leans = [0, 50, -50]): number {
    const body = tris.filter((t) => !isArm(t.joint));
    const trunk = body.filter((t) => t.joint === `${CASUALTY}_trunk`).flatMap((t) => t.p);
    const [x1, y] = [Math.max(...trunk.map((p) => p[0])) - 0.12, (Math.min(...trunk.map((p) => p[1])) + Math.max(...trunk.map((p) => p[1]))) / 2];
    const zs = trunk.map((p) => p[2]);
    const mid = (Math.min(...zs) + Math.max(...zs)) / 2;
    let seen = 0;
    let missed = 0;
    for (const lean of leans) {
      const [s, c] = [Math.sin((lean * Math.PI) / 180), Math.cos((lean * Math.PI) / 180)];
      const flat = body.map((t) => t.p.map(([px, py, pz]) => [px, (pz - mid) * c + (py - y) * s, (py - y) * c - (pz - mid) * s] as const));
      // the outside of a triangle seen from above goes round clockwise in (x toward his head, z to his right)
      const facing = flat.filter(([a, b, d]) => (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]) < 0);
      for (let x = x1 - 0.42; x <= x1; x += 0.015) {
        for (let z = -0.13; z <= 0.13; z += 0.015) {
          seen++;
          if (!facing.some((t) => depthAt(t, x, z * c) !== null)) missed++;
        }
      }
    }
    return missed / seen;
  }

  /** How far each corner of a hand is over what lies under it, metres: him, and for the `_L` hand, which is on top, his other arm. */
  function hover(tris: readonly Tri[], side: 'L' | 'R'): number[] {
    const own = (t: Tri) => t.joint === `${CASUALTY}_arm_${side}` || t.joint === `${CASUALTY}_fore_${side}`;
    const under = tris.filter((t) => !own(t) && (side === 'L' || !isArm(t.joint))).map((t) => t.p.map(([x, y, z]) => [x, z, y] as const));
    const ground = Math.min(...tris.flatMap((t) => t.p.map((p) => p[1])));
    const hand = tris.filter((t) => own(t) && t.role === 'skin_shadow').flatMap((t) => t.p);
    return hand.map(([x, y, z]) => y - Math.max(ground, ...under.map((t) => depthAt(t, x, z)).filter((h): h is number => h !== null)));
  }
  const mean = (n: readonly number[]) => n.reduce((a, b) => a + b, 0) / n.length;
  const ON_BACK = [RESCUE_CLIPS.medicTreat, RESCUE_CLIPS.medicCarry, DRAG] as const;

  it.each([RESCUE_CLIPS.medicTreat, RESCUE_CLIPS.medicCarry])('%s: there is no hole in his front', (clip) => {
    const share = open(him(doc, clip));
    console.log(`${clip}: ${(share * 100).toFixed(2)}% of his front is open`);
    expect(share).toBeLessThan(0.01);
  });

  it('control: without the front of his vest he is open', () => {
    expect(open(him(doc, RESCUE_CLIPS.medicTreat).filter((t) => t.joint !== `${CASUALTY}_rig`))).toBeGreaterThan(0.1);
  });

  it.each(ON_BACK)('%s: both hands rest on him', (clip) => {
    const tris = him(doc, clip);
    for (const side of ['L', 'R'] as const) {
      const h = hover(tris, side);
      console.log(`${clip}: hand ${side} ${(mean(h) * 100).toFixed(1)} cm over him, ${(Math.min(...h) * 100).toFixed(1)}..${(Math.max(...h) * 100).toFixed(1)}`);
      expect(h.length, side).toBeGreaterThan(100);
      expect(mean(h), side).toBeLessThan(0.03);
      expect(Math.min(...h), side).toBeGreaterThan(-0.03);
    }
  });

  /** How far his arms stand over the top of the rest of his trunk, metres. */
  const armsOver = (tris: readonly Tri[]) => {
    const top = (keep: (t: Tri) => boolean) => Math.max(...tris.filter(keep).flatMap((t) => t.p.map((p) => p[1])));
    return top((t) => isArm(t.joint)) - top((t) => t.joint === `${CASUALTY}_trunk` || t.joint === `${CASUALTY}_rig`);
  };

  it.each([RESCUE_CLIPS.medicTreat, RESCUE_CLIPS.medicCarry])('%s: no elbow stands up over his chest', (clip) => {
    const over = armsOver(him(doc, clip));
    console.log(`${clip}: his arms ${(over * 100).toFixed(1)} cm over his chest`);
    expect(over).toBeLessThan(0.04);
  });

  it('control: a hand 6 cm up, and one 6 cm in, are read', () => {
    const tris = him(doc, RESCUE_CLIPS.medicTreat);
    const lift = (by: number) => tris.map((t) => (t.joint === `${CASUALTY}_fore_L` ? { ...t, p: t.p.map(([x, y, z]) => [x, y + by, z]) as unknown as Tri['p'] } : t));
    expect(mean(hover(lift(0.06), 'L'))).toBeGreaterThan(0.05);
    expect(Math.min(...hover(lift(-0.06), 'L'))).toBeLessThan(-0.05);
  });

  const clipEnd = (clip: string) => Math.max(...[...tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === clip)!).values()].map((t) => t.times.at(-1)!));

  /** In `treat`, how near the lowest point of each medic's hand comes to the casualty under it, metres, at its nearest and its furthest
   *  over the clip. A hand is what lies within 17 cm of the far end of a forearm. */
  function press(d: Document, raise = 0): Map<string, [number, number]> {
    const rig = new Rig(d);
    const verts = restVertices(rig);
    const tracks = tracksOf(d.getRoot().listAnimations().find((a) => a.getName() === RESCUE_CLIPS.medicTreat)!);
    const out = new Map<string, [number, number]>();
    for (let k = 0; k < 8; k++) {
      const t = (k / 8) * clipEnd(RESCUE_CLIPS.medicTreat);
      const w = rig.worlds(rig.sample(tracks, t));
      const under = him(d, RESCUE_CLIPS.medicTreat, t).map((x) => x.p.map(([px, py, pz]) => [px, pz, py] as const));
      for (const m of MOTION_TEAMS.inf_medic_squad.rescue!.roll.men) {
        const slot = rig.restWorld.get(rig.node(`${m.prefix}_root`))!.t;
        for (const side of ['L', 'R'] as const) {
          const fore = rig.node(`${m.prefix}_forearm_${side}`);
          const elbow = rig.restWorld.get(fore)!.t;
          const own = verts.filter((v) => v.joint === fore).map((v) => ({ v, far: Math.hypot(v.p[0] - elbow[0], v.p[1] - elbow[1], v.p[2] - elbow[2]) }));
          const reach = Math.max(...own.map((o) => o.far));
          const over = own.filter((o) => o.far > reach - 0.17).flatMap(({ v }) => {
            const p = carryPoint(rig, w, fore, v.p);
            // his place beside the casualty (`TEND_PLACES`), facing him
            const [x, z] = [m.along + m.side * (p[2] - slot[2]), m.side * (m.out - (p[0] - slot[0]))];
            const tops = under.map((tri) => depthAt(tri, x, z)).filter((h): h is number => h !== null);
            return tops.length > 0 ? [p[1] + raise - Math.max(...tops)] : [];
          });
          const low = over.length > 0 ? Math.min(...over) : Infinity;
          const key = `${m.prefix} ${side}`;
          const [a, b] = out.get(key) ?? [Infinity, -Infinity];
          out.set(key, [Math.min(a, low), Math.max(b, low)]);
        }
      }
    }
    return out;
  }

  it('treat: every hand of both medics works on him', () => {
    const read = press(doc);
    expect(read.size).toBe(4);
    for (const [hand, [lo, hi]] of read) {
      console.log(`treat: ${hand} ${(lo * 100).toFixed(1)}..${(hi * 100).toFixed(1)} cm over him`);
      expect(lo, `${hand}: pressing`).toBeLessThan(0.01);
      expect(lo, `${hand}: not in him`).toBeGreaterThan(-0.03);
      expect(hi, `${hand}: eased off`).toBeLessThan(0.06);
    }
  });

  /** In `treat`, how far each man's helmet goes up and down, metres. */
  function nod(d: Document): number[] {
    const rig = new Rig(d);
    const verts = restVertices(rig);
    const tracks = tracksOf(d.getRoot().listAnimations().find((x) => x.getName() === RESCUE_CLIPS.medicTreat)!);
    return BODY.map((p) => {
      const own = verts.filter((v) => v.joint === rig.node(`${p}_head`));
      const ys = Array.from({ length: 12 }, (_, k) => {
        const w = rig.worlds(rig.sample(tracks, (k / 12) * clipEnd(RESCUE_CLIPS.medicTreat)));
        return own.reduce((m, v) => m + carryPoint(rig, w, v.joint, v.p)[1], 0) / own.length;
      });
      return Math.max(...ys) - Math.min(...ys);
    });
  }

  it('treat: their backs go with their hands, so that they can be seen to work', async () => {
    const read = nod(doc);
    console.log(`treat: helmets go ${read.map((m) => (m * 100).toFixed(1)).join(' and ')} cm up and down`);
    for (const m of read) expect(m).toBeGreaterThan(0.06); // 6.8 and 4.3 cm could hardly be seen
    // control: the same clip with their backs held still
    const still = await io.readBinary(await io.writeBinary(doc));
    const anim = still.getRoot().listAnimations().find((x) => x.getName() === RESCUE_CLIPS.medicTreat)!;
    const rig = new Rig(still);
    const first = rig.sample(tracksOf(anim), 0);
    for (const p of BODY) writeTrack(still, anim, rig.node(`${p}_spine`), 'rotation', [0, clipEnd(RESCUE_CLIPS.medicTreat)], [...first.get(rig.node(`${p}_spine`))!.r, ...first.get(rig.node(`${p}_spine`))!.r]);
    for (const m of nod(still)) expect(m).toBeLessThan(0.02);
  });

  /** In `treat`, how near the two helmets come to each other over him, metres; `closer`: the second man kneels this much nearer to the first, along him. */
  function helmetsApart(d: Document, closer = 0): number {
    const rig = new Rig(d);
    const verts = restVertices(rig);
    const tracks = tracksOf(d.getRoot().listAnimations().find((x) => x.getName() === RESCUE_CLIPS.medicTreat)!);
    let near = Infinity;
    for (let k = 0; k < 12; k++) {
      const w = rig.worlds(rig.sample(tracks, (k / 12) * clipEnd(RESCUE_CLIPS.medicTreat)));
      const [a, b] = MOTION_TEAMS.inf_medic_squad.rescue!.roll.men.map((m) => {
        const slot = rig.restWorld.get(rig.node(`${m.prefix}_root`))!.t;
        const along = m.side < 0 ? m.along - closer : m.along;
        return verts.filter((v) => v.joint === rig.node(`${m.prefix}_head`)).map((v) => {
          const q = carryPoint(rig, w, v.joint, v.p);
          return [along + m.side * (q[2] - slot[2]), q[1], m.side * (m.out - (q[0] - slot[0]))];
        });
      });
      for (const x of a) for (const y of b) near = Math.min(near, Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]));
    }
    return near;
  }

  it('treat: bent over him, their helmets keep clear of each other', () => {
    const near = helmetsApart(doc);
    console.log(`treat: the helmets come within ${(near * 100).toFixed(1)} cm of each other`);
    expect(near).toBeGreaterThan(0.08);
    // control: one man 10 cm nearer to the other, along him
    expect(helmetsApart(doc, 0.1)).toBeLessThan(0.08);
  });

  it('control: hands 5 cm higher do not touch him', () => {
    for (const [hand, [lo]] of press(doc, 0.05)) expect(lo, hand).toBeGreaterThan(0.01);
  });

  /** In `carry`: the shortest way from the casualty, or the bed under him, to what the front bearer wears on his back, metres (0.1 at most). */
  function roomBehind(d: Document, shift: { man?: number; gun?: readonly [number, number, number] } = {}): { kit: number; gun: number; bed: number } {
    const rig = new Rig(d);
    const verts = restVertices(rig);
    const tracks = tracksOf(d.getRoot().listAnimations().find((a) => a.getName() === RESCUE_CLIPS.medicCarry)!);
    const dense = (w: ReturnType<Rig['worlds']>, keep: (joint: string, role: string) => boolean, by: P3 = [0, 0, 0]): P3[] => {
      const out: P3[] = [];
      let base = 0;
      for (const node of rig.skinNode) {
        for (const prim of node.getMesh()!.listPrimitives()) {
          const ix = prim.getIndices()!.getArray()!;
          for (let i = 0; i < ix.length; i += 3) {
            const v = [0, 1, 2].map((c) => verts[base + ix[i + c]]);
            if (!keep(v[0].joint.getName(), v[0].role)) continue;
            const [a, b, c] = v.map((x) => carryPoint(rig, w, x.joint, x.p));
            const n = Math.ceil(Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]), 0.02) / 0.02);
            for (let q = 0; q <= n; q++) for (let r = 0; r <= n - q; r++) out.push([0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * q + (c[k] - a[k]) * r) / n + by[k]));
          }
          base += prim.getAttribute('POSITION')!.getCount();
        }
      }
      return out;
    };
    const R = 0.1;
    const cell = (p: P3) => p.map((x) => Math.floor(x / R));
    const nearest = (a: readonly P3[], b: readonly P3[]) => {
      const grid = new Map<string, P3[]>();
      for (const p of a) grid.set(cell(p).join(), [...(grid.get(cell(p).join()) ?? []), p]);
      let best = R;
      for (const p of b) {
        const c = cell(p);
        for (let i = 0; i < 27; i++) {
          for (const q of grid.get([c[0] + (i % 3) - 1, c[1] + (Math.floor(i / 3) % 3) - 1, c[2] + Math.floor(i / 9) - 1].join()) ?? []) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
        }
      }
      return best;
    };
    const w = rig.worlds(rig.sample(tracks, 0));
    const man = dense(w, (j) => j.startsWith(CASUALTY), [shift.man ?? 0, 0, 0]);
    const gun = dense(w, (j) => j === 'med_b_weapon', shift.gun);
    return {
      kit: nearest(man, dense(w, (j, role) => j === 'med_b_spine' && role !== 'uniform')),
      gun: nearest(man, gun),
      // the bed itself, inside the poles
      bed: nearest(dense(w, (j) => j === LITTER).filter((p) => Math.abs(p[2]) < 0.24), gun),
    };
  }

  it("carry: the front bearer's kit and carbine are clear of the man's head, and the carbine of the bed", () => {
    const room = roomBehind(doc);
    console.log(`carry: from his head to the kit ${(room.kit * 100).toFixed(1)} cm, to the carbine ${(room.gun * 100).toFixed(1)} cm; the carbine to the bed ${(room.bed * 100).toFixed(1)} cm`);
    expect(room.kit).toBeGreaterThan(0.02);
    expect(room.gun).toBeGreaterThan(0.05);
    expect(room.bed).toBeGreaterThan(0.05);
  });

  it('control: the man in the middle of the bed, and the carbine 40 cm lower and 15 cm back, are read', () => {
    expect(roomBehind(doc, { man: MOTION_TEAMS.inf_medic_squad.rescue!.slide }).kit).toBeLessThan(0.02);
    expect(roomBehind(doc, { gun: [-0.15, -0.4, 0] }).bed).toBeLessThan(0.02);
  });
});
