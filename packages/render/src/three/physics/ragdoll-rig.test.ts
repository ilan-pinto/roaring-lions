/**
 * GH-1223 slice 1: the shipped infantry rigs as ragdolls (real GLBs, real Rapier, Node): the structural bone-to-body
 * mapping, the deterministic starting pose, and a whole incident settling on the ground, bit-identical twice.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { parseGlbHeadless } from '../units/headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from '../units/mesh-unit';
import { concealFigures } from '../units/squad-rig';
import { applyMeshClip } from '../units/mesh-clip';
import { liveFigureRoots } from '../units/mesh-death';
import { loadRapier, type Rapier } from './rapier';
import { RagdollSystem } from './ragdoll-system';
import { buildFigures, figureLinks, groundPatch, holdStanding, sampleClipPose, writePose, HANDOFF_MS } from './ragdoll-rig';
import { PHYSICS_STEP_MS, POSE_STRIDE, RagdollIncident, poseDigest, type RagdollFigureSpec } from './ragdoll-world';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));

async function template(team: string): Promise<MeshUnitTemplate> {
  return buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);
}

let R: Rapier;
let squad: MeshUnitTemplate;
let sniper: MeshUnitTemplate;
let atgm: MeshUnitTemplate;
beforeAll(async () => {
  R = await loadRapier();
  squad = await template('inf_squad');
  sniper = await template('sniper_team');
  atgm = await template('atgm_cell');
}, 60_000);

const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const SEED = { entityId: 7, deathTick: 40, away: [0.6, 0.8] as const };

/** One whole incident from a fresh entity of `t`: figures, a flat patch, 4 s of sim time. */
function settle(t: MeshUnitTemplate, typeId: string, frameMs: number) {
  const e = instantiateMeshUnit(t, typeId);
  // The screen was mid-walk, on the frame clock: the start pose must not care.
  applyMeshClip(e, 'move', { cut: true });
  e.mixer.update(frameMs / 1000);
  const { figures, driver } = buildFigures(e, t, AT, SEED);
  const t0 = SEED.deathTick * 50 + HANDOFF_MS;
  const inc = new RagdollIncident(R, { t0Ms: t0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
  for (let s = t0; s <= t0 + 5_000; s += frameMs) inc.advanceTo(s);
  const pose = inc.poseAt(t0 + 5_000, new Float64Array(inc.bodyCount * POSE_STRIDE));
  writePose(driver, pose);
  return { e, inc, figures, digest: poseDigest(inc.snapshot()) };
}

describe('bones to bodies, structurally', () => {
  it('a rig.py figure is 11 bodies: one root, hinges at the two elbows and two knees', () => {
    const e = instantiateMeshUnit(squad, 'inf_squad');
    const roots = liveFigureRoots(e.root);
    expect(roots.length).toBe(3);
    for (const r of roots) {
      const links = figureLinks(r);
      expect(links).toHaveLength(11);
      expect(links.filter((l) => l.parent < 0)).toHaveLength(1);
      expect(links.filter((l) => l.hinge)).toHaveLength(4);
      // Every hinge ends a chain and carries its leaf (the hand, the foot) in its shape.
      for (const l of links.filter((x) => x.hinge)) expect(l.shapeBones.length).toBeGreaterThan(1);
    }
  });

  it('every body is a sane capsule near its figure, at the sim position', () => {
    const e = instantiateMeshUnit(squad, 'inf_squad');
    const { figures } = buildFigures(e, squad, AT, SEED);
    expect(figures).toHaveLength(3);
    for (const f of figures) {
      for (const b of f.bodies) {
        expect(b.capsule.radius).toBeGreaterThanOrEqual(0.025);
        expect(b.capsule.radius).toBeLessThanOrEqual(0.15 + 1e-6); // a micron: the clip's float32 rotations leave a bone's scale 1e-8 off 1
        expect(b.capsule.halfHeight).toBeLessThan(0.6);
        // Metres: within 3 tiles (9 m) of the entity, between the ground and 2 m up.
        expect(Math.hypot(b.at[0] - AT.x * 3, b.at[2] - AT.z * 3)).toBeLessThan(9);
        expect(b.at[1]).toBeGreaterThan(-0.2);
        expect(b.at[1]).toBeLessThan(2.2);
      }
    }
  });
});

/** Every bone's local rotation and position, by name, as plain numbers. */
function boneLocals(root: THREE.Object3D): Map<string, readonly number[]> {
  const out = new Map<string, readonly number[]>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) out.set(o.name, [...o.quaternion.toArray(), ...o.position.toArray()]);
  });
  return out;
}
/** How many bones of `a` differ from `b` by more than 1e-4 in any component (a quaternion's sign ignored). */
function bonesApart(a: Map<string, readonly number[]>, b: Map<string, readonly number[]>): number {
  let n = 0;
  for (const [name, x] of a) {
    const y = b.get(name)!;
    const s = x[0] * y[0] + x[1] * y[1] + x[2] * y[2] + x[3] * y[3] < 0 ? -1 : 1;
    if (x.some((v, i) => Math.abs(v - (i < 4 ? s : 1) * y[i]) > 1e-4)) n++;
  }
  return n;
}
/**
 * The clip read straight off its own tracks with three's interpolants, no mixer: the oracle `sampleClipPose` answers to.
 */
