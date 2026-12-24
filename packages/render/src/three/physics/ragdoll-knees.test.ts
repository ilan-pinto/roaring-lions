/**
 * GH-3154: a dead man's knee bends one way, and no further than a leg folds. Read off the DRAWN bones of a settled man: the angle at
 * the knee between hip and ankle, 0 straight, more as the heel comes to the seat, less than 0 the wrong way.
 *
 * Its stops were 80 degrees either side of the pose he died in: a man who died on straight legs could lie with a knee 80 degrees
 * forwards, a kneeling one with a leg folded to 206.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { instantiateMeshUnit } from '../units/mesh-unit';
import { loadRapier, type Rapier } from './rapier';
import { buildFigures, drawnFigureRoots, figureLinks, groundPatch, rigFault, writePose } from './ragdoll-rig';
import { play, type Death } from './ragdoll-settle-lib';
import { skinnedFiles, type SkinnedFile } from './ragdoll-throw-lib';
import { MAX_STEPS, PHYSICS_STEP_MS, POSE_STRIDE, RagdollIncident } from './ragdoll-world';

const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const DEG = 180 / Math.PI;
/** A knee at rest, degrees. A real one folds to about 138 and straightens to 1 past straight; the rest is the solver's give. */
const STRAIGHT = -5;
const FOLDED = 145;

let R: Rapier;
let files: SkinnedFile[];
beforeAll(async () => {
  R = await loadRapier();
  files = (await skinnedFiles()).files.filter((f) => f.clips.includes('move') && rigFault(instantiateMeshUnit(f.template, f.file).root) === null);
}, 120_000);

/** One death, by its number: who he is and where the shot comes from. */
function die(f: SkinnedFile, clip: Death['clip'], k: number): { name: string; deg: number }[] {
  const e = instantiateMeshUnit(f.template, f.file);
  play(e, clip, 0.2);
  const bearing = 0.3 + (k * Math.PI) / 12;
  const { figures, driver } = buildFigures(e, f.template, AT, { entityId: 100 + k * 7, deathTick: 40, away: [Math.cos(bearing), Math.sin(bearing)] });
  const at = (b: THREE.Object3D): THREE.Vector3 => b.getWorldPosition(new THREE.Vector3());
  const turn = (b: THREE.Object3D): THREE.Quaternion => b.getWorldQuaternion(new THREE.Quaternion());
  // Every leg of two bones and a foot, and his right-hand side as his thigh carries it.
  const legs = drawnFigureRoots(e.root).flatMap((root) => {
    const right = new THREE.Vector3(0, 0, 1).applyQuaternion(turn(root.parent ?? e.root));
    return figureLinks(root).filter((l) => l.bone.name.includes('_shin_')).map((l) => {
      const thigh = l.bone.parent!;
      const foot = l.bone.children.find((c) => c.name.includes('_foot_'))!;
      return { thigh, shin: l.bone, foot, right: right.clone().applyQuaternion(turn(thigh).invert()) };
    });
  });
  const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
  const end = MAX_STEPS * PHYSICS_STEP_MS + 1;
  inc.advanceTo(end);
  writePose(driver, inc.poseAt(end, new Float64Array(inc.bodyCount * POSE_STRIDE)));
  e.root.updateMatrixWorld(true);
  return legs.map(({ thigh, shin, foot, right }) => {
    const across = right.clone().applyQuaternion(turn(thigh));
    const upper = at(shin).sub(at(thigh)).projectOnPlane(across);
    const lower = at(foot).sub(at(shin)).projectOnPlane(across);
    const deg = Math.atan2(lower.clone().cross(upper).dot(across), upper.dot(lower)) * DEG;
    // Past 180 folded reads as past 180 the other way: no leg here ever went 100 degrees forwards.
    return { name: shin.name, deg: deg < -100 ? deg + 360 : deg };
  });
}

describe('a dead man\'s knees (GH-3154)', () => {
  // The worst of 1,896 deaths pushed at 0.5 m/s, by what the worst knee read on 24 Dec with the old stops.
  for (const [file, clip, k, was] of [
    ['charge_squad.glb', 'idle', 6, 'was 80 forwards'],
    ['manpad_team.glb', 'idle', 17, 'was 80 forwards'],
    ['inf_medic_squad.glb', 'idle', 15, 'was 80 forwards'],
    ['militia_cell.glb', 'kneel', 4, 'was folded to 206'],
    ['sarim_rifles.glb', 'kneel', 3, 'was folded to 206'],
    ['inf_medic_squad.glb', 'kneel', 4, 'was folded to 204'],
  ] as const) it(`${file}, ${clip}, death ${k} (${was})`, () => {
    const knees = die(files.find((f) => f.file === file)!, clip, k);
    // The MANPAD Team stands one man, the others two or more.
    expect(knees.length).toBeGreaterThanOrEqual(file === 'manpad_team.glb' ? 2 : 4);
    for (const { name, deg } of knees) {
      expect.soft(deg, `${name}, degrees`).toBeGreaterThan(STRAIGHT);
      expect.soft(deg, `${name}, degrees`).toBeLessThan(FOLDED);
    }
  });

  it('every team, standing, in mid-stride and on one knee, shot from four sides', () => {
    const bad: string[] = [];
    const teams = new Set<string>();
    let knees = 0;
    for (const f of files) {
      for (const clip of ['idle', 'move', 'kneel'] as const) {
        if (!f.template.clips.has(clip)) continue;
        for (const k of [0, 6, 12, 18]) {
          for (const { name, deg } of die(f, clip, k)) {
            knees++;
            teams.add(f.file);
            if (deg < STRAIGHT || deg > FOLDED) bad.push(`${name} ${clip} ${k}: ${deg.toFixed(0)}`);
          }
        }
      }
    }
    // The three officers' legs are one bone each.
    expect(teams.size).toBe(20);
    expect(knees).toBe(824);
    expect(bad).toEqual([]);
  }, 120_000);

  it('a knee has the whole of its bend and no more, wherever in it he died; nothing else has stops of its own', () => {
    let knees = 0;
    for (const f of files) {
      for (const clip of ['idle', 'move', 'kneel'] as const) {
        if (!f.template.clips.has(clip)) continue;
        const e = instantiateMeshUnit(f.template, f.file);
        play(e, clip, 0.2);
        const { figures, driver } = buildFigures(e, f.template, AT, { entityId: 9, deathTick: 40, away: [1, 0] });
        let i = 0;
        for (const b of figures.flatMap((g) => g.bodies)) {
          const name = driver.bones[i++].name;
          if (!name.includes('_shin_')) {
            expect(b.bend, name).toBeUndefined();
            continue;
          }
          knees++;
          const [least, most] = b.bend!;
          expect(least, name).toBeLessThanOrEqual(0);
          expect(most, name).toBeGreaterThanOrEqual(0);
          expect((most - least) * DEG, `${f.file} ${clip} ${name}: degrees from stop to stop`).toBeCloseTo(138, 0);
        }
      }
    }
    expect(knees).toBe(206);
  });
});
