/**
 * The Sarim Heavy MG Team's clips (GH-2802 plan section 6): `idle`, `fire`, `move` and `moveFire`, over the pre-motion
 * file `tools/units/hmg_team_build.py` writes. `down` and `wreck` stay the militia's corpses, moved to where each man
 * stood; `pinned` is the ordinary pass's huddle, built from the new idle after this step.
 *
 *  - Standing, the gunner (`hmg_gun`) is braced behind the gun, one foot ahead, holding both spade grips and looking
 *    along the sights; the gun is on its tripod at 1.40 m. The loader (`hmg_load`) kneels on the gun's left beside the
 *    spare box, a hand on the belt that runs from the feed down to it.
 *  - Marching, the gunner has the gun on his right shoulder with his right hand on the barrel; the loader has the folded
 *    tripod on his left shoulder, a hand on one leg, and the box hanging from his right hand. The legs are the stride
 *    step's own planted walk.
 *  - Firing, the gun on the tripod kicks back `RECOIL_M` every `SHOT_S` and the gunner's hands go with it.
 *
 * A man's right is +Z. These figures' own `_L`/`_R` names do not say which side a limb is on, so every side here is
 * read from the rest pose.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Animation, Document, Node } from '@gltf-transform/core';
import { CREW_GRIP_GAP_M, SHOULDER_REACH_M } from './crew-fire';
import { shiftNode } from './edit';
import { moveVertices, rebuildBinds, verifyBinds } from './formation';
import { handPoint, rotateWorld, twoBoneIK } from './hold';
import { footWorld, kneelBody, kneelerOf, legIK, legOf, writeClip } from './kneel';
import { add, deg, len, qaxis, qconj, qrot, scale, sub, type Q, type V3, type Xf } from './math';
import { carry, denseTimes, restVertices, Rig, tracksOf, type Pose, type RestVertex } from './rig';

const MEN = ['hmg_gun', 'hmg_load'] as const;
type Man = (typeof MEN)[number];

/** Where each man stands or kneels to serve the gun, [x, z]; the gun's axis is z = 0 and its socket x = 0.45. */
export const STATION: Readonly<Record<Man, readonly [number, number]>> = { hmg_gun: [-0.37, 0], hmg_load: [-0.02, -0.82] };
/** Where each walks: a short file, the gunner in front. */
export const MARCH: Readonly<Record<Man, readonly [number, number]>> = { hmg_gun: [0.2, 0.16], hmg_load: [-0.42, -0.2] };
/** Where the carried gun meets the shoulder, in the gun's frame (`hmg_team_build.py`'s GUN_BALANCE). */
export const GUN_BALANCE: V3 = [0.2, 0.195, 0];
/** How far the gun's underside is below its bore where it rides the shoulder: the gun rests ON the man. */
const BARREL_RADIUS_M = 0.064;
export const CARRY_GUN_PITCH_DEG = 10;
export const CARRY_TRIPOD_PITCH_DEG = -20;
export const RECOIL_M = 0.008;
/** The gunner's brace: hips down and forward, the foot on his own left ahead and the other behind, trunk leaning in. */
export const STANCE = { drop: 0.055, forward: 0.03, frontFoot: 0.24, rearFoot: -0.16, leanDeg: 14, headDeg: -7 } as const;
export const SHOT_S = 0.2;
export const FIRE_S = 1.0;
export const HMG_FPS = 30;

interface Points {
  readonly gun: { readonly grip_l: V3; readonly grip_r: V3; readonly barrel_hold: V3 };
  readonly folded: { readonly shoulder: V3; readonly leg_hold: V3 };
  readonly tripod: { readonly socket: V3 };
  readonly belt: { readonly hold: V3 };
}

const readPoints = (): Points =>
  JSON.parse(readFileSync(fileURLToPath(new URL('../../../../art/parts/hmg_team/points.json', import.meta.url)), 'utf8')) as Points;

/** One arm: its two bones, where its hand closes at rest, and which way it is (+1 the man's right). */
interface Arm {
  readonly upper: Node;
  readonly fore: Node;
  readonly hand: V3;
  readonly side: 1 | -1;
}

