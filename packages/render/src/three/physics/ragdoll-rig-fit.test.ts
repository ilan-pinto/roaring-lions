/**
 * GH-3108: which figures the ragdoll rig can carry, checked over every file a rigged unit can load, at build time.
 *
 * `rigFaults` (`ragdoll-rig.ts`) is the rule: a figure's bones are in metres (no scale on a node above them, on a bone or on
 * a bone above it), it has a body, and it has ONE trunk. A file that
 * breaks it gave the game its worst picture (GH-3106: a civilian's bones are in centimetres under a node scaled 0.01, so her
 * bodies were 1.5 mm thick and the physics threw them tens of metres). This spec walks every GLB under `art/meshes` that draws
 * a figure on bones, found on the disk, so a NEW file with such a node is red here before anyone sees it.
 *
 * The files that break the rule today are named below with their exact fault. Each is a named exemption with its demotion
 * built in: the day a file's fault changes or goes, this spec is red until its entry is changed or deleted.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import * as THREE from 'three';
import { instantiateMeshUnit } from '../units/mesh-unit';
import { buildFigures, drawnFigureRoots, figureLinks, rigFault, rigFaults } from './ragdoll-rig';
import { skinnedFiles, type SkinnedFile } from './ragdoll-throw-lib';

const CENTIMETRES = 'bones in units of 0.01 m, not metres (a scaled node above them)';
const THREE_PIECES = '3 unjoined bodies (the figure\'s root bone is its trunk, and a root is never a body)';
/** Every file the rig cannot carry, and all that is wrong with it. Nothing here may be offered to the ragdolls. */
const UNFIT: Readonly<Record<string, readonly string[]>> = {
  // GH-3106. Four Meshy figures: `Hips` under `Armature` scaled 0.01, and `Hips` is both the figure's root and its pelvis.
  'civilians/civilian_child.glb': [`Hips: ${CENTIMETRES}`, `Hips: ${THREE_PIECES}`],
  'civilians/civilian_woman.glb': [`Hips: ${CENTIMETRES}`, `Hips: ${THREE_PIECES}`],
  'civilians/farm_worker.glb': [`Hips: ${CENTIMETRES}`, `Hips: ${THREE_PIECES}`],
  'civilians/office_worker.glb': [`Hips: ${CENTIMETRES}`, `Hips: ${THREE_PIECES}`],
  // The Recon Dog: four legs hang from `dog_root` side by side, and its trunk and head are bound to that root.
  'ugv_recon_dog.glb': ['dog_root: 4 unjoined bodies (the figure\'s root bone is its trunk, and a root is never a body)'],
  // The RPG Bike: a machine and its riders on one root, no bone of which has a bone of its own.
  'moto_rpg.glb': ['m_root: no body (no bone under the figure\'s root has a bone of its own)'],
};

let files: SkinnedFile[];
let refused: string[];
beforeAll(async () => {
  ({ files, refused } = await skinnedFiles());
}, 120_000);

/**
 * GH-3130: the bones that have bones of their own and draw nothing, on them or below them: an arm that is part of the chest's mesh. As
 * bodies they were balls of 0.18 kg that turned at up to 252 rad/s (GH-3150 took the bodies away). By name, so that a new one is looked at.
 */
const DRAWS_NOTHING: Readonly<Record<string, readonly string[]>> = {
  'breach_team.glb': ['brc_cover_upperarm_L', 'brc_point_upperarm_L'],
  'digger_crew.glb': ['dig_upperarm_L', 'dig_upperarm_R', 'digw_upperarm_L', 'digw_upperarm_R'],
  'officer_fires.glb': ['sagi_upperarm_L', 'sagi_upperarm_R'],
  'sniper_team.glb': ['snp_a_upperarm_L', 'snp_a_upperarm_R', 'snp_b_upperarm_L', 'snp_b_upperarm_R'],
};

const faultsOf = (f: SkinnedFile): string[] => rigFaults(instantiateMeshUnit(f.template, f.file).root);