function clipLocals(t: MeshUnitTemplate, clip: 'fall' | 'idle', ms: number): Map<string, readonly number[]> {
  const out = new Map([...boneLocals(t.root)].map(([k, v]) => [k, [...v]]));
  for (const track of t.clips.get(clip)!.tracks) {
    const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
    const bone = out.get(nodeName);
    const at = propertyName === 'quaternion' ? 0 : propertyName === 'position' ? 4 : -1;
    if (bone === undefined || at < 0) continue;
    const make = (track as unknown as { createInterpolant(r: unknown): { evaluate(s: number): ArrayLike<number> } }).createInterpolant;
    Array.from(make.call(track, undefined).evaluate(ms / 1000)).forEach((v, i) => (bone[at + i] = v));
  }
  return out;
}

describe('the handoff pose is the death clip, not the rest pose (GH-2960)', () => {
  // `stopAllAction()` hands every bone back to the pose it had before the action played: the sample was thrown away, so
  // every ragdoll began standing at rest, with no speed from its fall.
  it.each([
    ['inf_squad', 'fall', 40],
    ['atgm_cell', 'idle', 10],
  ] as const)('%s: after sampling `%s` the bones hold the clip', (team, clip, moved) => {
    const t = team === 'inf_squad' ? squad : atgm;
    const e = instantiateMeshUnit(t, team);
    sampleClipPose(e, t, clip, HANDOFF_MS, AT);
    const got = boneLocals(e.root);
    expect(bonesApart(got, boneLocals(t.root)), 'bones off rest').toBeGreaterThanOrEqual(moved);
    expect(bonesApart(got, clipLocals(t, clip, HANDOFF_MS)), 'bones off the clip').toBe(0);
  });

  it('the pose stays when the mixer is stopped again and let go, as a corpse is at teardown', () => {
    const e = instantiateMeshUnit(squad, 'inf_squad');
    sampleClipPose(e, squad, 'fall', HANDOFF_MS, AT);
    const held = boneLocals(e.root);
    e.mixer.stopAllAction();
    e.mixer.uncacheRoot(e.root);
    expect(bonesApart(boneLocals(e.root), held)).toBe(0);
  });

  it('the starting speed is the clip\'s own over one physics step, read from two samples that differ', () => {
    const e = instantiateMeshUnit(squad, 'inf_squad');
    const { figures } = buildFigures(e, squad, AT, { ...SEED, push: { horizontalMS: 0, upMS: 0 } });
    const headOf = (ms: number): THREE.Vector3[] => {
      sampleClipPose(e, squad, 'fall', ms, AT);
      return liveFigureRoots(e.root).map((r) => figureLinks(r)[2].bone.getWorldPosition(new THREE.Vector3()).multiplyScalar(3));
    };
    const later = headOf(HANDOFF_MS + PHYSICS_STEP_MS);
    const now = headOf(HANDOFF_MS);
    figures.forEach((f, i) => {
      const want = later[i].clone().sub(now[i]).multiplyScalar(1000 / PHYSICS_STEP_MS);
      expect(want.length(), `figure ${i}: the neck is moving at 0.2 s`).toBeGreaterThan(0.1);
      f.bodies[2].linvel.forEach((v, k) => expect(v).toBeCloseTo(want.getComponent(k), 6));
    });
  });
});

