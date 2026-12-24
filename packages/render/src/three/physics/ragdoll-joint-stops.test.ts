/**
 * GH-3154, GH-3171: a dead man's knee and his elbow bend one way, and no further than a limb folds. Read off the DRAWN bones of a settled man:
 * the angle at the joint, 0 straight, more as heel comes to seat or hand to shoulder, less than 0 the wrong way.
 *
 * Their stops were 80 degrees either side of the pose he died in: a man who died on straight legs could lie with a knee 80 degrees
 * forwards, a kneeling one with a leg folded to 206. An elbow turned about an axis across the man too, not across his arm, and rested 64 degrees
 * the wrong way or folded to 215.
 *
 * GH-3169: and his thigh lies no further behind him than a hip goes. Its stops were 57 degrees either way about the world's own axes.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { instantiateMeshUnit } from '../units/mesh-unit';
import { loadRapier, type Rapier } from './rapier';
import { buildFigures, drawnFigureRoots, figureLinks, foldRoom, elbowAxis, groundPatch, hipJoint, rigFault, writePose } from './ragdoll-rig';
import { play, type Death } from './ragdoll-settle-lib';
import { skinnedFiles, type SkinnedFile } from './ragdoll-throw-lib';
import { MAX_STEPS, PHYSICS_STEP_MS, POSE_STRIDE, RagdollIncident } from './ragdoll-world';

const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const DEG = 180 / Math.PI;
/** A knee or an elbow at rest, degrees. Real ones fold to about 138 and 145 and straighten to 1 past straight; the rest is the solver's give under a man's weight
 *  (the most here is 146, a Charge Squad man killed pinned; the old stops let a leg fold to 206). */
const STRAIGHT = -5;
const FOLDED = 150;
/** The rebuilt Anti-Tank Team's `pinned` clip draws the gunner's left knee folded to 157 degrees (its old file: 119), and a dead man
 *  keeps what he was drawn at. Its art's to answer: once that knee is drawn within a real fold, the check below fails and this goes. */
const DRAWN_PAST = { file: 'at_team.glb', clip: 'pinned', bone: 'at_fire_shin_L', deg: 157 } as const;
const drawnPast = (file: string, clip: string, name: string): boolean => file === DRAWN_PAST.file && clip === DRAWN_PAST.clip && name === DRAWN_PAST.bone;

/** A bone at a place, for a limb by hand. */
function bone(x: number, y: number, z: number): THREE.Bone {
  const b = new THREE.Bone();
  b.position.set(x, y, z);
  b.updateMatrixWorld(true);
  return b;
}

let R: Rapier;
let files: SkinnedFile[];
beforeAll(async () => {
  R = await loadRapier();
  files = (await skinnedFiles()).files.filter((f) => f.clips.includes('move') && rigFault(instantiateMeshUnit(f.template, f.file).root) === null);
}, 120_000);

/** A limb of two bones and a hand or a foot, and the axis it folds about, as its upper bone carries it. */
interface Limb { readonly arm: boolean; readonly upper: THREE.Object3D; readonly lower: THREE.Object3D; readonly end: THREE.Object3D; readonly folds: THREE.Vector3 }
const at = (b: THREE.Object3D): THREE.Vector3 => b.getWorldPosition(new THREE.Vector3());
const turn = (b: THREE.Object3D): THREE.Quaternion => b.getWorldQuaternion(new THREE.Quaternion());

/** The legs of a man, and the arms that have an elbow. A leg folds against his right hand. An arm folds in the plane he died with it bent
 *  in; one drawn all but straight (under 15 degrees) as his right hand would have it. */
function limbsOf(root: THREE.Bone, unit: THREE.Object3D): Limb[] {
  const right = new THREE.Vector3(0, 0, 1).applyQuaternion(turn(root.parent ?? unit));
  return figureLinks(root).filter((l) => l.hinge).map((l) => {
    const arm = l.bone.name.includes('_forearm_');
    const upper = l.bone.parent!;
    const end = l.bone.children.find((c) => c.name.includes(arm ? '_hand_' : '_foot_'))!;
    const a = at(l.bone).sub(at(upper)).normalize();
    const n = a.clone().cross(at(end).sub(at(l.bone)).normalize());
    const folds = !arm ? right.clone().negate() : n.length() > 0.259 ? n.normalize() : right.clone().projectOnPlane(a).normalize();
    return { arm, upper, lower: l.bone, end, folds: folds.applyQuaternion(turn(upper).invert()) };
  });
}