interface Crew {
  readonly rig: Rig;
  readonly arms: Readonly<Record<Man, { right: Arm; left: Arm }>>;
  /** Height of the shoulder's top over the shoulder joint, at rest, on the loaded side. */
  readonly seat: Readonly<Record<Man, number>>;
  readonly verts: readonly RestVertex[];
  readonly points: Points;
}

function crewOf(doc: Document): Crew {
  const rig = new Rig(doc);
  const verts = restVertices(rig);
  const arms = {} as Record<Man, { right: Arm; left: Arm }>;
  const seat = {} as Record<Man, number>;
  for (const man of MEN) {
    const z = (s: 'L' | 'R'): number => rig.restWorld.get(rig.node(`${man}_upperarm_${s}`))!.t[2];
    const right = z('L') > z('R') ? 'L' : 'R';
    const arm = (s: 'L' | 'R', side: 1 | -1): Arm => {
      const fore = rig.node(`${man}_forearm_${s}`);
      return { upper: rig.node(`${man}_upperarm_${s}`), fore, hand: handPoint(rig, [...verts], fore), side };
    };
    arms[man] = { right: arm(right, 1), left: arm(right === 'L' ? 'R' : 'L', -1) };
    // The gunner loads his right shoulder, the loader his left.
    const loaded = man === 'hmg_gun' ? arms[man].right : arms[man].left;
    const joint = rig.restWorld.get(loaded.upper)!.t;
    const inward = -loaded.side * 0.05;
    const own = new Set<Node>([rig.node(`${man}_spine`), loaded.upper]);
    // The gun's receiver lies back over his shoulder blade; the tripod touches at one point.
    const back = man === 'hmg_gun' ? 0.2 : 0.07;
    const top = verts
      .filter((v) => v.role === 'uniform' && own.has(v.joint) && v.p[0] - joint[0] > -back && v.p[0] - joint[0] < 0.08 && Math.abs(v.p[2] - joint[2] - inward) < 0.05)
      .reduce((m, v) => Math.max(m, v.p[1]), -Infinity);
    if (!Number.isFinite(top)) throw new Error(`hmg: no shoulder top on ${man}`);
    seat[man] = top - joint[1];
  }
  return { rig, arms, seat, verts, points: readPoints() };
}

/** Put a man's hand on `target`, sliding the shoulder up to `SHOULDER_REACH_M` toward it. Returns how far it is left. */
function reach(c: Crew, pose: Pose, arm: Arm, target: V3, pole: V3 = [-0.4, -1, 0.7 * arm.side]): number {
  const { rig } = c;
  const S = rig.worldOf(arm.upper, pose).t;
  const E = rig.worldOf(arm.fore, pose).t;
  const H = carry(rig, (n) => rig.worldOf(n, pose), arm.fore, arm.hand);
  const span = (len(sub(E, S)) + len(sub(H, E))) * 0.97;
  const d = sub(target, S);
  const short = Math.min(SHOULDER_REACH_M, len(d) - span);
  if (short > 0) {
    const parent = rig.worldOf(rig.parent.get(arm.upper)!, pose);
    const slide = qrot(qconj(parent.r), scale(d, short / len(d)));
    const cur = pose.get(arm.upper)!;
    pose.set(arm.upper, { ...cur, t: add(cur.t, slide) });
  }
  return twoBoneIK(rig, pose, arm.upper, arm.fore, arm.hand, target, pole);
}

/** As `reach`, refused when the hand is further than `CREW_GRIP_GAP_M` from what it holds. */
function hold(c: Crew, pose: Pose, arm: Arm, target: V3, what: string, pole?: V3): number {
  const gap = reach(c, pose, arm, target, pole);
  if (gap > CREW_GRIP_GAP_M) throw new Error(`hmg: ${what} is ${(gap * 1000).toFixed(0)} mm out of reach`);
  return gap;
}