describe('a squad that has lost men falls as the men it has left (GH-2960)', () => {
  it.each(['inf_squad', 'demo_squad', 'inf_grenadier', 'recon_zikit'])('%s down to one: one figure, with the very capsules he has in a full squad', async (team) => {
    // Some teams hide a lost man by a node above his bones (inf_squad), some by the bones themselves (demo_squad).
    const t = await template(team);
    const full = buildFigures(instantiateMeshUnit(t, team), t, AT, SEED).figures;
    const e = instantiateMeshUnit(t, team);
    concealFigures(e.squad!, 1);
    const { figures, driver } = buildFigures(e, t, AT, SEED);
    expect(full.length).toBeGreaterThan(1);
    expect(figures).toHaveLength(1);
    // Not by index: the man who stays is the squad's figure 0, which is not always the first by bone name. His push is hashed by
    // his place in the list, so his velocity may differ; where he stands and how his capsules are cut may not.
    const shape = (f: RagdollFigureSpec): unknown => f.bodies.map((b) => [b.capsule, b.extra ?? null]);
    expect(full.map(shape)).toContainEqual(shape(figures[0]));
    expect(driver.bones).toHaveLength(figures[0].bodies.length);
  });
});

describe('a rifle is a body of its own, on its sling (GH-2960)', () => {
  it('one more body than the links, roped to the trunk that carried it, its capsule along the rifle where the start pose holds it', async () => {
    // The oracle: the two farthest vertices of f0's rifle in the file, in the weapon bone's frame.
    const raw = (await parseGlbHeadless(readFileSync(`${REPO}art/meshes/inf_squad.glb`))).scene;
    let gun: THREE.SkinnedMesh | null = null;
    raw.traverse((o) => {
      if (o.name === 'weapon' && (o as THREE.SkinnedMesh).isSkinnedMesh) gun = o as THREE.SkinnedMesh;
    });
    const mesh = gun! as THREE.SkinnedMesh;
    const j = mesh.skeleton.bones.findIndex((b) => b.name === 'f0_weapon');
    const pts: THREE.Vector3[] = [];
    const { position, skinIndex } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      if (skinIndex.getX(i) === j) pts.push(new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(mesh.skeleton.boneInverses[j]));
    }
    const farthest = (from: THREE.Vector3): THREE.Vector3 => pts.reduce((a, b) => (b.distanceTo(from) > a.distanceTo(from) ? b : a));
    const a = farthest(farthest(pts[0]));
    const b = farthest(a);

    const e = instantiateMeshUnit(squad, 'inf_squad');
    const { figures } = buildFigures(e, squad, AT, SEED);
    const bodies = figures[0].bodies;
    const links = figureLinks(liveFigureRoots(e.root)[0]);
    // Held stiff on the trunk (an `extra` capsule of the spine's body) it stood in the air over a man on his back.
    expect(bodies.flatMap((x) => x.extra ?? [])).toHaveLength(0);
    expect(bodies).toHaveLength(links.length + 1);
    const slung = bodies.filter((x) => x.slung);
    expect(slung).toHaveLength(1);
    expect(bodies.indexOf(slung[0])).toBe(links.length); // after every link: a link's index is its body's
    const bone = e.root.getObjectByName('f0_weapon')!;
    expect(links[slung[0].parent].bone).toBe(bone.parent);
    expect(slung[0].hinge).toBeNull();
    const cap = slung[0].capsule;
    // Its origin is the weapon bone's, and it starts with the man's own motion (the fall clip's, plus the push).
    expect(new THREE.Vector3(...slung[0].at).distanceTo(bone.getWorldPosition(new THREE.Vector3()).multiplyScalar(3))).toBeLessThan(1e-9);
    expect(Math.hypot(...slung[0].linvel)).toBeGreaterThan(0.3);
    const world = (v: THREE.Vector3): THREE.Vector3 => v.clone().applyMatrix4(bone.matrixWorld).multiplyScalar(3);
    const along = world(b).sub(world(a));
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(...cap.rot));
    expect(Math.abs(axis.dot(along.clone().normalize()))).toBeGreaterThan(0.95);
    expect(new THREE.Vector3(...cap.centre).distanceTo(world(a).add(world(b)).multiplyScalar(0.5))).toBeLessThan(0.2);
    expect((2 * (cap.halfHeight + cap.radius)) / along.length()).toBeGreaterThan(0.6);
    expect(cap.radius).toBeLessThan(0.1);
  });
});