/** One death, by its number: who he is and where the shot comes from. */
function die(f: SkinnedFile, clip: Death['clip'], k: number, turned = 0): { limbs: { name: string; arm: boolean; deg: number }[]; hips: number[] } {
  const e = instantiateMeshUnit(f.template, f.file);
  play(e, clip, 0.2);
  // The group a squad's man stands in is what turns him about.
  for (const root of drawnFigureRoots(e.root)) if (root.parent !== e.root) root.parent!.rotateY(turned);
  const bearing = 0.3 + (k * Math.PI) / 12;
  const { figures, driver } = buildFigures(e, f.template, AT, { entityId: 100 + k * 7, deathTick: 40, away: [Math.cos(bearing), Math.sin(bearing)] });
  const limbs = drawnFigureRoots(e.root).flatMap((root) => limbsOf(root, e.root));
  // Each thigh against the trunk it hangs from: forward and down as the pelvis carried them when he stood.
  const thighs = drawnFigureRoots(e.root).flatMap((root) => {
    const links = figureLinks(root);
    const facing = turn(root.parent ?? e.root);
    const pelvis = links[0].bone;
    const [ahead, down] = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0)].map((v) => v.applyQuaternion(facing).applyQuaternion(turn(pelvis).invert()));
    return links.filter((l) => !l.hinge && l.parent === 0 && l.bone.name.includes('_thigh')).map((l) => ({ pelvis, thigh: l.bone, knee: links.find((m) => m.hinge && links[m.parent] === l)?.bone ?? l.shapeBones[1], ahead, down }));
  });
  const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
  const end = MAX_STEPS * PHYSICS_STEP_MS + 1;
  inc.advanceTo(end);
  writePose(driver, inc.poseAt(end, new Float64Array(inc.bodyCount * POSE_STRIDE)));
  e.root.updateMatrixWorld(true);
  const hips = thighs.map(({ pelvis, thigh, knee, ahead, down }) => {
    const leg = at(knee).sub(at(thigh)).applyQuaternion(turn(pelvis).invert());
    const deg = Math.atan2(leg.dot(ahead), leg.dot(down)) * DEG;
    // Folded up past his own chest, not 180 behind him.
    return deg < -135 ? deg + 360 : deg;
  });
  const bends = limbs.map((l) => {
    const axis = l.folds.clone().applyQuaternion(turn(l.upper));
    const a = at(l.lower).sub(at(l.upper)).projectOnPlane(axis);
    const b = at(l.end).sub(at(l.lower)).projectOnPlane(axis);
    const deg = Math.atan2(a.clone().cross(b).dot(axis), a.dot(b)) * DEG;
    // Past 180 folded reads as past 180 the other way: no limb here ever went 100 degrees the wrong way.
    return { name: l.lower.name, arm: l.arm, deg: deg < -100 ? deg + 360 : deg };
  });
  return { limbs: bends, hips };
}

