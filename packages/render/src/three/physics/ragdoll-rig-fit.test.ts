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
import { rigFault, rigFaults } from './ragdoll-rig';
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