describe('a man with no fall clip starts at a speed a man has (GH-2960)', () => {
  it('shot: the drawn topple\'s spin; thrown by a munition: the munition\'s push, and only the spin of a man falling over', async () => {
    const t = await template('officer_engineer');
    const push = { horizontalMS: 5, upMS: 2.8 };
    const speeds = (seed: typeof SEED & { push?: typeof push }): { spin: number; run: number } => {
      const hips = buildFigures(instantiateMeshUnit(t, 'officer_engineer'), t, AT, seed).figures[0].bodies[0];
      return { spin: Math.hypot(...hips.angvel), run: Math.hypot(hips.linvel[0], hips.linvel[2]) };
    };
    expect(speeds(SEED).spin).toBeCloseTo(2.513, 2);
    const thrown = speeds({ ...SEED, push });
    expect(thrown.spin).toBeCloseTo(0.73, 2);
    // 5 m/s jittered by 30% at most, plus under 0.8 m/s of toppling at the hips.
    expect(thrown.run).toBeLessThan(5 * 1.3 + 0.8);
    expect(thrown.run).toBeGreaterThan(5 * 0.7);
  });
});

describe('a limb capsule is no longer than its part (GH-2960)', () => {
  it("a breach shield's: 1.2 m, not the 2 m its end-heavy vertices spread to, and not half the man's volume", async () => {
    const t = await template('breach_team');
    const { figures } = buildFigures(instantiateMeshUnit(t, 'breach_team'), t, AT, SEED);
    const extras = figures.flatMap((f) => f.bodies.filter((b) => b.slung).map((b) => b.capsule));
    expect(extras.length).toBeGreaterThan(0);
    const long = Math.max(...extras.map((c) => 2 * (c.halfHeight + c.radius)));
    expect(long).toBeGreaterThan(0.8);
    expect(long).toBeLessThan(1.25);
    for (const c of extras) expect(c.radius).toBeLessThan(0.1);
  });
});

describe('the rest of a limb stays on it; only what the trunk carried is let go (GH-2960)', () => {
  it('a forearm with no hand bone is a capsule on its upper arm; a man carrying nothing has no roped body', async () => {
    const t = await template('sarim_rifles');
    const e = instantiateMeshUnit(t, 'sarim_rifles');
    const { figures, driver } = buildFigures(e, t, AT, SEED);
    const links = figureLinks(liveFigureRoots(e.root)[0]);
    const bodies = figures[0].bodies;
    // Two forearms: the ends of their chains, rigid on them. (His head was a third while his headcloth hung on its bone and made it
    // 0.35 m long; the cloth has its own since GH-2961, and his head is in his neck's capsule like every other man's.) The rifle:
    // carried by the trunk, roped.
    const rigid = bodies.map((b, i) => (b.extra?.length ? links[i].bone.name : null)).filter((n) => n !== null);
    expect(rigid.sort()).toEqual(['sar0_upperarm_L', 'sar0_upperarm_R']);
    for (const name of rigid) expect(links.find((l) => l.bone.name === name)!.endsChain).toBe(true);
    expect(bodies.filter((b) => b.slung)).toHaveLength(1);
    // One driven bone a body, in the bodies' order, across the figures.
    expect(driver.bones).toHaveLength(figures.reduce((n, f) => n + f.bodies.length, 0));
    expect(driver.bones[links.length].name).toBe('sar0_weapon');

    const breach = await template('breach_team');
    const built = buildFigures(instantiateMeshUnit(breach, 'breach_team'), breach, AT, SEED).figures;
    expect(built.map((f) => f.bodies.filter((b) => b.slung).length).sort()).toEqual([0, 1]); // the cover man carries no limb-long thing
  });
});

describe('what a man wears in front stays on him (GH-2961)', () => {
  // Its bones are leaves on his spine and pelvis; one as long as `LIMB_LEAF_M` would be a body on a strap. In every kit he can wear:
  // fewer parts may make the longer leaf (f0's whole vest read over it at the first armour tier and under it at the third).
  // The Combat Engineers' cable reel IS a thing on straps (GH-1572). Stiff on his back it propped him up: of 48 deaths his spine joint
  // lay 0.46 m over the ground in 15; loose, 0.23 m, and the reel 0.08 m into the ground at most, from 0.13.
  it.each([['inf_squad', [12, 12, 12], []], ['yahalom_squad', [12, 12], []], ['demo_squad', [13, 12], ['demo_a_reel']]] as const)('%s in each of its 64 kits: eleven bodies a man, his rifle on its sling and the reel on its straps, no more', async (team, bodies, carried) => {
    const bytes = readFileSync(`${REPO}art/meshes/${team}.glb`);
    let read = 0;
    for (let kit = 0; kit < 64; kit++) {
      const tiers = { armour: kit >> 4, sensors: (kit >> 2) & 3, firepower: kit & 3 };
      const t = buildMeshUnitTemplate(await parseGlbHeadless(bytes), 'kdf', `${team}.glb`, true, tiers);
      const { figures, driver } = buildFigures(instantiateMeshUnit(t, team), t, AT, SEED);
      expect.soft(figures.map((f) => f.bodies.length), JSON.stringify(tiers)).toEqual(bodies);
      expect.soft(driver.bones.map((b) => b.name).filter((n) => /front|reel/.test(n)), JSON.stringify(tiers)).toEqual(carried);
      read++;
    }
    expect(read).toBe(64);
  }, 60_000);
});