/** A man's living joints back to their rest turn and place (the corpse and every scale stay as the pose has them). */
function toRest(c: Crew, pose: Pose, man: Man): void {
  for (const n of c.rig.nodes) {
    if (!n.getName().startsWith(`${man}_`) || n.getName().startsWith(`${man}_death`)) continue;
    const rest = c.rig.rest.get(n)!;
    const cur = pose.get(n)!;
    // The root keeps the clip's height, which the ground step set, a micron up: with the legs back at rest the soles
    // otherwise land a few femtometres under the ground, and the ground gates read that as below it.
    const t: V3 = n.getName() === `${man}_root` ? [rest.t[0], cur.t[1] + 1e-6, rest.t[2]] : [...rest.t];
    pose.set(n, { t, r: [...rest.r] as Q, s: cur.s });
  }
}

/**
 * The brace (the manager, 23 Dec): hips down and a little forward, one foot ahead and one behind, both flat. The man's
 * legs must already be at rest.
 */
function brace(c: Crew, pose: Pose, man: Man): void {
  const { rig } = c;
  const pelvis = rig.node(`${man}_pelvis`);
  const root = rig.worldOf(rig.node(`${man}_root`), pose);
  const d = qrot(qconj(root.r), [STANCE.forward, -STANCE.drop, 0]);
  pose.set(pelvis, { ...pose.get(pelvis)!, t: add(pose.get(pelvis)!.t, d) });
  const z = (s: 'L' | 'R'): number => rig.restWorld.get(rig.node(`${man}_foot_${s}`))!.t[2];
  const rear = z('L') > z('R') ? 'L' : 'R';
  for (const s of ['L', 'R'] as const) {
    const leg = legOf(rig, man, s);
    const ankle = rig.worldOf(leg.foot, pose).t;
    const to: V3 = [leg.ankleRest[0] + (s === rear ? STANCE.rearFoot : STANCE.frontFoot), ankle[1] + STANCE.drop, leg.ankleRest[2]];
    legIK(rig, pose, leg, to, [1, 0, 0]);
    footWorld(rig, pose, leg, [0, 0, 0, 1]);
  }
}

const Z: V3 = [0, 0, 1];
const Y: V3 = [0, 1, 0];
/** Lean forward (toward +X) by `d` degrees. */
const lean = (c: Crew, pose: Pose, node: string, d: number): void => rotateWorld(c.rig, pose, c.rig.node(node), qaxis(Z, deg(-d)));

interface Standing {
  /** How far back the gun is, metres. */
  readonly kick: number;
  /** A slow breath, degrees. */
  readonly breath: number;
}

/** The gun manned: the pose of `idle` and `fire` at one instant. Returns the worst hand-to-grip distance. */
function manned(c: Crew, pose: Pose, at: Standing): number {
  const { rig, points } = c;
  const depGun = rig.node('prop_gun');
  const rest = rig.rest.get(depGun)!;
  pose.set(depGun, { ...pose.get(depGun)!, t: [rest.t[0] - at.kick, rest.t[1], rest.t[2]] });
  const socket = add(rig.worldOf(rig.node('prop'), pose).t, points.tripod.socket);
  const onGun = (p: V3): V3 => add(socket, [p[0] - at.kick, p[1], p[2]]);

  toRest(c, pose, 'hmg_gun');
  brace(c, pose, 'hmg_gun');
  lean(c, pose, 'hmg_gun_spine', STANCE.leanDeg - at.breath - at.kick * 100);
  // the head comes back up, to look along the gun
  lean(c, pose, 'hmg_gun_head', STANCE.headDeg);
  const gun = c.arms.hmg_gun;
  const worst = Math.max(
    hold(c, pose, gun.right, onGun(points.gun.grip_r), 'the gunner\'s right grip'),
    hold(c, pose, gun.left, onGun(points.gun.grip_l), 'the gunner\'s left grip')
  );

  toRest(c, pose, 'hmg_load');
  kneelBody(rig, pose, kneelerOf(rig, 'hmg_load', c.verts));
  lean(c, pose, 'hmg_load_spine', 14 + at.breath);
  rotateWorld(rig, pose, rig.node('hmg_load_head'), qaxis(Y, deg(-20)));
  const load = c.arms.hmg_load;
  // The left hand rests on the raised knee, a little to the side; the right, on the gun's side of him, feeds the belt.
  // Both places are where the battle camera sees the hand from 6 of the 8 facings (`game-hands.shipped.test.ts`).
  const knee = (s: 'L' | 'R'): V3 => rig.worldOf(rig.node(`hmg_load_shin_${s}`), pose).t;
  const [kl, kr] = [knee('L'), knee('R')];
  const raised = kl[1] > kr[1] ? kl : kr;
  reach(c, pose, load.left, add(raised, [-0.02, 0.08, 0.06]));
  const onBelt = add(rig.worldOf(rig.node('prop'), pose).t, points.belt.hold);
  // that elbow goes well out: turned in, it passes through his own side
  return Math.max(worst, hold(c, pose, load.right, onBelt, 'the belt', [0.1, -2, 2.5 * load.right.side]));
}