describe('GH-3108: every file a rigged unit can load is one the ragdoll rig can carry, or is named', () => {
  it('the walk finds the files: at least 31 that draw a figure on bones, none the template builder refuses', () => {
    expect(refused).toEqual([]);
    expect(files.length).toBeGreaterThanOrEqual(31);
    for (const name of ['inf_squad.glb', 'sarim_rifles.glb', ...Object.keys(UNFIT)]) expect(files.map((f) => f.file)).toContain(name);
  });

  it('no file outside the named ones has a fault: a new figure on a scaled node, in pieces or with no body, is refused here', () => {
    const bad = files.filter((f) => !(f.file in UNFIT)).flatMap((f) => faultsOf(f).map((fault) => `${f.file}: ${fault}`));
    expect(bad).toEqual([]);
    // And the rule read something: 25 files pass it today.
    expect(files.filter((f) => !(f.file in UNFIT)).length).toBeGreaterThanOrEqual(25);
  });

  it('every body is one that is drawn, and the arms that are not are these (GH-3130)', () => {
    const left: Record<string, string[]> = {};
    let bodies = 0;
    for (const f of files.filter((x) => !(x.file in UNFIT))) {
      const e = instantiateMeshUnit(f.template, f.file);
      // Read off the vertices themselves: a bone some vertex leans on, or one with such a bone below it.
      const seen = new Set<THREE.Object3D>();
      e.root.traverse((o) => {
        const mesh = o as THREE.SkinnedMesh;
        if (!mesh.isSkinnedMesh) return;
        const { skinIndex: J, skinWeight: W } = mesh.geometry.attributes;
        for (let i = 0; i < J.count; i++) for (let k = 0; k < 4; k++) if (W.getComponent(i, k) > 0) seen.add(mesh.skeleton.bones[J.getComponent(i, k)]);
      });
      const drawn = (b: THREE.Object3D): boolean => seen.has(b) || b.children.some(drawn);
      const links = drawnFigureRoots(e.root).flatMap((r) => figureLinks(r).map((l) => l.bone));
      const { driver } = buildFigures(e, f.template, { x: 0, y: 0, z: 0, yaw: 0 }, { entityId: 3, deathTick: 40, away: [1, 0] });
      expect(driver.bones.filter((b) => !drawn(b)).map((b) => b.name), `${f.file}: bodies that draw nothing`).toEqual([]);
      const out = links.filter((b) => !driver.bones.includes(b)).map((b) => b.name);
      if (out.length > 0) left[f.file] = out;
      bodies += driver.bones.length;
    }
    expect(left).toEqual(DRAWS_NOTHING);
    expect(bodies).toBeGreaterThan(400);
  });

  for (const [file, faults] of Object.entries(UNFIT)) {
    it(`${file} is unfit, for exactly: ${faults.map((f) => f.split(':')[1].trim().split(' (')[0]).join('; ')}`, () => {
      const f = files.find((x) => x.file === file);
      expect(f, `${file} is gone from art/meshes: delete its entry`).toBeDefined();
      if (f === undefined) return;
      // Demotion: when this goes red because the file was made sound, delete its entry (and see GH-3108 before civilians are
      // offered to the ragdolls again: that is the lead's call, on a picture).
      expect(faultsOf(f)).toEqual(faults);
      expect(rigFault(instantiateMeshUnit(f.template, f.file).root)).toBe(faults[0]);
    });
  }
});