describe('the scraps of cloth on a Mortar Team man\'s carbine (GH-1572)', () => {
  // Their bone has the carbine's keys and no body: a bone below the carbine's own makes the dead man hold it stiff, and one still
  // drawn would leave the scraps in the air at his chest while the carbine lies on the ground.
  it('the carbine falls as a body of its own, and once it lies there the scraps are not drawn', async () => {
    const { e, figures } = settle(await template('mortar_team'), 'mortar_team', 50);
    expect(figures.map((f) => f.bodies.filter((b) => b.slung).length)).toEqual([1, 1, 2]); // the third man's other one is his bag
    e.root.updateMatrixWorld(true);
    const read = ['mtr_crew0', 'mtr_crew1', 'mtr_no3'].map((man) => {
      const [scraps, carbine] = ['shreds', 'weapon'].map((b) => e.root.getObjectByName(`${man}_${b}`)!.matrixWorld);
      return [Math.abs(scraps.determinant()) < 1e-12, Math.abs(carbine.determinant()) > 1e-6];
    });
    expect(read).toEqual([[true, true], [true, true], [true, true]]);
  }, 60_000);
});

describe('a rig with no fall clip starts from the men who were on screen (GH-2960)', () => {
  /** The figures a death builds, by name, when the entity was playing `clip`. */
  const built = (t: MeshUnitTemplate, typeId: string, clip: 'idle' | 'move'): { figures: number; drawn: string[] } => {
    const e = instantiateMeshUnit(t, typeId);
    applyMeshClip(e, clip, { cut: true });
    e.mixer.update(0.01);
    const { figures } = buildFigures(e, t, AT, SEED);
    return { figures: figures.length, drawn: liveFigureRoots(e.root).map((b) => b.name) };
  };

  it('an ATGM cell is its two men, kneeling or walking, never the four the rest pose holds', () => {
    expect(liveFigureRoots(atgm.root)).toHaveLength(4);
    expect(built(atgm, 'atgm_cell', 'idle')).toEqual({ figures: 2, drawn: ['atgm_crew0_root', 'atgm_crew1_root'] });
    expect(built(atgm, 'atgm_cell', 'move')).toEqual({ figures: 2, drawn: ['atgm_crew0w_root', 'atgm_crew1w_root'] });
  });

  it('a Sniper Team killed on the walk is its two walking men: its `idle` lies prone and draws neither', () => {
    expect(built(sniper, 'sniper_team', 'move')).toEqual({ figures: 2, drawn: ['snp_a_root', 'snp_b_root'] });
  });
});

describe('the push (GH-1223: per munition class)', () => {
  /** The pelvis linvel of the first figure, for a seed. */
  const pelvisV = (seed: object): readonly number[] => {
    const e = instantiateMeshUnit(squad, 'inf_squad');
    return buildFigures(e, squad, AT, { ...SEED, ...seed }).figures[0].bodies[0].linvel;
  };
  const sub = (a: readonly number[], b: readonly number[]): number[] => a.map((x, i) => x - b[i]);

  it('no push in the seed is exactly the old constant (1.0 / 0.4)', () => {
    expect(pelvisV({ push: { horizontalMS: 1.0, upMS: 0.4 } })).toEqual(pelvisV({}));
  });

  it('a class value scales the push: horizontal and up each by their own ratio, jitter kept', () => {
    const zero = pelvisV({ push: { horizontalMS: 0, upMS: 0 } });
    const base = sub(pelvisV({}), zero);
    const heavy = sub(pelvisV({ push: { horizontalMS: 5.0, upMS: 2.8 } }), zero);
    expect(Math.hypot(base[0], base[2])).toBeGreaterThan(0.5);
    expect(Math.hypot(heavy[0], heavy[2])).toBeCloseTo(5 * Math.hypot(base[0], base[2]), 6);
    expect(base[1]).toBeGreaterThan(0.1);
    expect(heavy[1]).toBeCloseTo(7 * base[1], 6);
  });
});