describe('a dead man\'s hips (GH-3169)', () => {
  // Of 1,896 deaths pushed at 0.5 m/s, the worst four files' worst, by how far behind him a thigh lay on 24 Dec with the old stops. (A Mortar Team's worst was 89 and is 45
  // yet: one of those counted below.) `back`: how far behind him the thigh may lie now. 25 for all but one named exception (the
  // factory manager, 24 Dec): on GH-3133's ATGM Cell this death starts from another pose, and the soft stop lets a thigh 29 back.
  for (const [file, clip, k, was, back] of [
    ['manpad_team.glb', 'idle', 7, 99, 25],
    ['mortar_crew.glb', 'idle', 5, 96, 25],
    ['atgm_cell.glb', 'idle', 15, 88, 30],
    ['at_nlos_team.glb', 'move', 22, 86, 25],
  ] as const) it(`${file}, ${clip}, death ${k} (a thigh was ${was} degrees behind him)`, () => {
    const { hips } = die(files.find((f) => f.file === file)!, clip, k);
    expect(hips.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...hips), 'degrees, less than 0 behind him').toBeGreaterThan(-back);
    if (back > 25) expect(Math.min(...hips), 'the exception is spent: delete it').toBeLessThanOrEqual(-25);
  });

  it('of every team, killed standing, in mid-stride, on one knee and pinned, few thighs lie behind him', () => {
    let all = 0;
    let behind = 0;
    for (const f of files) {
      for (const clip of ['idle', 'move', 'kneel', 'pinned'] as const) {
        if (!f.template.clips.has(clip)) continue;
        for (const k of [0, 6, 12, 18]) {
          for (const deg of die(f, clip, k).hips) {
            all++;
            if (deg < -20) behind++;
          }
        }
      }
    }
    expect(all).toBe(1352);
    // It was 254 of them, and is 51. What is left is the solver's: a man's own weight on a leg bent back under him, and a leg turned out to the side.
    expect(behind).toBeLessThan(70);
  }, 120_000);

  it('a man turned about in his squad bends his hips his own way, not his team\'s', () => {
    // About his team's right hand instead of his own: 8, 2 and 5 thighs behind him.
    for (const file of ['inf_squad.glb', 'charge_squad.glb', 'militia_cell.glb']) {
      const f = files.find((x) => x.file === file)!;
      const hips = [0, 6, 12, 18].flatMap((k) => die(f, 'idle', k, -1.6).hips);
      expect(hips.length, file).toBeGreaterThanOrEqual(16);
      expect(hips.filter((deg) => deg < -20).map(Math.round), `${file}: degrees, less than 0 behind him`).toEqual([]);
    }
  });

  it('the hip of one leg by hand: 9.5 degrees back and 120 forward of a leg hanging down, whichever leg, and what he was drawn at is his to keep', () => {
    const right = new THREE.Vector3(0, 0, 1);
    // He faces +x: hip at the side `z`, knee `deg` forward of straight down and `out` to the side.
    const joint = (deg: number, z: number, out = 0): { from: number; to: number; now: number } => {
      const { turned, bend } = hipJoint(bone(0, 1, z), bone(0.4 * Math.sin(deg / DEG), 1 - 0.4 * Math.cos(deg / DEG), z + out), right);
      const [from, to] = bend.map((x) => Math.round((deg + (x - turned) * DEG) * 1000) / 1000);
      return { from, to, now: Math.round(turned * DEG * 1000) / 1000 };
    };
    // The middle of the range is 55.25 forward.
    expect(joint(0, 0.1)).toEqual({ from: -9.5, to: 120, now: -55.25 });
    expect(joint(90, -0.1)).toEqual({ from: -9.5, to: 120, now: 34.75 });
    expect(joint(30, 0.1, 0.3)).toEqual({ from: -9.5, to: 120, now: -25.25 });
    expect(joint(-25, 0.1)).toEqual({ from: -25, to: 120, now: -80.25 });
    expect(joint(130, 0.1)).toEqual({ from: -9.5, to: 130, now: 74.75 });
  });
});