/** The world transform that carries a gear joint so that its rest point `from` lands on `to`, turned by `pitchDeg`. */
function borne(c: Crew, pose: Pose, joint: string, to: V3, pitchDeg: number): void {
  const node = c.rig.node(joint);
  const r = qaxis(Z, deg(pitchDeg));
  const w: Xf = { t: to, r, s: 1 };
  const local = c.rig.localFor(node, w, pose);
  pose.set(node, { t: local.t, r: local.r, s: pose.get(node)!.s });
}

/** The march: the legs and the bob are the clip's own; the trunk, the arms and the loads are set here. */
function marching(c: Crew, pose: Pose): number {
  const { rig, points } = c;
  let worst = 0;
  for (const man of MEN) {
    const root = rig.node(`${man}_root`);
    const rest = rig.rest.get(root)!;
    const cur = pose.get(root)!;
    pose.set(root, { ...cur, t: [MARCH[man][0] + (cur.t[0] - rest.t[0]), cur.t[1], MARCH[man][1] + (cur.t[2] - rest.t[2])] });
    for (const part of ['spine', 'neck', 'head']) {
      const n = rig.node(`${man}_${part}`);
      pose.set(n, { ...pose.get(n)!, t: [...rig.rest.get(n)!.t], r: [...rig.rest.get(n)!.r] as Q });
    }
    // Arms from rest: the walk's own hold a rifle, and a solve that starts there keeps its twist in the elbow.
    for (const arm of [c.arms[man].right, c.arms[man].left]) {
      for (const n of [arm.upper, arm.fore]) pose.set(n, { ...pose.get(n)!, t: [...rig.rest.get(n)!.t], r: [...rig.rest.get(n)!.r] as Q });
    }
    lean(c, pose, `${man}_spine`, man === 'hmg_gun' ? 6 : 4);
  }
  /** How far the right foot is ahead of the left, for the free arm's swing. */
  const stride = (man: Man): number => {
    const x = (s: 'L' | 'R'): number => rig.worldOf(rig.node(`${man}_foot_${s}`), pose).t[0];
    const z = (s: 'L' | 'R'): number => rig.restWorld.get(rig.node(`${man}_foot_${s}`))!.t[2];
    const right = z('L') > z('R') ? 'L' : 'R';
    return x(right) - x(right === 'L' ? 'R' : 'L');
  };
  const shoulderTop = (man: Man, arm: Arm, rise: number): V3 => add(rig.worldOf(arm.upper, pose).t, [0, c.seat[man] + rise, -arm.side * 0.05]);

  // The gunner: the gun on his right shoulder, muzzle forward and up.
  const gun = c.arms.hmg_gun;
  const gunAt = shoulderTop('hmg_gun', gun.right, BARREL_RADIUS_M);
  borne(c, pose, 'hmg_carry_gun', gunAt, CARRY_GUN_PITCH_DEG);
  const onGun = (p: V3): V3 => add(gunAt, qrot(qaxis(Z, deg(CARRY_GUN_PITCH_DEG)), sub(p, GUN_BALANCE)));
  worst = Math.max(worst, hold(c, pose, gun.right, onGun(points.gun.barrel_hold), 'the barrel'));
  reach(c, pose, gun.left, add(rig.worldOf(gun.left.upper, pose).t, [0.04 + 0.2 * stride('hmg_gun'), -0.41, -0.08]));

  // The loader: the folded tripod on his left shoulder, the box in his right hand.
  const load = c.arms.hmg_load;
  const tripodAt = shoulderTop('hmg_load', load.left, 0);
  borne(c, pose, 'hmg_carry_tripod', tripodAt, CARRY_TRIPOD_PITCH_DEG);
  const onTripod = add(tripodAt, qrot(qaxis(Z, deg(CARRY_TRIPOD_PITCH_DEG)), sub(points.folded.leg_hold, points.folded.shoulder)));
  worst = Math.max(worst, hold(c, pose, load.left, onTripod, 'the tripod leg'));
  reach(c, pose, load.right, add(rig.worldOf(load.right.upper, pose).t, [0.02, -0.46, 0.1]));
  borne(c, pose, 'hmg_carry_box', carry(rig, (n) => rig.worldOf(n, pose), load.right.fore, load.right.hand), 0);
  return worst;
}