describe('a whole incident (design section 4)', () => {
  it('the same seed gives bit-identical body poses across two runs, whatever the screen was doing', () => {
    const a = settle(squad, 'inf_squad', 50);
    const b = settle(squad, 'inf_squad', 7);
    expect(b.digest).toBe(a.digest);
    expect(a.inc.frozen).toBe(true);
  });

  it('settles on the ground: no body under it, the figures moved off their feet', () => {
    const { inc } = settle(squad, 'inf_squad', 50);
    const pose = inc.snapshot();
    for (let k = 0; k < inc.bodyCount; k++) expect(pose[k * POSE_STRIDE + 1]).toBeGreaterThan(-0.05);
  });

  it('a rig with no fall clip (sniper_team) topples from idle and settles too', () => {
    expect(sniper.clips.has('fall')).toBe(false);
    const a = settle(sniper, 'sniper_team', 50);
    const b = settle(sniper, 'sniper_team', 50);
    expect(a.figures.length).toBeGreaterThan(0);
    expect(b.digest).toBe(a.digest);
    expect(a.inc.frozen).toBe(true);
  });

  it('writes the pose back onto the bones: a body bone ends where its body is', () => {
    const { e, inc } = settle(squad, 'inf_squad', 50);
    e.root.updateMatrixWorld(true);
    const pelvis = figureLinks(liveFigureRoots(e.root)[0])[0].bone;
    const p = pelvis.getWorldPosition(new THREE.Vector3()).multiplyScalar(3);
    const pose = inc.snapshot();
    expect(p.x).toBeCloseTo(pose[0], 4);
    expect(p.y).toBeCloseTo(pose[1], 4);
    expect(p.z).toBeCloseTo(pose[2], 4);
  });
});