describe('a dead man\'s knees and elbows (GH-3154, GH-3171)', () => {
  // The worst of 1,896 deaths pushed at 0.5 m/s, by what the worst knee read on 24 Dec with the old stops.
  for (const [file, clip, k, was] of [
    ['charge_squad.glb', 'idle', 6, 'was 80 forwards'],
    ['manpad_team.glb', 'idle', 17, 'was 80 forwards'],
    ['inf_medic_squad.glb', 'idle', 15, 'was 80 forwards'],
    ['militia_cell.glb', 'kneel', 4, 'was folded to 206'],
    ['sarim_rifles.glb', 'kneel', 3, 'was folded to 206'],
    ['inf_medic_squad.glb', 'kneel', 4, 'was folded to 204'],
    // The re-exported Sarim Rifles, whose heavier head loads a folded leg harder than the solver's four passes hold. `move` 6
    // goes red without `holdKnees`; the two `kneel` rows since GH-3171 only without its later rounds too.
    ['sarim_rifles.glb', 'move', 6, 'was folded to 169'],
    ['sarim_rifles.glb', 'kneel', 0, 'was folded to 164'],
    ['sarim_rifles.glb', 'kneel', 5, 'was folded to 158'],
    ['mortar_team.glb', 'idle', 14, 'an elbow was 63 the wrong way'],
    ['inf_squad.glb', 'idle', 19, 'an elbow was 22 the wrong way'],
    ['mortar_team.glb', 'move', 7, 'an elbow was folded to 215'],
    ['yahalom_squad.glb', 'kneel', 8, 'an elbow was folded to 210'],
    ['inf_squad.glb', 'kneel', 13, 'an elbow was folded to 202'],
    ['demo_squad.glb', 'idle', 5, 'an elbow was folded to 185'],
  ] as const) it(`${file}, ${clip}, death ${k} (${was})`, () => {
    const { limbs } = die(files.find((f) => f.file === file)!, clip, k);
    // The MANPAD Team stands one man, the others two or more.
    expect(limbs.length).toBeGreaterThanOrEqual(file === 'manpad_team.glb' ? 2 : 4);
    for (const { name, deg } of limbs) {
      expect.soft(deg, `${name}, degrees`).toBeGreaterThan(STRAIGHT);
      expect.soft(deg, `${name}, degrees`).toBeLessThan(FOLDED);
    }
  });

  it('every team, standing, in mid-stride, on one knee and pinned, shot from four sides', () => {
    const bad: string[] = [];
    const teams = new Set<string>();
    let knees = 0;
    let elbows = 0;
    for (const f of files) {
      for (const clip of ['idle', 'move', 'kneel', 'pinned'] as const) {
        if (!f.template.clips.has(clip)) continue;
        for (const k of [0, 6, 12, 18]) {
          for (const { name, arm, deg } of die(f, clip, k).limbs) {
            if (arm) elbows++;
            else knees++;
            if (!arm) teams.add(f.file);
            const most = drawnPast(f.file, clip, name) ? DRAWN_PAST.deg + 1 : FOLDED;
            if (deg < STRAIGHT || deg > most) bad.push(`${name} ${clip} ${k}: ${deg.toFixed(0)}`);
          }
        }
      }
    }
    // The three officers' legs are one bone each.
    expect(teams.size).toBe(20);
    expect(knees).toBe(1088);
    // Five teams' arms have an elbow: the rebuilt Anti-Tank Team (GH-2955) joined the four.
    expect(elbows).toBe(360);
    expect(bad).toEqual([]);
  }, 120_000);

  it('only a knee can ask for the extra solver rounds: an elbow past its stop is left to the ordinary ones', () => {
    const f = files.find((x) => x.file === 'inf_squad.glb')!;
    const e = instantiateMeshUnit(f.template, f.file);
    play(e, 'idle', 0.2);
    const { figures, driver } = buildFigures(e, f.template, AT, { entityId: 9, deathTick: 40, away: [1, 0] });
    const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
    const watched = (inc as unknown as { knees: { shin: number }[] }).knees.map((k) => driver.bones[k.shin].name);
    const shins = driver.bones.map((b) => b.name).filter((n) => n.includes('_shin_'));
    expect(shins.length).toBeGreaterThanOrEqual(4);
    expect(driver.bones.filter((b) => b.name.includes('_forearm_')).length).toBeGreaterThanOrEqual(4);
    expect(watched.sort()).toEqual(shins.sort());
    inc.dispose();
  });

  it('a man turned about in his squad bends them his own way, not his team\'s', () => {
    for (const file of ['inf_squad.glb', 'mortar_team.glb', 'charge_squad.glb', 'militia_cell.glb']) {
      const f = files.find((x) => x.file === file)!;
      for (const k of [0, 6, 12, 18]) {
        for (const { name, deg } of die(f, 'idle', k, 1.6).limbs) {
          expect.soft(deg, `${name}, death ${k}, degrees`).toBeGreaterThan(STRAIGHT);
          expect.soft(deg, `${name}, death ${k}, degrees`).toBeLessThan(FOLDED);
        }
      }
    }
  });

  it('the stops of one leg by hand: bent 30 degrees it may straighten by 30 and fold by 108, whichever way its hinge points', () => {
    // He faces +x, his right hand at +z; the foot is 30 degrees back; hip and foot are both out to one side, which bends no knee.
    const [hip, knee, foot] = [bone(0, 1, 0.3), bone(0, 0.5, 0), bone(-0.5 * Math.sin(30 / DEG), 0.5 - 0.5 * Math.cos(30 / DEG), 0.3)];
    const folds = new THREE.Vector3(0, 0, -1);
    const deg = (z: number): number[] => foldRoom(hip, { bone: knee, shapeBones: [knee, foot] }, new THREE.Vector3(0, 0, z), folds, 138 / DEG).map((r) => Math.round(r * DEG * 1000) / 1000);
    expect(deg(1)).toEqual([-108, 30]);
    expect(deg(-1)).toEqual([-30, 108]);
  });

  it('the axis of one elbow by hand: square to the arm, the way the hand comes up; his right hand\'s for a straight arm', () => {
    const right = new THREE.Vector3(0, 0, 1);
    const [shoulder, elbow] = [bone(0, 1.4, 0), bone(0, 1.1, 0)];
    const axis = (hand: THREE.Bone, from = shoulder, joint = elbow): number[] | null => elbowAxis(from, { bone: joint, shapeBones: [joint, hand] }, right)?.toArray().map((x) => Math.round(x * 1000) / 1000 + 0) ?? null;
    // He faces +x: his hand held out before him, and across his chest to the left.
    expect(axis(bone(0.3, 1.1, 0))).toEqual([0, 0, 1]);
    expect(axis(bone(0, 1.1, -0.3))).toEqual([1, 0, 0]);
    // Bent 5 degrees that same way, and the whole arm straight out to his right.
    expect(axis(bone(0, 1.1 - 0.3 * Math.cos(5 / DEG), -0.3 * Math.sin(5 / DEG)))).toEqual([0, 0, 1]);
    expect(axis(bone(0, 1.4, 0.6), shoulder, bone(0, 1.4, 0.3))).toBeNull();
  });

  it('a knee and an elbow have the whole of their bend and no more, wherever in it he died; nothing else has stops of its own', () => {
    let knees = 0;
    let elbows = 0;
    let hips = 0;
    for (const f of files) {
      for (const clip of ['idle', 'move', 'kneel', 'pinned'] as const) {
        if (!f.template.clips.has(clip)) continue;
        const e = instantiateMeshUnit(f.template, f.file);
        play(e, clip, 0.2);
        const { figures, driver } = buildFigures(e, f.template, AT, { entityId: 9, deathTick: 40, away: [1, 0] });
        let i = 0;
        for (const b of figures.flatMap((g) => g.bodies)) {
          const name = driver.bones[i++].name;
          const arm = name.includes('_forearm_') && b.hinge !== null;
          if (!name.includes('_shin_') && !arm) {
            expect(b.bend, name).toBeUndefined();
            expect(b.ball !== undefined, `${f.file} ${name}: a hip's stops`).toBe(name.includes('_thigh'));
            if (b.ball) hips++;
            continue;
          }
          if (arm) elbows++;
          else knees++;
          const [least, most] = b.bend!;
          expect(least, name).toBeLessThanOrEqual(0);
          expect(most, name).toBeGreaterThanOrEqual(0);
          // One mortarman's arm is all but straight, and past it by a hair about the axis his right hand gives: he may keep that.
          expect((most - least) * DEG, `${f.file} ${clip} ${name}: degrees from stop to stop`).toBeCloseTo(
            drawnPast(f.file, clip, name) ? DRAWN_PAST.deg : name === 'mtr_crew0_forearm_R' && clip === 'move' ? 150 : arm ? 145 : 138, 0);
        }
      }
    }
    expect(knees).toBe(272);
    expect(elbows).toBe(90);
    // And the three officers' legs of one bone.
    expect(hips).toBe(338);
  });
});