/** Remove a clip and the key data only it used. */
function dropClip(doc: Document, name: string): void {
  const root = doc.getRoot();
  for (const a of root.listAnimations()) {
    if (a.getName() !== name) continue;
    const data = a.listSamplers().flatMap((s) => [s.getInput(), s.getOutput()]).filter((x): x is NonNullable<typeof x> => x !== null);
    for (const c of a.listChannels()) c.dispose();
    for (const s of a.listSamplers()) s.dispose();
    a.dispose();
    for (const acc of new Set(data)) if (acc.listParents().every((p) => p === root)) acc.dispose();
  }
}

const clipOf = (doc: Document, name: string): Animation => {
  const a = doc.getRoot().listAnimations().find((x) => x.getName() === name);
  if (!a) throw new Error(`hmg: no ${name} clip`);
  return a;
};

/** No corpse comes nearer the gun's axis than this, metres: the tripod's side feet stand at 0.61. */
export const CORPSE_CLEAR_M = 0.68;

/**
 * Turn the corpse bound to `joint` about the upright so its length lies along the gun, and put it beside the gun on
 * `side` (+1 the right). A corpse is one static joint a man, so its vertices are its pose. Returns how far it went.
 */
function layBeside(rig: Rig, joint: Node, side: 1 | -1): { turnedDeg: number; z: number } {
  const slot = rig.skin.listJoints().indexOf(joint);
  const prims = rig.skinNode.flatMap((n) => n.getMesh()?.listPrimitives() ?? []);
  const own = prims.map((p) => {
    const j = p.getAttribute('JOINTS_0')!.getArray()!;
    const at: number[] = [];
    for (let i = 0; i < j.length / 4; i++) if (j[i * 4] === slot) at.push(i);
    return at;
  });
  const pts: [number, number][] = [];
  prims.forEach((p, k) => {
    const pos = p.getAttribute('POSITION')!.getArray()!;
    for (const i of own[k]) pts.push([pos[i * 3], pos[i * 3 + 2]]);
  });
  if (pts.length === 0) throw new Error(`hmg: ${joint.getName()} carries no corpse`);
  const mid = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
  let [xx, zz, xz] = [0, 0, 0];
  for (const [x, z] of pts) {
    xx += (x - mid[0]) ** 2;
    zz += (z - mid[1]) ** 2;
    xz += (x - mid[0]) * (z - mid[1]);
  }
  const theta = 0.5 * Math.atan2(2 * xz, xx - zz);
  const [c, s] = [Math.cos(theta), Math.sin(theta)];
  const turn = (x: number, z: number): [number, number] => [c * x + s * z, -s * x + c * z];
  const edgeZ = pts.map(([x, z]) => turn(x - mid[0], z - mid[1])[1]);
  const centreZ = side * CORPSE_CLEAR_M - (side > 0 ? Math.min(...edgeZ) : Math.max(...edgeZ));
  prims.forEach((p, k) => {
    for (const [name, shifted] of [['POSITION', true], ['NORMAL', false]] as const) {
      const acc = p.getAttribute(name)!;
      const arr = acc.getArray()!;
      for (const i of own[k]) {
        const [x, z] = turn(arr[i * 3] - (shifted ? mid[0] : 0), arr[i * 3 + 2] - (shifted ? mid[1] : 0));
        arr[i * 3] = x + (shifted ? mid[0] : 0);
        arr[i * 3 + 2] = z + (shifted ? centreZ : 0);
      }
      acc.setArray(arr);
    }
  });
  return { turnedDeg: (theta * 180) / Math.PI, z: centreZ };
}