describe('a launcher that stays standing while its gunner falls (GH-3095)', () => {
  /** The Rifle Squad with a launcher bone on f1's spine that carries a bone of its own, as the Spike team's file will have. */
  async function withLauncher(says: boolean, on = 'f1_spine'): Promise<MeshUnitTemplate> {
    const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/inf_squad.glb`));
    const post = new THREE.Bone();
    post.name = 'post';
    post.position.set(0.5, 0.2, 0.1);
    const tube = new THREE.Bone();
    tube.name = 'tube';
    post.add(tube);
    gltf.scene.getObjectByName(on)!.add(post);
    // A second death that starts from the walk, so the two are told apart by their first pose.
    const alt = gltf.animations.find((c) => c.name === 'move')!.clone();
    alt.name = 'fallAlt';
    gltf.animations.push(alt);
    if (says) gltf.scene.userData = { ...gltf.scene.userData, rl_death_by_posture: { standing: ['post'] } };
    return buildMeshUnitTemplate(gltf, 'kdf', 'launcher.glb');
  }
  const placed = (root: THREE.Object3D, name: string): { p: THREE.Vector3; q: THREE.Quaternion } => {
    root.updateMatrixWorld(true);
    const b = root.getObjectByName(name)!;
    return { p: b.getWorldPosition(new THREE.Vector3()), q: b.getWorldQuaternion(new THREE.Quaternion()) };
  };
  function fallen(t: MeshUnitTemplate) {
    const e = instantiateMeshUnit(t, 'inf_squad');
    const { figures, driver } = buildFigures(e, t, AT, SEED);
    const at0 = { post: placed(e.root, 'post'), tube: placed(e.root, 'tube'), spine: placed(e.root, 'f1_spine') };
    const t0 = SEED.deathTick * 50 + HANDOFF_MS;
    const inc = new RagdollIncident(R, { t0Ms: t0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
    inc.advanceTo(t0 + 5_000);
    writePose(driver, inc.poseAt(t0 + 5_000, new Float64Array(inc.bodyCount * POSE_STRIDE)));
    holdStanding(driver, e.root, 1);
    return { e, figures, driver, at0 };
  }

  it('is no part of the man: he keeps his 12 bodies (his rifle is one), each shaped as without it, and it takes him no push', async () => {
    const { figures, driver } = fallen(await withLauncher(true));
    expect(figures.map((f) => f.bodies.length)).toEqual([12, 12, 12]);
    expect(driver.bones.map((b) => b.name)).not.toContain('post');
    const plain = instantiateMeshUnit(squad, 'inf_squad');
    expect(figures).toEqual(buildFigures(plain, squad, AT, SEED).figures);
    // The same rig that does not say so: the launcher is one more body.
    expect(fallen(await withLauncher(false)).figures.map((f) => f.bodies.length)).toEqual([12, 13, 12]);
  });

  it('held in a hand, it does not make that hand a body of its own', async () => {
    const e = instantiateMeshUnit(await withLauncher(true, 'f1_hand_L'), 'inf_squad');
    const f1 = liveFigureRoots(e.root)[1];
    expect(figureLinks(f1, new Set(['post']))).toHaveLength(11);
    // Without the word: the hand and the launcher, two more.
    expect(figureLinks(f1)).toHaveLength(13);
  });

  it('hung from a rifle, it does not cost the rifle its own body', async () => {
    const { figures } = fallen(await withLauncher(true, 'f1_weapon'));
    expect(figures.map((f) => f.bodies.length)).toEqual([12, 12, 12]);
  });

  it('a team killed while turning: the launcher starts from where it was drawn, not from the sim\'s bearing', async () => {
    const t = await withLauncher(true);
    const e = instantiateMeshUnit(t, 'inf_squad');
    e.root.position.set(AT.x + 0.1, AT.y, AT.z);
    e.root.rotation.y = AT.yaw + 0.8;
    const screen = placed(e.root, 'post');
    const { driver } = buildFigures(e, t, AT, SEED);
    expect(e.root.rotation.y).toBe(AT.yaw);
    e.root.position.set(AT.x + 0.1, AT.y, AT.z); // `blendFromScreen` at weight 0
    holdStanding(driver, e.root, 0);
    const now = placed(e.root, 'post');
    expect(now.p.distanceTo(screen.p) * 3).toBeLessThan(1e-4);
    expect(now.q.angleTo(screen.q)).toBeLessThan(1e-3);
  });

  it('the whole ragdoll starts from the death picked at the kill, and the launcher never moves while it runs', async () => {
    const t = await withLauncher(true);
    const run = async (pick?: { fall: 'fall' | 'fallAlt'; wreck: 'wreck' }) => {
      const sys = new RagdollSystem<number>(16, { groundAt: () => 0, boxesNear: () => [] }, () => Promise.resolve(R));
      await Promise.resolve();
      await Promise.resolve();
      const entity = instantiateMeshUnit(t, 'inf_squad');
      entity.root.position.set(AT.x, AT.y, AT.z);
      entity.root.rotation.y = AT.yaw;
      expect(sys.claim({ entityId: 7, deathTick: 40, entity, template: t, at: AT, away: SEED.away, handle: 1, ...(pick && { pick }) })).toBe(true);
      const from = placed(entity.root, 'post');
      const t0 = 40 * 50 + HANDOFF_MS;
      sys.update(t0);
      expect(placed(entity.root, 'post').p.distanceTo(from.p) * 3).toBeLessThan(1e-4);
      sys.update(t0 + 100);
      const spine = placed(entity.root, 'f1_spine');
      const home = placed(entity.root, 'post');
      sys.update(t0 + 5_000);
      expect(placed(entity.root, 'post').p.distanceTo(home.p) * 3).toBeLessThan(1e-4);
      expect(placed(entity.root, 'f1_spine').p.distanceTo(spine.p) * 3).toBeGreaterThan(0.3);
      return spine.p;
    };
    const byId = await run();
    expect((await run({ fall: 'fall', wreck: 'wreck' })).distanceTo(byId) * 3).toBeLessThan(1e-6);
    expect((await run({ fall: 'fallAlt', wreck: 'wreck' })).distanceTo(byId) * 3).toBeGreaterThan(0.02);
  }, 60_000);

  it('stands where it stood, with what it carries, after the man it hangs from has gone down', async () => {
    const { e, at0 } = fallen(await withLauncher(true));
    expect(placed(e.root, 'f1_spine').p.distanceTo(at0.spine.p) * 3).toBeGreaterThan(0.4);
    for (const name of ['post', 'tube'] as const) {
      const now = placed(e.root, name);
      expect(now.p.distanceTo(at0[name].p) * 3).toBeLessThan(1e-4);
      expect(now.q.angleTo(at0[name].q)).toBeLessThan(1e-3);
    }
  });

  it('starts from where the screen drew it and is home when the blend ends', async () => {
    const t = await withLauncher(true);
    const e = instantiateMeshUnit(t, 'inf_squad');
    e.root.position.set(AT.x, AT.y, AT.z);
    e.root.rotation.y = AT.yaw;
    e.root.getObjectByName('f1_spine')!.rotation.y += 0.6; // the gunner was turned to his target
    const screen = placed(e.root, 'post');
    const { driver } = buildFigures(e, t, AT, SEED);
    const home = placed(e.root, 'post');
    expect(home.p.distanceTo(screen.p) * 3).toBeGreaterThan(0.1);
    holdStanding(driver, e.root, 0);
    expect(placed(e.root, 'post').p.distanceTo(screen.p) * 3).toBeLessThan(1e-4);
    holdStanding(driver, e.root, 0.5);
    expect(placed(e.root, 'post').p.distanceTo(home.p.clone().lerp(screen.p, 0.5)) * 3).toBeLessThan(1e-4);
    holdStanding(driver, e.root, 3);
    expect(placed(e.root, 'post').p.distanceTo(home.p) * 3).toBeLessThan(1e-4);
  });

  it('falls with the man who was carrying it: only the set-up death leaves it standing', async () => {
    const t = await withLauncher(true);
    const says = { ...t, deathByPosture: { deployed: { fall: 'fall', wreck: 'wreck' }, carried: { fall: 'fallAlt', wreck: 'wreckAlt' }, standing: ['post'] } } as const;
    const die = (fall: 'fall' | 'fallAlt') => {
      const e = instantiateMeshUnit(says, 'inf_squad');
      const { driver } = buildFigures(e, says, AT, { ...SEED, pick: { fall, wreck: fall === 'fall' ? 'wreck' : 'wreckAlt' } });
      return { held: driver.held.map((h) => h.bone.name), moved: driver.bones.map((b) => b.name) };
    };
    expect(die('fall').held).toEqual(['post']);
    expect(die('fall').moved).not.toContain('post');
    expect(die('fallAlt').held).toEqual([]);
    expect(die('fallAlt').moved).toContain('post');
  });

  /** The Rifle Squad with f1's rifle named as the weapon its men set up, killed carrying it. The rifle has a part of its own (a bone),
   *  or (`under`) is itself the part of a bare mount. */
  async function carrying(under: boolean, mountScale = 1) {
    const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/inf_squad.glb`));
    const rifle = gltf.scene.getObjectByName('f1_weapon')!;
    const mount = new THREE.Bone();
    mount.name = 'mount';
    if (under) {
      rifle.parent!.add(mount);
      mount.add(rifle);
    } else rifle.add(mount);
    mount.scale.setScalar(mountScale);
    const DOWN = { fall: 'fall', wreck: 'wreck' } as const;
    const t = { ...buildMeshUnitTemplate(gltf, 'kdf', 'carried.glb'), deathByPosture: { carried: DOWN, standing: [under ? 'mount' : 'f1_weapon'] } };
    const e = instantiateMeshUnit(t, 'inf_squad');
    return { e, ...buildFigures(e, t, AT, { ...SEED, pick: DOWN }) };
  }

  it('carried, it drops beside the man exactly as his rifle does, though it has parts of its own', async () => {
    const plain = buildFigures(instantiateMeshUnit(squad, 'inf_squad'), squad, AT, SEED).figures;
    const { figures } = await carrying(false);
    // But for its shape: a thing its file names lies on all it is drawn with (its hull), and a rifle on its capsule.
    expect(figures[1].bodies[11].hull!.length).toBeGreaterThan(30);
    expect(figures.map((f) => ({ bodies: f.bodies.map((b) => ({ ...b, hull: undefined })) }))).toEqual(plain.map((f) => ({ bodies: f.bodies.map((b) => ({ ...b, hull: undefined })) })));
    expect(figures[1].bodies.map((b) => b.slung === true), 'eleven of the man, then the rifle').toEqual([...Array<boolean>(11).fill(false), true]);
  });

  it('a long part of it (a tripod leg) has its own capsule on it, not on the man', async () => {
    const plain = buildFigures(instantiateMeshUnit(squad, 'inf_squad'), squad, AT, SEED).figures[1].bodies;
    const { figures, driver } = await carrying(true);
    const man = figures[1].bodies;
    expect(man).toHaveLength(12);
    expect(man.slice(0, 11)).toEqual(plain.slice(0, 11));
    expect(man[11].slung).toBe(true);
    expect(man[11].parent).toBe(plain[11].parent);
    expect(man[11].extra).toEqual([plain[11].capsule]);
    expect(driver.bones.map((b) => b.name)).toContain('mount');
  });

  it('carried but hidden, it is no body', async () => {
    const { figures, driver } = await carrying(true, 0);
    expect(figures[1].bodies).toHaveLength(11);
    expect(driver.bones.map((b) => b.name)).not.toContain('mount');
  });

  it('a hidden one (folded on the walk) is left alone', async () => {
    const t = await withLauncher(true);
    t.root.getObjectByName('post')!.scale.setScalar(0);
    const e = instantiateMeshUnit(t, 'inf_squad');
    expect(buildFigures(e, t, AT, SEED).driver.held).toEqual([]);
  });
});