describe('GH-3108: the rule, on figures built by hand', () => {
  /** root > f_root > pelvis > (thigh > shin, spine > head): a trunk and two limbs, bones in metres. */
  function figure(): { root: THREE.Group; holder: THREE.Group; froot: THREE.Bone; pelvis: THREE.Bone } {
    const bone = (name: string, parent: THREE.Object3D, y: number): THREE.Bone => {
      const b = new THREE.Bone();
      b.name = name;
      b.position.set(0, y, 0);
      parent.add(b);
      return b;
    };
    const root = new THREE.Group();
    root.scale.setScalar(1 / 3);
    const holder = new THREE.Group();
    root.add(holder);
    const froot = bone('f_root', holder, 0);
    const pelvis = bone('pelvis', froot, 0.9);
    bone('shin', bone('thigh', pelvis, -0.1), -0.4);
    bone('head', bone('spine', pelvis, 0.2), 0.4);
    return { root, holder, froot, pelvis };
  }

  it('a sound figure has no fault, at any size the unit is drawn', () => {
    const { root } = figure();
    expect(rigFaults(root)).toEqual([]);
    expect(rigFault(root)).toBeNull();
    root.scale.setScalar(2.5);
    expect(rigFaults(root)).toEqual([]);
  });

  it('a node scaled 0.01 above the bones: centimetres', () => {
    const { root, holder } = figure();
    holder.scale.setScalar(0.01);
    expect(rigFaults(root)).toEqual([`f_root: ${CENTIMETRES}`]);
  });

  it('a unit off by a hundredth is a fault; by a ten-thousandth, the size of a float, it is not', () => {
    const { root, holder } = figure();
    holder.scale.setScalar(1.01);
    expect(rigFaults(root)).toEqual(['f_root: bones in units of 1.01 m, not metres (a scaled node above them)']);
    holder.scale.setScalar(1.0001);
    expect(rigFaults(root)).toEqual([]);
    holder.scale.set(1, 1, 0.5);
    expect(rigFaults(root)).toHaveLength(1);
  });

  it('a scale on a bone, with no node scaled above the figure: named by the first bone it reaches', () => {
    const { root, froot, pelvis } = figure();
    pelvis.scale.setScalar(0.01);
    expect(rigFaults(root)).toEqual(['f_root: bone pelvis in units of 0.01 m, not metres (it, or a bone above it, is scaled)']);
    pelvis.scale.setScalar(1);
    // The root bone itself, at 0.6: live (`liveFigureRoots`), never a body, and every body under it is 0.6 of its size.
    froot.scale.setScalar(0.6);
    expect(rigFaults(root)).toEqual(['f_root: bone pelvis in units of 0.6 m, not metres (it, or a bone above it, is scaled)']);
    froot.scale.setScalar(1);
    // A limb alone: the trunk is sound and the thigh is not.
    const thigh = pelvis.children.find((c) => c.name === 'thigh')!;
    thigh.scale.set(1, 3, 1);
    expect(rigFaults(root)).toEqual(['f_root: bone thigh in units of 3 m, not metres (it, or a bone above it, is scaled)']);
    // A bone with no bone of its own is no body, and its scale is nobody's unit.
    thigh.scale.setScalar(1);
    thigh.children[0].scale.setScalar(0.01);
    expect(rigFaults(root)).toEqual([]);
  });

  it('limbs hung on the root itself: unjoined bodies', () => {
    const { root, froot, pelvis } = figure();
    for (const limb of [...pelvis.children]) froot.add(limb);
    // thigh and spine are bodies with no body above them; the pelvis, now a leaf, is none.
    expect(rigFaults(root)).toEqual([`f_root: 2 unjoined bodies (the figure's root bone is its trunk, and a root is never a body)`]);
  });

  it('a root whose bones have no bones of their own: no body', () => {
    const { root, pelvis } = figure();
    for (const limb of [...pelvis.children]) pelvis.remove(limb);
    expect(rigFaults(root)).toEqual(['f_root: no body (no bone under the figure\'s root has a bone of its own)']);
  });

  it('both at once are both named, the unit first; a figure that is not drawn is not read', () => {
    const { root, holder, froot, pelvis } = figure();
    holder.scale.setScalar(0.01);
    for (const limb of [...pelvis.children]) froot.add(limb);
    expect(rigFaults(root)).toHaveLength(2);
    expect(rigFault(root)).toBe(`f_root: ${CENTIMETRES}`);
    // A figure hidden as a squad's dead man is (scaled to nothing) is no figure the rig will build.
    froot.scale.setScalar(0);
    expect(rigFaults(root)).toEqual([]);
  });
});