const subtreeOf = (root: Node): Set<Node> => {
  const out = new Set<Node>();
  const walk = (n: Node): void => {
    out.add(n);
    for (const child of n.listChildren()) walk(child);
  };
  walk(root);
  return out;
};

/** Each man, living and dead, moved to where he serves the gun. */
function takeStations(doc: Document): string[] {
  const lines: string[] = [];
  const rig = new Rig(doc);
  verifyBinds(rig);
  for (const man of MEN) {
    const root = rig.node(`${man}_root`);
    const at = rig.restWorld.get(root)!.t;
    const d: V3 = [STATION[man][0] - at[0], 0, STATION[man][1] - at[2]];
    const death = rig.node(`${man}_death_root`);
    moveVertices(rig, new Set([...subtreeOf(root), ...subtreeOf(death)]), d);
    for (const n of [root, death]) shiftNode(doc, n, d);
    // The gun stays standing over its dead: the gunner falls clear to its right, the loader to its left.
    const laid = layBeside(rig, death, man === 'hmg_gun' ? 1 : -1);
    lines.push(
      `hmg ${man}: to (${STATION[man][0]}, ${STATION[man][1]}), moved (${d[0].toFixed(2)}, ${d[2].toFixed(2)}); ` +
        `his corpse turned ${laid.turnedDeg.toFixed(0)} degrees and ${laid.z.toFixed(2)} aside`
    );
  }
  rebuildBinds(new Rig(doc));
  return lines;
}

export function applyHmgTeam(doc: Document): string[] {
  const lines = takeStations(doc);
  const c = crewOf(doc);
  const { rig } = c;
  const depGun = rig.node('prop_gun');

  const idle = tracksOf(clipOf(doc, 'idle'));
  const [t0, t1] = [Math.min(...[...idle.values()].map((t) => t.times[0])), Math.max(...[...idle.values()].map((t) => t.times[t.times.length - 1]))];
  const nodes = [...new Set([...[...idle.values()].map((t) => t.node), depGun])];
  const seed = rig.sample(idle, t0);

  /** A clip of the manned gun over `times`, from `at`. */
  const standing = (name: string, times: number[], at: (t: number) => Standing): void => {
    let worst = 0;
    const poses = times.map((t) => {
      const pose: Pose = new Map(seed);
      worst = Math.max(worst, manned(c, pose, at(t)));
      return pose;
    });
    dropClip(doc, name);
    writeClip(doc, name, nodes, times, poses);
    lines.push(`hmg ${name}: ${times.length} keys, ${(times[times.length - 1]).toFixed(2)} s, worst hand ${(worst * 1000).toFixed(0)} mm off its grip`);
  };
  const grid = (seconds: number): number[] => Array.from({ length: Math.round(seconds * HMG_FPS) + 1 }, (_, i) => i / HMG_FPS);

  const idleS = t1 - t0 > 0.5 ? t1 - t0 : 2;
  standing('idle', grid(idleS), (t) => ({ kick: 0, breath: 0.6 * Math.sin((2 * Math.PI * t) / idleS) }));
  standing('fire', grid(FIRE_S), (t) => {
    const phase = t % SHOT_S;
    const k = phase < 0.04 ? phase / 0.04 : Math.max(0, 1 - (phase - 0.04) / 0.1);
    return { kick: RECOIL_M * k, breath: 0 };
  });

  for (const name of ['move', 'moveFire']) {
    const tracks = tracksOf(clipOf(doc, name));
    const times = denseTimes(tracks, HMG_FPS);
    const moving = [...new Set([...[...tracks.values()].map((t) => t.node), ...['hmg_carry_gun', 'hmg_carry_tripod', 'hmg_carry_box'].map((n) => rig.node(n))])];
    let worst = 0;
    const poses = times.map((t) => {
      const pose = rig.sample(tracks, t);
      worst = Math.max(worst, marching(c, pose));
      return pose;
    });
    dropClip(doc, name);
    writeClip(doc, name, moving, times, poses);
    lines.push(`hmg ${name}: ${times.length} keys, worst hand ${(worst * 1000).toFixed(0)} mm off its load`);
  }
  return lines;
}
