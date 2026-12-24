/**
 * The Spike Anti-Tank Team's own clips (GH-2955; the lead's rulings of 22 Dec 2026, the plan's sections 5 to 7). Two men
 * on the Rifle Squad's skinned body: the gunner `at_fire` with the launcher, the observer and team leader `at_spot` with
 * the glasses. Built LAST in the motion pass, over what the generic steps made for two riflemen (the replanted walk, the
 * kneel set, the huddle), and replacing every living clip; `fall`, `down` and `wreck` keep their bodies and gain the
 * props' keys.
 *
 *   idle       the gunner stands with the launcher on his right shoulder (the bind pose: the canister on the shoulder as
 *              far back as the CLU lets it go, 1.07 m of it ahead of his shoulder joint; the CLU ahead of his chest, the
 *              tripod's legs folded forward along the canister), its bore turned back to `CARRY_PITCH_DEG` in the world at
 *              every key; his two fists on the CLU's two side grips, the firing fist on the right one, his elbows under
 *              his shoulders (`ELBOW_*`: round 1 had no such charge and the carry lifted an elbow 70 mm over its
 *              shoulder); his carbine hanging on its sling in front. No fist on the carry handle (the saved man's fists
 *              are 0.19 m long ALONG what they hold, the forearm in line: on the handle his forearm lay through the
 *              canister's flank) nor on a folded leg (64-117 mm out of reach). The observer stands with his carbine
 *              across his chest as the sculpt holds it, both fists on it; the glasses hang on his chest.
 *   move       the walk the generic pass made, with that carry; the gunner leans `LOAD_LEAN_DEG` further under the load.
 *              The launcher keeps his own heading and takes `CARRY_SWEEP_FRAC` of his shoulders' turn off it (8.5 degrees
 *              a stride; the whole of it was 29), and the walk is keyed `MOVE_SUBKEYS` times as often for his arms.
 *   moveFire   `move`, key for key (a tripod weapon is not fired on the walk; every armed walker ships the clip).
 *   kneel      the gunner SITS BACK ON HIS REAR HEEL behind the launcher (`teams.ts`'s `kneelSeat`; the plan's photos 1 and
 *              2 show him low behind the sight), which stands on its tripod: the bore level along the team's heading, the
 *              gear's `eye` point ON his eye (about 1.01 m up; the eyecup's rim 12 mm ahead of it), the three FIXED 0.75 m
 *              legs each spread until its foot is on the ground (about 20 degrees); he is still from the hips down;
 *              both fists on the CLU's side grips, which hang at its lower edge 0.12 m under his eye line (photo 4), his
 *              elbows under his shoulders; his torso leaning `SIGHT_LEAN_DEG` to the sight, his head level. The observer
 *              kneels with the glasses at his eyes, a fist on each barrel, elbows down and in under them, the strap drawn
 *              up into his collar; his carbine hangs in front. Both carbines swing about their sling points just clear of
 *              the kneeling legs.
 *   fire       `kneel`, with the shot: the gunner's torso rocks back `RECOIL_DEG` and returns (a soft launch), his fists
 *              on the grips at every key (photos 1, 2, 4 and 6: fired from the tripod, both hands on the side grips).
 *   kneelIn    0.2 s (the sim's window; the generic clip's own keys): the bodies go down as the generic clip takes
 *   kneelOut   them, while everything this step owns -- each man's spine, neck, head, arms and carbine, the launcher, its
 *              legs, the glasses, the strap -- turns from its `idle` pose to its `kneel` pose, bone by bone: the launcher
 *              comes off the shoulder onto the ground as the legs unfold. The hands are on stations at both ends and
 *              free between. The last key of `kneelIn` IS `kneel`'s first; `kneelOut` runs back.
 *   pinned     the huddle with the launcher still shouldered (it rides his spine), his fists where the carry has them,
 *              his fold `PINNED_FOLD_DEG` (a man under a 13 kg launcher with a CLU at his chest does not fold 40 degrees
 *              onto his knee); the observer folded over his carbine, held in both fists and swung clear of his legs.
 *
 * Every hold is a station table, as the mortar crew's (`mortar-crew.ts`): a hand's world transform is
 * `object frame . F^-1 . handRest`, F the frame of the carbine's own channel through that fist at rest, so the fist
 * sculpted closed on the carbine closes the same way on a grip, a handle, a leg or a barrel; `hold.placeHand` puts the
 * hand bone exactly there (`locked`) and the arm reaches for it. Each man's stations are his own (GH-1573:
 * `rl_hands.figure_stations`, written by the importer for both). The wrist's stretch is refused over
 * `MAX_WRIST_STRETCH_M`.
 *
 * Props, and what each clip does with them (every clip keys every prop bone):
 *   at_fire_spike      the canister, the CLU and the tripod's head: on the shoulder, or on the ground
 *   at_fire_leg_{abc}  the tripod's fixed legs: folded (their rest), or spread until their feet are on the ground
 *   at_fire_grip_{r,l} each side grip with its struts: drawn, or scaled out while a fist is closed there (the fists are
 *                      closed solids: `at_team_gear.py`, "held members")
 *   at_spot_binos      the glasses: on his chest (their rest), or at his eyes
 *   at_spot_strap      their strap: at rest, or drawn up into the collar (scale 0) while they are raised
 */
import type { Animation, Document, Node } from '@gltf-transform/core';
import { writeTrack } from './edit';
import { describeHands, type HandStation } from './hands';
import { placeHand, rotateWorld, setHandMemoryOf, setHoldDt } from './hold';
import { footWorld, kneelerOf, legIK, lowestY, plantLeg, shiftRoot, type Kneeler, type Pt, KNEEL_GROUND_CLEAR } from './kneel';
import { add, apply, compose, cross, deg, dot, invert, len, lerp3, norm, qaxis, qbasis, qconj, qmul, qnorm, qrot, scale, smoothstep, sub, type Q, type V3, type Xf } from './math';
import { channelFrames, frame, lerpXf, qfromToSafe, rollAbout } from './mortar-crew';
import { carry, clipRange, restSkinnedVertices, Rig, tracksOf, type Pose } from './rig';
import { buildTriChunks, windingInside } from '../../mesh_gait';

export const AT_TEAM_VERSION = 1;
const G = 'at_fire';
const S = 'at_spot';
const CREW = [G, S] as const;
type Who = (typeof CREW)[number];

/** The clip sample rate of the held clips (the hold's own `HELD_KEY_STEP_S`). */
export const AT_FPS = 30;
/** The kneel's and the shot's key rate. */
const KNEEL_FPS = 60;
/** The carried launcher's bore in the world, degrees nose-up, at every key of the carry (`SPIKE_CARRY_DEG`, lead-accepted
 *  6 Oct: the carry angle stays). The launcher rides his spine; each key turns it back to this about `CARRY_PIVOT_X`. */
export const CARRY_PITCH_DEG = 1.41;
/** The gunner's further forward lean on the walk under the 26.8 kg system (the plan's section 4: +4 degrees). */
export const LOAD_LEAN_DEG = 4;
/** The gunner's lean to the sight, kneeling, degrees forward (a man at an eyepiece, not sighting a carbine). */
export const SIGHT_LEAN_DEG = 23;
/** The gunner SITS behind the launcher to fire (the lead's ruling of 23 Dec 2026, the Dutch Spike photo): buttocks on the
 *  ground, both knees up, feet flat ahead of him. His torso leans this far forward to the sight, degrees [E: read off the
 *  photo, 10 to 15]; each ankle stands this far ahead of its hip and this far outboard of it, metres [E].
 *
 *  The knees are as high as two readings on the bytes allow, and no higher. The skin at the hip crease (gate (d)'s leg
 *  ratchet, 12 triangles): with the ankles 0.52 m ahead and a 12 degree lean it read 31; at 0.70 m and 10 degrees, with
 *  the legs solved from the standing rest (below), 4; at 0.62 m, 13; at 0.56 m, 22. And the tripod's side legs, which
 *  come down across him, the right one lower over his right shin (the sight is left of the tube, so he sits left of the
 *  tripod's centre): with both ankles 0.10 m outboard at 0.70 m, 18 samples of that leg stood in his shin. So the left
 *  foot is outside the tripod's left leg and the right foot runs straight ahead, inside its right leg. */
export const SIT_LEAN_DEG = 10;
const SIT_ANKLE_FWD_M = 0.7;
const SIT_ANKLE_OUT_M = { L: 0.22, R: 0 } as const;
/** The closed tripod of the carry (`foldLegs`): each foot's centre this far off the closed tripod's axis (the feet are 26
 *  mm in radius: 52 mm between neighbours' centres), and the pitches tried, degrees up from the bore's direction. */
const STOW_FOOT_R_M = 0.03;
const STOW_PITCHES_DEG = [0, 2.5, 5, 7.5, 10];
/** The tripod's fixed legs, deployed, stand between these off the vertical, degrees: each is spread until its foot is on
 *  the ground. */
export const DEPLOY_SPREAD_MIN_DEG = 15;
export const DEPLOY_SPREAD_MAX_DEG = 60;   // (40 for the kneel; seated, the head stands about 0.5 m up and the 0.75 m legs spread wide [E])
/** A holding arm's elbow is charged for standing higher than this far under its own shoulder joint, and for standing
 *  further outboard of it than `ELBOW_OUT_M`, metres; `ELBOW_WEIGHT` a metre (a degree of wrist past its limit costs 0.004). */
export const ELBOW_UNDER_M = 0.05;
export const ELBOW_OUT_M = 0.08;
export const ELBOW_WEIGHT = 0.5;
/** ...and for the observer's hold on the glasses, where at 0.5 his elbows wandered from key to key (his arms read 23 at
 *  the first key and 33-39 further on). */
export const ELBOW_WEIGHT_GLASSES = 2;
/** The carried launcher turns with his shoulders by this fraction of their turn off his own heading (the whole of it swept
 *  the bore 28-29 degrees a stride; none of it put the tube 229 samples into his head). */
export const CARRY_SWEEP_FRAC = 0.3;
/** Keys to each key of the walk: his arms follow a launcher that no longer turns with his shoulders. */
const MOVE_SUBKEYS = 4;
/** A deployed foot's lowest vertex stands this far over the ground, metres (as every planted boot: `ground.ts`). */
export const FOOT_CLEAR_M = 0.001;
/** Keys to each AT_FPS frame while the launcher rocks. */
const FIRE_ROCK_SUBKEYS = 4;
/** The shot: the gunner's torso rocks back this far (degrees) by `RECOIL_PEAK_S` and is back by `RECOIL_END_S`. */
export const RECOIL_DEG = 2;
export const RECOIL_PEAK_S = 0.06;
export const RECOIL_END_S = 0.4;
/** The gunner's fold in the huddle, degrees (module docstring). */
export const PINNED_FOLD_DEG = 15;
/** The glasses' eyepiece ends this far ahead of the observer's eye, metres. */
export /** The furthest the hanging glasses stand off his chest, and the longest eye relief, metres. */
const BINO_HANG_MAX_M = 0.06;
/** The furthest the carried launcher stands out from his head on his shoulder, metres. */
const CARRY_STANDOFF_MAX_M = 0.05;
const BINO_EYE_GAP_MAX_M = 0.06;
const BINO_EYE_GAP_M = 0.015;
/** His fists hold the barrels this far ahead of their middle, metres: off his face (round 2's review: on the middle his
 *  forearms stood 114 vertices deep in his own head and chest; the eyecups stay at his eyes). */
const BINO_FIST_FWD_M = 0.02;
/** Each man's elbows are held this much further out than the sculpt has them, metres: the choices tried where a hold is
 *  first taken in a clip; the one that leaves the fewest of his arm vertices in his own head and chest is kept for it
 *  (round 3: at the sculpt's own the observer's raised arms read 105 and the gunner's 43-78). */
const ELBOW_OUT_CHOICES_M = [0, 0.03, 0.06] as const;
/** A barrel is thicker than the carbine's channel through each fist, metres in radius (34 mm against the handguard's about
 *  25 and the pistol grip's about 20): the fist sits that much further off the barrel's axis, its palm on the surface. */
export const BARREL_THICKER_M = { support: 0.009, fire: 0.014 } as const;
/** The skinned wrist may stretch this far (metres) between the arm's reach and the hand on its station. */
export const MAX_WRIST_STRETCH_M = 0.03;
/** How far (metres) a shoulder may slide toward a station out of reach (`crew-fire.ts`'s SHOULDER_REACH_M). */
export const SHOULDER_REACH_M = 0.06;
/** A running hold turns its roll by at most this between two keys, degrees (`mortar-crew.ts`). */
export const MAX_ROLL_STEP_DEG = 60;
/** The slung carbine's swing clear of the kneeling legs (`mortar-crew.ts`'s B1, the same numbers). */
export const SWING_STEP_DEG = 5;
export /** The furthest a carbine stands off his chest on its sling to hang clear of it, metres. */
const SWING_STANDOFF_MAX_M = 0.06;
const SWING_MAX_DEG = 60;
export const SWING_CLEAR_M = 0.012;
export const SWING_TRUNK_SLACK_M = 0.005;
export const CARBINE_HANG_M = 0.16;
/** ...and where the wider search places it, its barrel within this of straight down, degrees. */
/** What a man carries or serves that is no part of his body: the `weapon` mesh (the carbines, the glasses and their strap)
 *  and the `launcher` mesh (the Spike, its sight, its tripod and its grips: its own role since 24 Dec 2026, a painted tube
 *  being no gunmetal). Every reading below pairs the role with a bone, so the split moves none of them. */
const isGear = (role: string): boolean => role === 'weapon' || role === 'launcher';

export const CARBINE_STEEP_DEG = 55;

interface AtExtras {
  readonly rest: { readonly spike: { t: V3; r: Q }; readonly binos: { t: V3; r: Q } };
  readonly bones: {
    readonly spike: string; readonly legs: Record<string, string>;
    readonly held: Record<'R' | 'L', string>; readonly binos: string; readonly strap: string;
  };
  readonly spike: {
    readonly length: number;
    readonly eye: V3;
    readonly grips: Record<'R' | 'L', { bottom: V3; top: V3; radius: number }>;
    readonly handle: { a: V3; b: V3; half: number };
    readonly hub: V3;
    readonly leg_length: number;
    /** Where his shoulder joint is under the carried canister, metres along the bore from its rear end. */
    readonly carry_x: number;
    readonly legs: Record<string, { hinge: V3; folded: V3; azimuth_deg: number }>;
  };
  readonly binos: { readonly length: number; readonly radius: number; readonly spacing: number };
  readonly eyes: Record<string, V3>;
}

const UP: V3 = [0, 1, 0];
const restXf = (x: { t: V3; r: Q }): Xf => ({ t: x.t, r: x.r, s: 1 });

/** A held object's station for one hand (`mortar-crew.ts`). */
interface Station {
  readonly point: V3;
  readonly axis: V3;
  readonly ref: V3;
  readonly thicker?: number;
  /** On the launcher: the roll is also chosen to keep the launcher out of the hand and the forearm. */
  readonly launcher?: boolean;
}
interface Hand {
  readonly st: HandStation;
  readonly fc: Xf;
  readonly upper: Node;
  readonly fore: Node;
  theta: number;
  sign: 1 | -1;
  searched: boolean;
}
interface Man {
  readonly p: Who;
  readonly kneeler: Kneeler;
  readonly root: Node;
  readonly spine: Node;
  readonly neck: Node;
  readonly head: Node;
  readonly weapon: Node;
  readonly fire: Hand;
  readonly support: Hand;
  readonly body: Pt[];
  /** His carbine's own vertices. */
  readonly gun: Pt[];
  readonly eye: V3;
  readonly owned: Node[];
}
const fcOf = (h: Hand, s: Station): Xf => (s.thicker ? compose(h.fc, { t: [0, -s.thicker, 0], r: [0, 0, 0, 1], s: 1 }) : h.fc);

export function applyAtTeam(doc: Document, id: string): string[] {
  const root = doc.getRoot();
  const scene = root.listScenes()[0];
  const ax = ((scene.getExtras() ?? {}) as { rl_at_team?: AtExtras }).rl_at_team;
  if (!ax) throw new Error(`${id}: no rl_at_team on the scene (import_meshy_skinned_team.py writes it)`);
  const draft = !!process.env.RL_AT_DRAFT;
  const rig = new Rig(doc);
  const verts = restSkinnedVertices(rig);
  const lines: string[] = [];
  const anim = (name: string): Animation => {
    const a = root.listAnimations().find((x) => x.getName() === name);
    if (!a) throw new Error(`${id}: no ${name} clip to build from`);
    return a;
  };
  // ---- the men -----------------------------------------------------------------------------------------------------
  const men = new Map<Who, Man>();
  for (const p of CREW) {
    const weapon = rig.node(`${p}_weapon`);
    const shoot = rig.restWorld.get(rig.node(`${p}_upperarm_L`))!.t[2] > rig.restWorld.get(rig.node(`${p}_upperarm_R`))!.t[2] ? 'L' : 'R';
    const hands = describeHands(rig, p, shoot);
    if (!hands) throw new Error(`${id}: ${p} has no modelled hands (rl_hands)`);
    const rh = (scene.getExtras() as { rl_hands?: { weapons: Record<string, { q: Q }> } }).rl_hands!;
    const q = rh.weapons[p].q;
    const wframe = { butt: rig.restWorld.get(weapon)!.t, axis: qrot(q, [1, 0, 0]), up: qrot(q, [0, 1, 0]) };
    const cf = channelFrames(verts, weapon, hands, wframe);
    const mk = (st: HandStation, fc: Xf): Hand => ({ st, fc, upper: st.upper, fore: st.fore, theta: 0, sign: 1, searched: false });
    const kneeler = kneelerOf(rig, p, verts);
    const body = verts.filter((v) => v.joint.getName().startsWith(`${p}_`) && !/_(weapon|spike|leg_[abc]|binos|strap)$/.test(v.joint.getName()))
      .map((v) => ({ joint: v.joint, p: v.p, ...(v.influences ? { influences: v.influences } : {}) }));
    const gun = verts.filter((v) => v.joint === weapon).map((v) => ({ joint: v.joint, p: v.p }));
    const N = (s: string): Node => rig.node(`${p}_${s}`);
    const fire = mk(hands.fire, cf.fire), support = mk(hands.support, cf.support);
    men.set(p, {
      p, kneeler, body, gun, weapon, fire, support, eye: ax.eyes[p],
      root: N('root'), spine: N('spine'), neck: N('neck'), head: N('head'),
      owned: [N('spine'), N('neck'), N('head'), weapon, fire.upper, fire.fore, fire.st.hand, support.upper, support.fore, support.st.hand],
    });
    lines.push(`at_team ${p}: shoots from rig side ${shoot}; firing fist's channel off ${cf.gripPts} grip vertices at (${cf.fire.t.map((x) => x.toFixed(4)).join(', ')}), support fist's on the bore at (${cf.support.t.map((x) => x.toFixed(4)).join(', ')})`);
  }
  const mG = men.get(G)!, mS = men.get(S)!;
  for (const m of men.values()) for (const [name, h] of [['firing', m.fire], ['support', m.support]] as const) {
    const ax1 = qrot(h.fc.r, [1, 0, 0]);
    const vs = verts.filter((v) => v.joint === h.st.hand && !isGear(v.role)).map((v) => sub(v.p, h.fc.t));
    const al = vs.map((q) => dot(q, ax1));
    const rad = vs.map((q) => len(sub(q, scale(ax1, dot(q, ax1)))));
    lines.push(`at_team ${m.p} ${name} fist: ${vs.length} vertices, ${(Math.min(...al) * 1000).toFixed(0)}..${(Math.max(...al) * 1000).toFixed(0)} mm along its channel, to ${(Math.max(...rad) * 1000).toFixed(0)} mm from it`);
  }
  // ---- the props ---------------------------------------------------------------------------------------------------
  const Lrest = restXf(ax.rest.spike);
  const Brest = restXf(ax.rest.binos);
  const spikeB = rig.node(ax.bones.spike);
  const legKeys = Object.keys(ax.spike.legs).sort();
  const legB = new Map(legKeys.map((k) => [k, rig.node(ax.bones.legs[k])]));
  const binosB = rig.node(ax.bones.binos);
  const strapB = rig.node(ax.bones.strap);
  const heldB = { R: rig.node(ax.bones.held.R), L: rig.node(ax.bones.held.L) };
  const props = [spikeB, ...legB.values(), heldB.R, heldB.L, binosB, strapB];
  /** The model frame (the launcher's L, the glasses' own) where `bone` now carries it. */
  const modelOf = (pose: Pose, bone: Node, rest: Xf): Xf => compose(compose(rig.worldOf(bone, pose), invert(rig.restWorld.get(bone)!)), rest);
  const placeModel = (pose: Pose, bone: Node, rest: Xf, m: Xf): void => {
    const w = compose(compose(m, invert(rest)), rig.restWorld.get(bone)!);
    pose.set(bone, { ...rig.localFor(bone, w, pose), s: 1 });
  };
  const atRest = (pose: Pose, b: Node, s = 1): void => { pose.set(b, { ...rig.rest.get(b)!, s }); };
  const footPts = new Map(legKeys.map((k) => [k, verts.filter((v) => v.joint === legB.get(k)).map((v) => v.p)]));
  /** One leg turned about its hinge so that it points along `dirL` (the launcher's frame). */
  const setLeg = (pose: Pose, k: string, dirL: V3): void => {
    const lg = ax.spike.legs[k];
    const q = qfromToSafe(lg.folded, dirL);
    const X: Xf = { t: sub(lg.hinge, qrot(q, lg.hinge)), r: q, s: 1 };
    const M = modelOf(pose, spikeB, Lrest);
    const b = legB.get(k)!;
    pose.set(b, { ...rig.localFor(b, compose(compose(compose(M, X), invert(Lrest)), rig.restWorld.get(b)!), pose), s: 1 });
  };
  /** The three FIXED legs under the launcher where it stands, each spread from the vertical until its foot is on the
   *  ground (by bisection; a head too high for a leg at DEPLOY_SPREAD_MIN_DEG, or too low for one at
   *  DEPLOY_SPREAD_MAX_DEG, is refused); returns each leg's spread, degrees. */
  const deployLegs = (pose: Pose): number[] => {
    const M = modelOf(pose, spikeB, Lrest);
    const bx = qrot(M.r, [1, 0, 0]);
    const fwd = norm([bx[0], 0, bx[2]]);
    const right = cross(fwd, UP);
    return legKeys.map((k) => {
      const az = deg(ax.spike.legs[k].azimuth_deg);
      const b = legB.get(k)!;
      const lowest = (spreadDeg: number): number => {
        const sp = deg(spreadDeg);
        const dW = add(add(scale(fwd, Math.sin(sp) * Math.cos(az)), scale(UP, -Math.cos(sp))), scale(right, -Math.sin(sp) * Math.sin(az)));
        setLeg(pose, k, qrot(qconj(M.r), dW));
        const w = rig.worlds(pose);
        return footPts.get(k)!.reduce((m, q) => Math.min(m, carry(rig, w, b, q)[1]), Infinity);
      };
      let lo = DEPLOY_SPREAD_MIN_DEG, hi = DEPLOY_SPREAD_MAX_DEG;
      const atLo = lowest(lo), atHi = lowest(hi);
      if ((atLo > FOOT_CLEAR_M || atHi < FOOT_CLEAR_M) && !draft) {
        throw new Error(`${id}: the tripod's leg ${k} (${ax.spike.leg_length} m, fixed) stands ${(atLo * 1000).toFixed(0)} mm over the ground at ${DEPLOY_SPREAD_MIN_DEG} deg and ${(atHi * 1000).toFixed(0)} mm at ${DEPLOY_SPREAD_MAX_DEG}: the head is too high or too low for it`);
      }
      for (let it = 0; it < 40; it++) {
        const mid = (lo + hi) / 2;
        if (lowest(mid) < FOOT_CLEAR_M) lo = mid; else hi = mid;
      }
      const got = lowest(hi);
      if (Math.abs(got - FOOT_CLEAR_M) > 1e-4 && !draft) throw new Error(`${id}: the tripod's foot ${k} stands ${(got * 1000).toFixed(2)} mm up, not ${FOOT_CLEAR_M * 1000}`);
      return hi;
    });
  };
  /** Which held members a fist is closed on now: those are scaled out (the fist stands in their place), the others drawn. */
  const fistsOn = (pose: Pose, on: readonly ('R' | 'L')[]): void => {
    for (const k of ['R', 'L'] as const) atRest(pose, heldB[k], on.includes(k) ? 0 : 1);
  };
  /** The carry (plan section 6.2): the tripod in one piece, its legs CLOSED and swung on their hinges to point forward
   *  under the canister, `pitchDeg` up from the bore's direction (0: parallel to it, at the hub's depth). Each foot is
   *  aimed STOW_FOOT_R_M off the closed tripod's axis, on its own hinge's side, so the feet lie together without meeting.
   *  The forward stop is an ESTIMATE [E]: no source gives the Spike head's leg stops. (Round 7 moved the legs off the hub
   *  to lie along the tube: a tripod that comes apart. Their roots stay on the hub's sockets.)
   *  Call it after the launcher is placed: a leg's bone is the launcher's child, so its local does not change with it. */
  const closedDir = (k: string, pitchDeg: number): V3 => {
    const sp = ax.spike, lg = sp.legs[k];
    const c: V3 = [Math.cos(deg(pitchDeg)), Math.sin(deg(pitchDeg)), 0];
    // the feet's ring about the closed axis: each leg's own side of the hub, seen along the bore
    const r = sub(lg.hinge, sp.hub);
    const side = norm([0, -(Math.abs(r[2]) < 1e-6 ? 1 : -0.5), Math.sign(r[2]) * (Math.abs(r[2]) < 1e-6 ? 0 : 0.866)]);
    const foot = add(add(sp.hub, scale(c, sp.leg_length)), scale(side, STOW_FOOT_R_M));
    return norm(sub(foot, lg.hinge));
  };
  const foldLegs = (pose: Pose, pitchDeg = 0): void => { for (const k of legKeys) setLeg(pose, k, closedDir(k, pitchDeg)); };

  // ---- per frame helpers (as `mortar-crew.ts`'s) ----------------------------------------------------------------------
  const own = (pose: Pose, m: Man): Xf => {
    const w = rig.worldOf(m.root, pose);
    const f = qrot(qmul(w.r, qconj(rig.restWorld.get(m.root)!.r)), [1, 0, 0]);
    return { t: w.t, r: qbasis(norm([f[0], 0, f[2]]), UP), s: 1 };
  };
  const lateral = (pose: Pose, m: Man): V3 => norm(cross(qrot(own(pose, m).r, [1, 0, 0]), UP));
  /** World-space pitch (forward) of a node about its own origin. */
  const pitch = (pose: Pose, m: Man, node: Node, pitchDeg: number): void => {
    if (pitchDeg) rotateWorld(rig, pose, node, qaxis(scale(lateral(pose, m), -1), deg(pitchDeg)));
  };
  const wristStretch = (pose: Pose, h: Hand): number => {
    const w = rig.worlds(pose);
    return len(sub(carry(rig, w, h.fore, rig.restWorld.get(h.st.hand)!.t), w(h.st.hand).t));
  };
  const protract = (pose: Pose, h: Hand, toward: V3, k: number): void => {
    const at = rig.worldOf(h.upper, pose).t;
    const d = sub(toward, at);
    const want = scale(norm(d), Math.min(SHOULDER_REACH_M * k, len(d)));
    const pw = rig.worldOf(rig.parent.get(h.upper)!, pose);
    const local = qrot(qconj(pw.r), scale(want, 1 / pw.s));
    pose.set(h.upper, { ...pose.get(h.upper)!, t: add(rig.rest.get(h.upper)!.t, local) });
  };
  // each man's torso as the gate reads it (`mesh_gait.measureMountedPartInBody`: the triangles his spine, pelvis, neck and
  // head dominantly own, any role but the weapon's), and his carbine's samples (its vertices, and its edges at 2 cm)
  const torsoTris = new Map<Who, [Pt, Pt, Pt][]>();
  const gunSamples = new Map<Who, V3[]>();
  const launcherTris: [Pt, Pt, Pt][] = [];
  // `mesh_gait.measureArmInBody`'s own reading: the vertices his upper arms and forearms dominantly own, against the
  // triangles his head, neck and spine own
  const armPts = new Map<Who, Pt[]>();
  const gateTorso = new Map<Who, [Pt, Pt, Pt][]>();
  const tris: [number, number, number][] = [];
  /** The vertices `own` holds, and the edges between two of them at 2 cm: a part's samples, as the gate takes them. */
  let samplesOf: (own: (i: number) => boolean) => V3[];
  const ptOf = (i: number): Pt => ({ joint: verts[i].joint, p: verts[i].p, ...(verts[i].influences ? { influences: verts[i].influences } : {}) });
  {
    let off = 0;
    for (const node of rig.skinNode) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      for (const prim of mesh.listPrimitives()) {
        const n = prim.getAttribute('POSITION')!.getCount();
        const ix = prim.getIndices()?.getArray();
        if (ix) for (let i = 0; i + 2 < ix.length; i += 3) tris.push([off + ix[i], off + ix[i + 1], off + ix[i + 2]]);
        off += n;
      }
    }
    if (off !== verts.length) throw new Error(`${id}: ${off} vertices in the primitives, ${verts.length} read`);
    samplesOf = (own) => {
      const pts: V3[] = verts.filter((_, i) => own(i)).map((v) => v.p);
      const seen = new Set<string>();
      for (const t of tris) {
        if (!own(t[0]) || !own(t[1]) || !own(t[2])) continue;
        for (const [a, b] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
          const A = verts[a].p, B = verts[b].p;
          const key = [A, B].map((q) => q.map((x) => x.toFixed(5)).join(',')).sort().join('|');
          if (seen.has(key)) continue;
          seen.add(key);
          const n = Math.max(2, Math.floor(len(sub(B, A)) / 0.02));
          for (let k = 1; k < n; k++) pts.push(lerp3(A, B, k / n));
        }
      }
      return pts;
    };
    {
      const isLauncher = new Set<Node>([spikeB, ...legB.values(), heldB.R, heldB.L]);
      launcherTris.push(...tris.filter((t) => t.every((i) => isLauncher.has(verts[i].joint))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]));
    }
    for (const m of men.values()) {
      const isTorso = new Set([m.spine, m.neck, m.head, rig.node(`${m.p}_pelvis`)]);
      torsoTris.set(m.p, tris.filter((t) => t.every((i) => isTorso.has(verts[i].joint) && !isGear(verts[i].role))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]));
      gunSamples.set(m.p, samplesOf((i) => verts[i].joint === m.weapon && isGear(verts[i].role)));
      const arms = new Set([m.fire.upper, m.fire.fore, m.support.upper, m.support.fore]);
      armPts.set(m.p, verts.map((_, i) => i).filter((i) => arms.has(verts[i].joint) && !isGear(verts[i].role)).map(ptOf));
      const isGate = new Set([m.spine, m.neck, m.head]);
      gateTorso.set(m.p, tris.filter((t) => t.every((i) => isGate.has(verts[i].joint))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]));
    }
  }
  /** Triangles under a pose, as a soup the winding number is read against; and their bounds. */
  const soupOf = (pose: Pose, list: readonly [Pt, Pt, Pt][]): { soup: ReturnType<typeof buildTriChunks>; lo: V3; hi: V3 } => {
    const cache = new Map<Node, Xf>();
    const world = (n: Node): Xf => rig.worldOf(n, pose, cache);
    const at = (b: Pt): V3 => {
      if (!b.influences) return carry(rig, world, b.joint, b.p);
      let o: V3 = [0, 0, 0];
      for (const f of b.influences) o = add(o, scale(carry(rig, world, f.joint, f.p), f.w));
      return o;
    };
    const flat: number[] = [];
    const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (const t of list) for (const b of t) {
      const q = at(b);
      flat.push(...q);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
    }
    return { soup: buildTriChunks(Float64Array.from(flat)), lo, hi };
  };
  /** His arm vertices inside his own head, neck or torso under `pose`: the gate's count (`launcher_arms`, `mesh_spotter`). */
  const armsInBody = (pose: Pose, m: Man): number => {
    const { soup, lo, hi } = soupOf(pose, gateTorso.get(m.p)!);
    const cache = new Map<Node, Xf>();
    const world = (n: Node): Xf => rig.worldOf(n, pose, cache);
    let n = 0;
    for (const b of armPts.get(m.p)!) {
      let q: V3 = [0, 0, 0];
      if (b.influences) for (const f of b.influences) q = add(q, scale(carry(rig, world, f.joint, f.p), f.w));
      else q = carry(rig, world, b.joint, b.p);
      if (q[0] < lo[0] || q[1] < lo[1] || q[2] < lo[2] || q[0] > hi[0] || q[1] > hi[1] || q[2] > hi[2]) continue;
      if (windingInside(q[0], q[1], q[2], soup)) n++;
    }
    return n;
  };
  /** The launcher (canister, CLU, grips, legs) where `pose` has it. */
  const launcherSoup = (pose: Pose): ReturnType<typeof buildTriChunks> => soupOf(pose, launcherTris).soup;
  const torsoSoup = (pose: Pose, m: Man): ReturnType<typeof buildTriChunks> => soupOf(pose, torsoTris.get(m.p)!).soup;
  /** How many of his carbine's samples lie inside his own torso with the carbine's bone at world `W`. */
  const carbineInside = (soup: ReturnType<typeof buildTriChunks>, m: Man, W: Xf): number => {
    const to = compose(W, invert(rig.restWorld.get(m.weapon)!));
    let n = 0;
    for (const q of gunSamples.get(m.p)!) {
      const r = apply(to, q);
      if (windingInside(r[0], r[1], r[2], soup)) n++;
    }
    return n;
  };
  // the launcher's samples by bone, and each arm's triangles (hand and forearm, the solid the gate reads)
  const launcherB = [spikeB, ...legB.values(), heldB.R, heldB.L];
  const launcherSamples = new Map(launcherB.map((b) => [b, samplesOf((i) => verts[i].joint === b && isGear(verts[i].role))]));
  // ---- the deployed death: a seated slump (round 11, 23 Dec 2026) -----------------------------------------------------
  // `fall` and `wreck` are the team hit AT THE SIGHT, and they start where `fire` ends, on every bone: the renderer
  // crossfades into `fall` in 0.15 s, and the Rifle Squad's captured fall starts STANDING, so a seated gunner rose 0.73 m
  // in that crossfade before he fell. Authored here, in code:
  //  - the gunner goes over BACKWARDS, away from the tripod: his pelvis and spine turn back about his seat, his feet stay
  //    where they are planted (the legs are solved to them), his hands leave the grips and his arms drop along his body;
  //  - the observer keels over SIDEWAYS from his kneel, away from the gunner, as he kneels (one turn about the ground
  //    under his hips), his arms dropping and the glasses falling back on their strap;
  //  - each is kept on the ground at every key (his lowest point at the kneel's clearance);
  //  - each carbine stays where `fire` has it on his spine, and lies down with him;
  //  - the launcher holds `fire`'s place in the WORLD (it hangs under his spine, so its bone is keyed against him).
  // On high and medium the ragdoll takes the men over at 0.20 s: both turns start at once (no pause), on a curve that
  // accelerates into the ground.
  const SLUMP_S = 1.5;
  const SLUMP_FPS = 60;
  const SLUMP_TURN_S: Record<Who, number> = { [G]: 0.75, [S]: 0.85 };
  const SLUMP_ARMS_S = 0.4;
  /** The gunner's legs are the solve by now (eased from `fire`'s own any slower, a thigh grazed a tripod leg at 0.125 s). */
  const SLUMP_LEGS_S = 0.15;
  const SLUMP_EXP = 1.4;
  /** How much of the gunner's backward turn his pelvis takes; his spine takes the rest. */
  const SLUMP_PELVIS_SHARE = 0.65;
  /** The pelvis may not rise above its `fire` height by more than this while a turn is chosen (the gate allows 170 mm:
   *  rolled back onto his seat and the pouches behind his hips, the hip joint reads 151.5 mm up at 100 degrees). */
  const SLUMP_RISE_MAX_M = 0.155;
  const SLUMP_BAKE_S = 1 / 120;
  const deployedDeath = (): void => {
    const ftr = tracksOf(anim('fire'));
    const K = rig.sample(ftr, clipRange(ftr)[1]);
    const W0 = rig.worldOf(spikeB, K);
    const under = (top: Node): Node[] => rig.nodes.filter((n) => { for (let x: Node | null | undefined = n; x; x = rig.parent.get(x)) if (x === top) return true; return false; });
    const pelvisOf = (m: Man): Node => rig.node(`${m.p}_pelvis`);
    const armsOf = (m: Man): Node[] => [...under(m.fire.upper), ...under(m.support.upper)];
    const armPts = new Map<Hand, Pt[]>();
    for (const m of [mG, mS]) for (const h of [m.fire, m.support]) { const set = new Set(under(h.upper)); armPts.set(h, m.body.filter((b) => set.has(b.joint))); }
    /** His arms let go: from where `fire` has them toward hanging straight along his body, by `a`. */
    const dropArms = (pose: Pose, m: Man, a: number): void => {
      const relaxed: Pose = new Map(pose);
      for (const n of armsOf(m)) atRest(relaxed, n);
      const down = norm(sub(rig.worldOf(pelvisOf(m), relaxed).t, rig.worldOf(m.neck, relaxed).t));
      for (const h of [m.fire, m.support]) {
        const dir = norm(sub(rig.worldOf(h.fore, relaxed).t, rig.worldOf(h.upper, relaxed).t));
        rotateWorld(rig, relaxed, h.upper, qfromToSafe(dir, down));
        // ...and not through the ground: a seated man's hanging hand is under his seat, so the arm swings forward of
        // him (5 degree steps) until all of it is on the ground or over it
        const pts = armPts.get(h)!;
        const fwdSwing = qaxis(scale(lateral(K, m), -1), deg(-5));
        for (let k = 0; k < 24 && lowestY(rig, relaxed, pts) < KNEEL_GROUND_CLEAR; k++) rotateWorld(rig, relaxed, h.upper, fwdSwing);
      }
      for (const n of armsOf(m)) pose.set(n, lerpXf(K.get(n) ?? rig.rest.get(n)!, relaxed.get(n)!, a));
    };
    const dropHead = (pose: Pose, m: Man, a: number): void => {
      for (const n of [m.neck, m.head]) pose.set(n, lerpXf(K.get(n) ?? rig.rest.get(n)!, rig.rest.get(n)!, a));
    };
    const onGround = (pose: Pose, m: Man): void => shiftRoot(rig, pose, m.kneeler, KNEEL_GROUND_CLEAR - lowestY(rig, pose, m.body));
    const pelvisY = (pose: Pose, m: Man): number => rig.worldOf(pelvisOf(m), pose).t[1];
    /** A solved leg is `fire`'s own leg at the first key and the solve by the time the arms are down: the solve does not
     *  return `fire`'s leg exactly (9 mm at a shin), and a step at the first key is what this clip exists to remove. */
    const ease = (pose: Pose, legs: readonly { thigh: Node; shin: Node; foot: Node }[], a: number): void => {
      for (const l of legs) for (const x of [l.thigh, l.shin, l.foot]) pose.set(x, lerpXf(K.get(x) ?? rig.rest.get(x)!, pose.get(x)!, a));
    };
    // -- the gunner
    const latG = lateral(K, mG);
    const fwdG = qrot(own(K, mG).r, [1, 0, 0]);
    const legsG = [mG.kneeler.back, mG.kneeler.front];
    const ankles = legsG.map((l) => rig.worldOf(l.foot, K).t);
    const soles = legsG.map((l) => rig.worldOf(l.foot, K).r);
    const poleG: V3 = [fwdG[0] * 0.3, 1, fwdG[2] * 0.3];
    const gunner = (pose: Pose, e: number, a: number, turn: number): void => {
      if (e <= 0) return;
      const back = (d: number): Q => qaxis(scale(latG, -1), deg(-d));
      rotateWorld(rig, pose, pelvisOf(mG), back(SLUMP_PELVIS_SHARE * turn * e));
      rotateWorld(rig, pose, mG.spine, back((1 - SLUMP_PELVIS_SHARE) * turn * e));
      // (his head stays as `fire` has it on his spine: let go to its rest, it met the butt of his slung carbine)
      dropArms(pose, mG, a);
      // the grips are drawn again: no fist is on them
      for (const g of [heldB.R, heldB.L]) pose.set(g, { ...(K.get(g) ?? rig.rest.get(g)!), s: 1 });
      for (let round = 0; round < 3; round++) {
        legsG.forEach((leg, i) => { legIK(rig, pose, leg, ankles[i], poleG); footWorld(rig, pose, leg, soles[i]); });
        if (e > 0) onGround(pose, mG);
      }
      legsG.forEach((leg, i) => { legIK(rig, pose, leg, ankles[i], poleG); footWorld(rig, pose, leg, soles[i]); });
      ease(pose, legsG, Math.min(1, a * (SLUMP_ARMS_S / SLUMP_LEGS_S)));
    };
    let turnG = 0, riseG = 0;
    for (let T = 105; T >= 40; T -= 5) {
      const pose: Pose = new Map(K);
      gunner(pose, 1, 1, T);
      turnG = T; riseG = pelvisY(pose, mG) - pelvisY(K, mG);
      if (riseG <= SLUMP_RISE_MAX_M) break;
    }
    // -- the observer
    const fwdS = qrot(own(K, mS).r, [1, 0, 0]);
    const away = sub(rig.worldOf(pelvisOf(mS), K).t, rig.worldOf(pelvisOf(mG), K).t);
    const side = Math.sign(dot(cross(fwdS, UP), away)) || 1;
    const rootS = rig.worldOf(mS.root, K);
    const hipS = rig.worldOf(pelvisOf(mS), K).t;
    const pivot: V3 = [hipS[0], 0, hipS[2]];
    const frontS = mS.kneeler.front;
    const ankleS = rig.worldOf(frontS.foot, K).t;
    const soleS = rig.worldOf(frontS.foot, K).r;
    const poleS: V3 = [fwdS[0], 0.35, fwdS[2]];
    const observer = (pose: Pose, e: number, a: number, turn: number): void => {
      if (e <= 0) return;
      const q = qaxis(fwdS, deg(side * turn * e));
      pose.set(mS.root, rig.localFor(mS.root, { t: add(pivot, qrot(q, sub(rootS.t, pivot))), r: qnorm(qmul(q, rootS.r)), s: rootS.s }, pose));
      dropHead(pose, mS, a);
      dropArms(pose, mS, a);
      pose.set(binosB, { ...lerpXf(K.get(binosB) ?? rig.rest.get(binosB)!, rig.rest.get(binosB)!, a), s: 1 });
      pose.set(strapB, { ...rig.rest.get(strapB)!, s: e > 0 ? 1 : 0 });
      // the leg he falls over gives: its foot stays planted and the knee folds forward along the ground (held stiff, it
      // propped him up and his pelvis rose 79 mm before he went over)
      const give = (): void => { legIK(rig, pose, frontS, ankleS, poleS); footWorld(rig, pose, frontS, soleS); };
      for (let round = 0; round < 3; round++) {
        give();
        if (e > 0) onGround(pose, mS);
      }
      give();
      ease(pose, [frontS], a);
    };
    const meanY = (pose: Pose, m: Man): number => {
      const cache = new Map<Node, Xf>();
      const world = (n: Node): Xf => rig.worldOf(n, pose, cache);
      let y = 0;
      for (const b of m.body) {
        if (b.influences) for (const f of b.influences) y += f.w * carry(rig, world, f.joint, f.p)[1];
        else y += carry(rig, world, b.joint, b.p)[1];
      }
      return y / m.body.length;
    };
    let turnS = 90, lowS = Infinity;
    for (let T = 70; T <= 110; T += 5) {
      const pose: Pose = new Map(K);
      observer(pose, 1, 1, T);
      const y = meanY(pose, mS);
      if (y < lowS - 1e-6) { lowS = y; turnS = T; }
    }
    // -- the keys
    const n = Math.round(SLUMP_S * SLUMP_FPS);
    const times = Array.from({ length: n + 1 }, (_, i) => i / SLUMP_FPS);
    const rise = { [G]: 0, [S]: 0 } as Record<Who, number>;
    const poses = times.map((t) => {
      const pose: Pose = new Map(K);
      const a = smoothstep(Math.min(1, t / SLUMP_ARMS_S));
      gunner(pose, Math.min(1, t / SLUMP_TURN_S[G]) ** SLUMP_EXP, a, turnG);
      observer(pose, Math.min(1, t / SLUMP_TURN_S[S]) ** SLUMP_EXP, a, turnS);
      for (const m of [mG, mS]) rise[m.p] = Math.max(rise[m.p], pelvisY(pose, m) - pelvisY(K, m));
      return pose;
    });
    // how much of the standing launcher is in either man, and of either man in it, over the slump (the gate reads it too)
    const bodyTris = tris.filter((t) => t.every((i) => !isGear(verts[i].role))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]);
    const lsoup = soupOf(K, launcherTris);
    // -- each carbine stays WITH its man (round 12; round 11 laid the gunner's 0.99 m off, across the gap, at 3.9 m/s).
    // The GUNNER's stays slung: it goes over with him, in his chest's own frame, and settles ON him, on its side and
    // level along his body, at the lowest lie that has none of it in either man (every place on the ground against
    // his side was reached through his torso, or faster than CARBINE_REL_MAX_MS; left riding him rigidly it stood
    // 766 mm up off his chest). The OBSERVER's lies down beside him as he keels over: off
    // his spine to the ground, on its side, level, its heading kept, at the nearest place to the point under it (0.1 m
    // grid) with none of it in either man or the launcher at rest or on the way, in the shortest time (0.1 s steps) that
    // keeps it at CARBINE_REL_MAX_MS or less against his chest or his firing hand.
    const CARBINE_REL_MAX_MS = 1.35;
    const CARBINE_LIE_FROM_M = 0.16;
    const rh = (scene.getExtras() as { rl_hands?: { weapons: Record<string, { q: Q }> } }).rl_hands!;
    const restBody = soupOf(poses[n], bodyTris);
    const laid: string[] = [];
    {
      const m = mG;
      const restW = rig.restWorld.get(m.weapon)!;
      const WK = rig.worldOf(m.weapon, K);
      const q = rh.weapons[m.p].q;
      const aR = qrot(q, [1, 0, 0]), uR = qrot(q, [0, 1, 0]);
      const ptsAt = (W: Xf): V3[] => { const to = compose(W, invert(restW)); return m.gun.map((b) => apply(to, b.p)); };
      const mid = (ps: V3[]): V3 => scale(ps.reduce((o, x) => add(o, x), [0, 0, 0] as V3), 1 / ps.length);
      const hip = rig.worldOf(pelvisOf(m), poses[n]).t, neck = rig.worldOf(m.neck, poses[n]).t;
      const along = norm([neck[0] - hip[0], 0, neck[2] - hip[2]]);
      const side = cross(UP, along);
      const torsoEnd = torsoSoup(poses[n], m);
      /** On its side and level over the point `u` of the way from his hips to his neck and `b` m to the side, turned `yawDeg` from his line, its lowest point `y` up. */
      const place = (u: number, b: number, yawDeg: number, y: number): Xf => {
        const h = qrot(qaxis(UP, deg(yawDeg)), along);
        const r1 = qnorm(qmul(qmul(qbasis(h, cross(UP, h)), qconj(qbasis(aR, uR))), restW.r));
        const ps = ptsAt({ t: [0, 0, 0], r: r1, s: 1 });
        const c = mid(ps);
        const low = Math.min(...ps.map((x) => x[1]));
        return { t: [hip[0] + (neck[0] - hip[0]) * u + side[0] * b - c[0], y - low, hip[2] + (neck[2] - hip[2]) * u + side[2] * b - c[2]], r: r1, s: 1 };
      };
      // every lie tried, each lowered to the first height (20 mm steps up from CARBINE_LIE_FROM_M) with none of it in
      // either man or the launcher; the lowest-topped first
      const lies: { W: Xf; what: string; top: number }[] = [];
      for (const u of [0.5, 0.7]) for (const b of [0, 0.1, -0.1]) for (const yaw of [0, 180]) {
        for (let y = CARBINE_LIE_FROM_M; y <= 0.6 + 1e-9; y += 0.02) {
          const W = place(u, b, yaw, y);
          if (carbineInside(restBody.soup, m, W) + carbineInside(lsoup.soup, m, W) !== 0) continue;
          // ON him: 40 mm lower, some of it is in his torso
          if (carbineInside(torsoEnd, m, { ...W, t: add(W.t, [0, -0.04, 0]) }) > 0) lies.push({ W, what: `${Math.round(u * 100)}% of the way from his hips to his neck, ${Math.round(b * 1000)} mm to the side, ${yaw === 0 ? 'muzzle to his head' : 'muzzle to his feet'}`, top: Math.max(...ptsAt(W).map((x) => x[1])) });
          break;
        }
      }
      lies.sort((p, q2) => p.top - q2.top);
      const spineK = rig.worldOf(m.spine, K), spineEnd = rig.worldOf(m.spine, poses[n]);
      const outL = norm(qrot(qconj(spineK.r), sub(mid(ptsAt(WK)), spineK.t)));
      const L0 = compose(invert(spineK), WK);
      /** Key `i` on its way to `W1` in `T` s: in his chest's own frame (it goes over with him), swung `sw` out from it at the middle. */
      const onWay = (i: number, W1: Xf, T: number, sw: number): Xf => {
        const u = smoothstep(Math.min(1, times[i] / T));
        const L = lerpXf(L0, compose(invert(spineEnd), W1), u);
        let W: Xf = { ...compose(rig.worldOf(m.spine, poses[i]), { ...L, t: add(L.t, scale(outL, (sw * Math.sin(Math.PI * u)) / spineK.s)) }), s: 1 };
        const low = Math.min(...ptsAt(W).map((x) => x[1]));
        if (low < KNEEL_GROUND_CLEAR) W = { ...W, t: add(W.t, [0, KNEEL_GROUND_CLEAR - low, 0]) };
        return W;
      };
      const chestAt = poses.map((pose) => invert(rig.worldOf(m.spine, pose)));
      const pace = (W1: Xf, T: number, sw: number): number => {
        let worst = 0, prev: V3 | null = null;
        for (let i = 0; i <= n; i++) {
          const now = scale(apply(chestAt[i], mid(ptsAt(i === 0 ? WK : onWay(i, W1, T, sw)))), spineK.s);
          if (prev) worst = Math.max(worst, len(sub(now, prev)) * SLUMP_FPS);
          prev = now;
        }
        return worst;
      };
      const torsoMemo = new Map<number, ReturnType<typeof torsoSoup>>();
      const torsoOn = (i: number): ReturnType<typeof torsoSoup> => { let t = torsoMemo.get(i); if (!t) { t = torsoSoup(poses[i], m); torsoMemo.set(i, t); } return t; };
      const clearOnWay = (W1: Xf, T: number, sw: number): boolean => {
        // every second key until he and it are both at rest (at nine way-points, 3 samples of it were in his torso at
        // 0.875 s, between two of them)
        for (let i = 2; i <= n; i += 2) {
          if (times[i] > Math.max(T, SLUMP_TURN_S[m.p]) + 2 / SLUMP_FPS) break;
          const W = onWay(i, W1, T, sw);
          if (carbineInside(torsoOn(i), m, W) + carbineInside(lsoup.soup, m, W) !== 0) return false;
        }
        return true;
      };
      const seek = (): { W1: Xf; what: string; T: number; sw: number; v: number } | null => {
        for (const lie of lies) for (const T of [0.8, 1.0, 1.2]) for (const sw of [0.1, 0.2, 0.3]) {
          const v = pace(lie.W, T, sw);
          if (v <= CARBINE_REL_MAX_MS && clearOnWay(lie.W, T, sw)) return { W1: lie.W, what: lie.what, T, sw, v };
        }
        return null;
      };
      const f = seek();
      if (!f) throw new Error(`${id}: none of ${lies.length} lies on the gunner's chest is reached clear of his torso and the launcher at ${CARBINE_REL_MAX_MS} m/s or less`);
      // -- and it stays AGAINST him on the way (24 Dec 2026; builder-j's death sheet showed it hanging in the air above him
      // at 0.4 s: the way above swings it out from his chest to clear his torso). The same lie at rest, but the way is
      // the straight one in his chest's frame, moved at each key along the line from his trunk's axis through the
      // carbine by the least that leaves none of it in his torso or the launcher (10 mm steps): out where the straight
      // way cuts him, in where it leaves him. The move in is eased in over CARBINE_HUG_IN_S (key 0 is the kneel's own
      // pose and is not ours to change) and out again as it comes to rest (the lie is the lie). Kept only if it holds
      // the pace; otherwise the swung way stands and the line below says so.
      const CARBINE_HUG_IN_S = 0.15;
      const CARBINE_HUG_STEP_M = 0.01;
      const CARBINE_NEAR_M = 0.05;
      // the gate's own limit less a margin (`at_team_refit.test.ts`, 1.5 m/s): at CARBINE_REL_MAX_MS no way stayed within
      // CARBINE_NEAR_M of him (1.4 s smoothed over 4 keys: 1.23 m/s, 70 mm off him at 0.87 s)
      const CARBINE_HUG_MAX_MS = 1.49;
      const insideAt = (i: number, W: Xf): number => carbineInside(torsoOn(i), m, W) + carbineInside(lsoup.soup, m, W);
      const dirAt = (i: number, W: Xf): V3 => {
        const a = rig.worldOf(pelvisOf(m), poses[i]).t, b = rig.worldOf(m.neck, poses[i]).t;
        const ax = norm(sub(b, a));
        const d0 = sub(mid(ptsAt(W)), scale(add(a, b), 0.5));
        const d = sub(d0, scale(ax, dot(d0, ax)));
        return len(d) > 1e-3 ? norm(d) : norm(qrot(rig.worldOf(m.spine, poses[i]).r, outL));
      };
      const moved = (W: Xf, d: V3, by: number): Xf => ({ ...W, t: add(W.t, scale(d, by)) });
      /** How far it is from his torso at key `i`: the least move toward his trunk's axis (10 mm steps) that puts some of it in him. */
      const gapAt = (i: number, W: Xf): number => {
        const d = dirAt(i, W);
        for (let g = 0; g <= 0.4 + 1e-9; g += CARBINE_HUG_STEP_M) if (carbineInside(torsoOn(i), m, moved(W, d, -g)) > 0) return g;
        return Infinity;
      };
      type Hug = { base: Xf[]; dirs: V3[]; raw: number[]; still: number };
      const hugRaw = (W1: Xf, T: number): Hug | null => {
        const base = poses.map((_, i) => (i === 0 ? WK : onWay(i, W1, T, 0)));
        const dirs = base.map((W, i) => dirAt(i, W));
        const still = Math.min(n, Math.ceil((Math.max(T, SLUMP_TURN_S[m.p]) + 2 / SLUMP_FPS) * SLUMP_FPS));
        const raw: number[] = [0];
        for (let i = 1; i <= still; i++) {
          let q = 0;
          if (insideAt(i, base[i]) > 0) {
            do q += CARBINE_HUG_STEP_M; while (q <= 0.4 && insideAt(i, moved(base[i], dirs[i], q)) > 0);
            if (q > 0.4) return null;
          } else {
            const u = smoothstep(Math.min(1, times[i] / T));
            let in_ = 0;
            while (in_ < 0.3 && insideAt(i, moved(base[i], dirs[i], -(in_ + CARBINE_HUG_STEP_M))) === 0) in_ += CARBINE_HUG_STEP_M;
            if (in_ < 0.3 - 1e-9) q = -in_ * Math.min(1, times[i] / CARBINE_HUG_IN_S) * (1 - u);
          }
          raw.push(q);
        }
        for (let i = still + 1; i <= n; i++) raw.push(raw[still]);
        return { base, dirs, raw, still };
      };
      /** `h` smoothed over `R` keys each side, never under what a key needs: the most of each key's neighbours, then their mean. */
      const hugWay = ({ base, dirs, raw, still }: Hug, R: number): { ws: (Xf | null)[]; v: number; worst: number; worstAt: number } | null => {
        const most = raw.map((_, i) => Math.max(...raw.slice(Math.max(0, i - R), i + R + 1)));
        const smooth = most.map((_, i) => { const w = most.slice(Math.max(0, i - R), i + R + 1); return w.reduce((o, x) => o + x, 0) / w.length; });
        const ws: (Xf | null)[] = [null];
        for (let i = 1; i <= n; i++) {
          let W = moved(base[i], dirs[i], smooth[i]);
          if (i <= still && insideAt(i, W) > 0) W = moved(base[i], dirs[i], raw[i]);
          if (i <= still && insideAt(i, W) > 0) return null;
          const low = Math.min(...ptsAt(W).map((x) => x[1]));
          if (low < KNEEL_GROUND_CLEAR) W = { ...W, t: add(W.t, [0, KNEEL_GROUND_CLEAR - low, 0]) };
          ws.push(W);
        }
        let v = 0, prev: V3 | null = null, worst = 0, worstAt = 0;
        for (let i = 0; i <= n; i++) {
          const W = ws[i] ?? WK;
          const now = scale(apply(chestAt[i], mid(ptsAt(W))), spineK.s);
          if (prev) v = Math.max(v, len(sub(now, prev)) * SLUMP_FPS);
          prev = now;
          if (i > 0 && i <= still && i % 2 === 0) { const g = gapAt(i, W); if (g > worst) { worst = g; worstAt = times[i]; } }
        }
        return { ws, v, worst, worstAt };
      };
      let hugged: (NonNullable<ReturnType<typeof hugWay>> & { T: number; R: number }) | null = null;
      const hugTried: string[] = [];
      for (const T of [1.2, 1.3, 1.4]) {
        const raw = hugRaw(f.W1, T);
        if (!raw) { hugTried.push(`${T} s no way clear`); continue; }
        for (const R of [2, 3, 4]) {
          const h = hugWay(raw, R);
          hugTried.push(`${T} s over ${R} keys ${h ? `${h.v.toFixed(2)} m/s, ${(h.worst * 1000).toFixed(0)} mm off him at most (at ${h.worstAt.toFixed(2)} s)` : 'not clear'}`);
          if (!h || h.v > CARBINE_HUG_MAX_MS) continue;
          // the nearest way; of two as near (or both within CARBINE_NEAR_M), the slower
          const near = (w: number): number => Math.max(w, CARBINE_NEAR_M + 1e-9);
          if (!hugged || near(h.worst) < near(hugged.worst) - 1e-9 || (Math.abs(near(h.worst) - near(hugged.worst)) <= 1e-9 && h.v < hugged.v)) hugged = { ...h, T, R };
        }
      }
      const gap0 = gapAt(0, WK);
      const ws = hugged ? hugged.ws : poses.map((_, i) => (i === 0 ? null : onWay(i, f.W1, f.T, f.sw)));
      poses.forEach((pose, i) => { const W = ws[i]; if (W) pose.set(m.weapon, { ...rig.localFor(m.weapon, W, pose), s: 1 }); });
      const restYs = ptsAt(f.W1).map((x) => x[1]);
      let passing = 0, passingAt = 0;
      for (let i = 6; i < n; i += 6) { const c = carbineInside(soupOf(poses[i], bodyTris).soup, m, ws[i]!); if (c > passing) { passing = c; passingAt = times[i]; } }
      laid.push(`${m.p}'s carbine stays slung and settles on him, ${f.what}, ${hugged ? `there in ${hugged.T} s against him all the way (smoothed over ${hugged.R} keys each side; tried: ${hugTried.join('; ')}; ${(gap0 * 1000).toFixed(0)} mm off him in the kneel, ${(hugged.worst * 1000).toFixed(0)} mm at most after, at ${hugged.worstAt.toFixed(2)} s), ${hugged.v.toFixed(2)} m/s at most against his chest` : `there in ${f.T} s swung ${(f.sw * 1000).toFixed(0)} mm out (no way against him held the pace: ${hugTried.join('; ')}), ${f.v.toFixed(2)} m/s at most against his chest`}, ${(Math.min(...restYs) * 1000).toFixed(0)} to ${(Math.max(...restYs) * 1000).toFixed(0)} mm up at rest; at most ${passing} of its ${m.gun.length} samples in a passing limb${passing ? ` (at ${passingAt.toFixed(2)} s)` : ''}`);
    }
    {
      const m = mS;
      const restW = rig.restWorld.get(m.weapon)!;
      const WK = rig.worldOf(m.weapon, K);
      const q = rh.weapons[m.p].q;
      const aR = qrot(q, [1, 0, 0]), uR = qrot(q, [0, 1, 0]);
      const aK = qrot(qmul(WK.r, qconj(restW.r)), aR);
      const h = norm([aK[0], 0, aK[2]]);
      const r1 = qnorm(qmul(qmul(qbasis(h, cross(UP, h)), qconj(qbasis(aR, uR))), restW.r));
      const ptsAt = (W: Xf): V3[] => { const to = compose(W, invert(restW)); return m.gun.map((b) => apply(to, b.p)); };
      const mid = (ps: V3[]): V3 => scale(ps.reduce((o, x) => add(o, x), [0, 0, 0] as V3), 1 / ps.length);
      const c0 = mid(ptsAt(WK));
      const place = (off: V3): Xf => {
        const ps = ptsAt({ t: [0, 0, 0], r: r1, s: 1 });
        const c = mid(ps);
        const low = Math.min(...ps.map((x) => x[1]));
        return { t: [c0[0] + off[0] - c[0], KNEEL_GROUND_CLEAR - low, c0[2] + off[2] - c[2]], r: r1, s: 1 };
      };
      const grid: V3[] = [];
      for (let x = -0.5; x <= 0.5 + 1e-9; x += 0.1) for (let z = -0.5; z <= 0.5 + 1e-9; z += 0.1) grid.push([Math.round(x * 10) / 10, 0, Math.round(z * 10) / 10]);
      grid.sort((p, q2) => len(p) - len(q2));
      /** Where the carbine is at key `i` on its way to `W1`, there in `T` seconds: off his spine, never under the ground. */
      const onWay = (i: number, W1: Xf, T: number): Xf => {
        let W = lerpXf(rig.worldOf(m.weapon, poses[i]), W1, smoothstep(Math.min(1, times[i] / T)));
        const low = Math.min(...ptsAt(W).map((x) => x[1]));
        if (low < KNEEL_GROUND_CLEAR) W = { ...W, t: add(W.t, [0, KNEEL_GROUND_CLEAR - low, 0]) };
        return W;
      };
      const hand = m.fire.st.hand;
      const handAt = poses.map((pose) => rig.worldOf(hand, pose).t);
      const chestAt = poses.map((pose) => invert(rig.worldOf(m.spine, pose)));
      /** Its fastest against his chest or his firing hand, whichever it keeps nearer pace with, m/s. */
      const pace = (W1: Xf, T: number): number => {
        let worst = 0, prev: { c: V3; inChest: V3 } | null = null;
        for (let i = 0; i <= n; i++) {
          const c = mid(ptsAt(i === 0 ? WK : onWay(i, W1, T)));
          const now = { c, inChest: apply(chestAt[i], c) };
          if (prev) worst = Math.max(worst, Math.min(len(sub(now.inChest, prev.inChest)), len(sub(sub(now.c, handAt[i]), sub(prev.c, handAt[i - 1])))) * SLUMP_FPS);
          prev = now;
        }
        return worst;
      };
      const clearOnWay = (W1: Xf, T: number): boolean => {
        for (const u of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
          const i = Math.round(u * T * SLUMP_FPS);
          const W = onWay(i, W1, T);
          if (carbineInside(torsoSoup(poses[i], m), m, W) + carbineInside(lsoup.soup, m, W) !== 0) return false;
        }
        return true;
      };
      const seek = (): { W1: Xf; off: V3; T: number; v: number } | null => {
        for (const off of grid) {
          const W1 = place(off);
          if (carbineInside(restBody.soup, m, W1) + carbineInside(lsoup.soup, m, W1) !== 0) continue;
          for (let T = 0.6; T <= 1.4 + 1e-9; T += 0.1) {
            const v = pace(W1, T);
            if (v <= CARBINE_REL_MAX_MS && clearOnWay(W1, T)) return { W1, off, T, v };
          }
        }
        return null;
      };
      const f = seek();
      if (!f) throw new Error(`${id}: no place within 0.5 m lays ${m.p}'s carbine clear of both men and the launcher at ${CARBINE_REL_MAX_MS} m/s or less`);
      const ws = poses.map((_, i) => (i === 0 ? null : onWay(i, f.W1, f.T)));
      poses.forEach((pose, i) => { const W = ws[i]; if (W) pose.set(m.weapon, { ...rig.localFor(m.weapon, W, pose), s: 1 }); });
      const pts = ptsAt(f.W1);
      const hEnd = handAt[n];
      laid.push(`${m.p}'s carbine lies (${f.off.map((x) => Math.round(x * 1000)).join(', ')}) mm from under where it hung, there in ${f.T.toFixed(1)} s at ${f.v.toFixed(2)} m/s at most against his chest or hand, ${(Math.max(...pts.map((x) => x[1])) * 1000).toFixed(0)} mm at its highest, its nearest point ${(Math.min(...pts.map((x) => len(sub(x, hEnd)))) * 1000).toFixed(0)} mm from his firing hand (${hand.getName()})`);
    }
    const lpts: V3[] = [];
    { const c = new Map<Node, Xf>(); for (const bone of launcherB) for (const q of launcherSamples.get(bone)!) lpts.push(carry(rig, (x) => rig.worldOf(x, K, c), bone, q)); }
    let clash = 0;
    poses.forEach((pose, i) => {
      if (i % 6 !== 0 && i !== n) return;
      const body = soupOf(pose, bodyTris);
      for (const q of lpts) if (q[0] >= body.lo[0] && q[1] >= body.lo[1] && q[2] >= body.lo[2] && q[0] <= body.hi[0] && q[1] <= body.hi[1] && q[2] <= body.hi[2] && windingInside(q[0], q[1], q[2], body.soup)) clash++;
      const c = new Map<Node, Xf>();
      const world = (x: Node): Xf => rig.worldOf(x, pose, c);
      for (const m of [mG, mS]) for (const b of m.body) {
        let r: V3 = [0, 0, 0];
        if (b.influences) for (const f of b.influences) r = add(r, scale(carry(rig, world, f.joint, f.p), f.w));
        else r = carry(rig, world, b.joint, b.p);
        if (r[0] >= lsoup.lo[0] && r[1] >= lsoup.lo[1] && r[2] >= lsoup.lo[2] && r[0] <= lsoup.hi[0] && r[1] <= lsoup.hi[1] && r[2] <= lsoup.hi[2] && windingInside(r[0], r[1], r[2], lsoup.soup)) clash++;
      }
    });
    const bones = rig.nodes.filter((x) => CREW.some((p) => x.getName().startsWith(`${p}_`)));
    const clear = (a: Animation): void => {
      for (const c of a.listChannels()) {
        const sm = c.getSampler();
        c.dispose();
        if (sm) {
          const io = [sm.getInput(), sm.getOutput()];
          sm.dispose();
          for (const acc of io) if (acc && acc.listParents().every((x) => x === root)) acc.dispose();
        }
      }
    };
    const write = (a: Animation, tt: number[], pp: Pose[]): void => {
      clear(a);
      for (const b of bones) {
        const at = (q: Pose): Xf => q.get(b) ?? rig.rest.get(b)!;
        writeTrack(doc, a, b, 'translation', tt, pp.flatMap((q) => [...at(q).t]));
        writeTrack(doc, a, b, 'rotation', tt, pp.flatMap((q) => [...at(q).r]));
        writeTrack(doc, a, b, 'scale', tt, pp.flatMap((q) => { const k = at(q).s; return [k, k, k]; }));
      }
    };
    const fallA = anim('fall'), wreckA = anim('wreck');
    write(fallA, times, poses);
    write(wreckA, [0, 1 / 48], [poses[n], poses[n]]);
    // the launcher against his fall: its bone keyed every 1/120 s on the clip as written, so it does not wobble between
    // the body's keys
    for (const c of [fallA, wreckA]) {
      const tr = tracksOf(c);
      const [t0, t1] = clipRange(tr);
      const dense = [t0, t1];
      for (let t = t0; t < t1; t += SLUMP_BAKE_S) dense.push(t);
      const bake = Array.from(new Set(dense.map((t) => Math.fround(t)))).sort((x, y) => x - y);
      const locals = bake.map((t) => rig.localFor(spikeB, { t: W0.t, r: W0.r, s: 1 }, rig.sample(tr, t)));
      writeTrack(doc, c, spikeB, 'translation', bake, locals.flatMap((x) => [...x.t]));
      writeTrack(doc, c, spikeB, 'rotation', bake, locals.flatMap((x) => [...x.r]));
      writeTrack(doc, c, spikeB, 'scale', [t0, t1], [1, 1, 1, 1, 1, 1]);
    }
    lines.push(`at_team fall / wreck: a seated slump from fire's last key, ${times.length} keys over ${SLUMP_S} s; the gunner goes back ${turnG} deg (pelvis ${SLUMP_PELVIS_SHARE}), his pelvis ${(riseG * 1000).toFixed(1)} mm over its fire height at rest and ${(rise[G] * 1000).toFixed(1)} at most; the observer keels ${turnS} deg to his ${side > 0 ? 'right' : 'left'}, his pelvis ${(rise[S] * 1000).toFixed(1)} mm over at most; ${laid.join('; ')}; ${clash} samples of the launcher in a man or of a man in it`);
  };
  const armTris = new Map<Hand, [Pt, Pt, Pt][]>();
  for (const m of men.values()) for (const h of [m.fire, m.support]) {
    armTris.set(h, tris.filter((t) => t.every((i) => (verts[i].joint === h.fore || verts[i].joint === h.st.hand) && !isGear(verts[i].role))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]));
  }
  const binoSamples = samplesOf((i) => verts[i].joint === binosB);
  /** How many samples of the glasses, their bone at world `W`, lie inside the observer's head, neck or torso. */
  const binosInside = (soup: ReturnType<typeof buildTriChunks>, W: Xf): number => {
    const to = compose(W, invert(rig.restWorld.get(binosB)!));
    let n = 0;
    for (const q of binoSamples) {
      const r = apply(to, q);
      if (windingInside(r[0], r[1], r[2], soup)) n++;
    }
    return n;
  };
  /** How many samples of the launcher, as it is drawn under `pose`, lie inside this hand and forearm. */
  const launcherInArm = (pose: Pose, h: Hand): number => {
    const { soup, lo, hi } = soupOf(pose, armTris.get(h)!);
    let n = 0;
    for (const b of launcherB) {
      const W = rig.worldOf(b, pose);
      if (W.s < 1e-3) continue;
      const to = compose(W, invert(rig.restWorld.get(b)!));
      for (const q of launcherSamples.get(b)!) {
        const r = apply(to, q);
        if (r[0] < lo[0] || r[0] > hi[0] || r[1] < lo[1] || r[1] > hi[1] || r[2] < lo[2] || r[2] > hi[2]) continue;
        if (windingInside(r[0], r[1], r[2], soup)) n++;
      }
    }
    return n;
  };
  const POLE: V3 = [-0.2, -1, 0];
  const manOf = new Map<Hand, Man>([...men.values()].flatMap((m) => [[m.fire, m], [m.support, m]] as [Hand, Man][]));
  const elbowOut = new Map<Who, number>([[G, 0], [S, 0]]);
  let spotChosen = false;
  /** The charge on an elbow that stands over its shoulder or out beyond it (ELBOW_*). */
  const elbowCharge = (h: Hand) => (pose: Pose): number => {
    const m = manOf.get(h)!;
    const sh = rig.worldOf(h.upper, pose).t, el = rig.worldOf(h.fore, pose).t;
    const lat = lateral(pose, m);
    const out = Math.sign(dot(sub(sh, rig.worldOf(m.spine, pose).t), lat)) || 1;
    const o = out * dot(sub(el, sh), lat);
    const floor = restOut(h) + elbowOut.get(m.p)!;
    return (m === mS ? ELBOW_WEIGHT_GLASSES : ELBOW_WEIGHT) * (Math.max(0, el[1] - (sh[1] - ELBOW_UNDER_M)) + Math.max(0, o - Math.max(ELBOW_OUT_M, floor)) + Math.max(0, floor - o));
  };
  /** How far outboard of its shoulder the sculpt has this elbow, the arm against his ribs: no elbow goes further in
   *  (charged in alone, an elbow went 125 mm inboard of its shoulder, through his chest). */
  const restOuts = new Map<Hand, number>();
  const restOut = (h: Hand): number => {
    let v = restOuts.get(h);
    if (v === undefined) {
      const sh = rig.restWorld.get(h.upper)!.t, el = rig.restWorld.get(h.fore)!.t, sp = rig.restWorld.get(manOf.get(h)!.spine)!.t;
      v = Math.abs(el[2] - sp[2]) - Math.abs(sh[2] - sp[2]);
      restOuts.set(h, v);
    }
    return v;
  };
  const elbowNotes = new Map<string, { over: number; out: number }>();
  const noteElbow = (h: Hand, pose: Pose, which: string): void => {
    const m = manOf.get(h)!;
    const sh = rig.worldOf(h.upper, pose).t, el = rig.worldOf(h.fore, pose).t;
    const lat = lateral(pose, m);
    const out = Math.sign(dot(sub(sh, rig.worldOf(m.spine, pose).t), lat)) || 1;
    const key = `${tagNow} ${m.p} ${which}`;
    const was = elbowNotes.get(key) ?? { over: -Infinity, out: -Infinity };
    elbowNotes.set(key, { over: Math.max(was.over, el[1] - sh[1]), out: Math.max(was.out, out * dot(sub(el, sh), lat)) });
  };
  /** Try each of ELBOW_OUT_CHOICES_M for `m`'s two fists as `place` puts them on a copy of `pose`; keep the one that
   *  leaves the fewest of his arm vertices in his own head, neck and torso (the least out on a tie). */
  const chooseElbows = (what: string, m: Man, place: (trial: Pose) => void, pose: Pose): void => {
    let least = Infinity, pick = 0;
    const read: string[] = [];
    const clear = (): void => { for (const h of [m.fire, m.support]) { h.searched = false; setHandMemoryOf(h.st, undefined); } };
    for (const out of ELBOW_OUT_CHOICES_M) {
      elbowOut.set(m.p, out);
      clear();
      const trial: Pose = new Map(pose);
      place(trial);
      const n = armsInBody(trial, m);
      read.push(`${Math.round(out * 1000)} mm ${n}`);
      if (n < least) { least = n; pick = out; }
    }
    elbowOut.set(m.p, pick);
    clear();
    armNotes.push(`${tagNow} ${m.p} on ${what}, elbows out by / arm vertices in his body: ${read.join(', ')}; took ${Math.round(pick * 1000)}`);
  };
  const gripOnce = (pose: Pose, h: Hand, s: Station, fresh: boolean): { cost: number; stretch: number } => {
    const nodes = [h.upper, h.fore, h.st.hand];
    const tryAt = (sign: 1 | -1, theta: number): { cost: number; stretch: number; inside: number } => {
      const saved = nodes.map((n) => pose.get(n)!);
      const fo = frame(s.point, scale(s.axis, sign), rollAbout(s.axis, s.ref, theta));
      const r = placeHand(rig, pose, { ...h.st }, compose(fo, invert(fcOf(h, s))), h.st.restPole ?? POLE, 0, undefined, elbowCharge(h));
      const stretch = wristStretch(pose, h);
      // a launcher's fist: nothing of the launcher inside the hand or the forearm (each sample counts as a whole cost)
      const inside = s.launcher ? launcherInArm(pose, h) : 0;
      nodes.forEach((n, i) => pose.set(n, saved[i]));
      return { cost: r.cost + 4 * Math.max(0, stretch - 0.01) + 0.6 * stretch + inside, stretch, inside };
    };
    let best: { sign: 1 | -1; theta: number; cost: number; stretch: number; inside: number } | null = null;
    const consider = (sign: 1 | -1, theta: number): void => {
      const r = tryAt(sign, theta);
      const cost = r.cost + (h.searched ? (0.0004 * Math.abs(theta - h.theta) * (180 / Math.PI)) / 10 + (sign !== h.sign ? 0.05 : 0) : 0);
      if (!best || cost < best.cost) best = { sign, theta, cost, stretch: r.stretch, inside: r.inside };
    };
    if (fresh || !h.searched) {
      for (const sign of [1, -1] as const) for (let k = 0; k < 24; k++) consider(sign, (k * Math.PI) / 12);
      const b0 = best!;
      for (const d of [-7.5, 7.5, -3.75, 3.75]) consider(b0.sign, b0.theta + deg(d));
    } else {
      // the roll holds from key to key (a fist that rolls 7.5 degrees between two keys leaves its station by 0.2 mm
      // halfway, the wrist swinging on a chord): it turns only where the arm stretches or the launcher comes into it,
      // and then by the least step that mends it
      consider(h.sign, h.theta);
      const mended = (): boolean => (best as unknown as { stretch: number; inside: number }).stretch <= 0.004 && (best as unknown as { inside: number }).inside === 0;
      for (const d of [2.5, 5, 7.5, 15]) {
        if (mended()) break;
        consider(h.sign, h.theta - deg(d));
        consider(h.sign, h.theta + deg(d));
      }
      if ((best as unknown as { stretch: number }).stretch > 0.006) {
        for (let d = 22.5; d <= MAX_ROLL_STEP_DEG + 1e-9; d += 7.5) { consider(h.sign, h.theta - deg(d)); consider(h.sign, h.theta + deg(d)); }
      }
    }
    const b = best!;
    h.theta = b.theta; h.sign = b.sign; h.searched = true;
    const fo = frame(s.point, scale(s.axis, b.sign), rollAbout(s.axis, s.ref, b.theta));
    placeHand(rig, pose, h.st, compose(fo, invert(fcOf(h, s))), h.st.restPole ?? POLE, 0, undefined, elbowCharge(h));
    noteElbow(h, pose, h === manOf.get(h)!.fire ? 'firing' : 'support');
    return { cost: b.cost, stretch: wristStretch(pose, h) };
  };
  /** One fist onto a station, the shoulder sliding toward it where the arm falls short; the roll searched. */
  const grip = (pose: Pose, h: Hand, s: Station, fresh: boolean): { cost: number; stretch: number; inside: number } => {
    const restUpper = rig.rest.get(h.upper)!;
    pose.set(h.upper, { ...pose.get(h.upper)!, t: restUpper.t });
    let r = gripOnce(pose, h, s, fresh);
    for (const k of [0.5, 1]) {
      if (r.stretch < 0.004) break;
      const saved = [h.upper, h.fore, h.st.hand].map((n) => pose.get(n)!);
      const th = h.theta, sg = h.sign;
      pose.set(h.upper, { ...pose.get(h.upper)!, t: restUpper.t });
      protract(pose, h, s.point, k);
      const r2 = gripOnce(pose, h, s, false);
      if (r2.stretch < r.stretch - 0.002) r = r2;
      else {
        [h.upper, h.fore, h.st.hand].forEach((n, i) => pose.set(n, saved[i]));
        h.theta = th; h.sign = sg;
      }
    }
    return { ...r, inside: s.launcher ? launcherInArm(pose, h) : 0 };
  };
  const ground = (pose: Pose, m: Man): void => {
    const lo = lowestY(rig, pose, m.body);
    if (lo < KNEEL_GROUND_CLEAR - 1e-4) shiftRoot(rig, pose, m.kneeler, KNEEL_GROUND_CLEAR - lo);
  };
  /** The upper body as the sculpt holds it: both arms and the carbine at their rest in the spine's frame, the fists closed
   *  on the carbine across the chest (the hands are fused to it: their rest relation IS the hold). */
  const sculptHold = (pose: Pose, m: Man): void => {
    for (const n of [m.weapon, m.fire.upper, m.fire.fore, m.fire.st.hand, m.support.upper, m.support.fore, m.support.st.hand]) atRest(pose, n);
  };
  // ---- the carbine's swing clear of the legs (`mortar-crew.ts`'s B1, held swings only) -------------------------------
  const segDist = (q: V3, a: V3, b: V3): number => {
    const ab = sub(b, a);
    const u = Math.max(0, Math.min(1, dot(sub(q, a), ab) / Math.max(1e-12, dot(ab, ab))));
    return len(sub(q, add(a, scale(ab, u))));
  };
  interface Seg { a: Node; b: Node; r: number }
  interface Gun { pts: V3[]; pivot: V3; bind: Xf; legs: Seg[]; trunk: Seg[]; d0: number[][]; muzzle: V3 }
  const guns = new Map<Who, Gun>();
  for (const m of men.values()) {
    const all = verts.filter((v) => v.joint === m.weapon).map((v) => v.p);
    const pts = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 500)) === 0);
    const pivot = all.reduce((a, q) => (q[1] > a[1] ? q : a));
    const cap = (a: Node, b: Node): Seg => {
      const A0 = rig.restWorld.get(a)!.t, B0 = rig.restWorld.get(b)!.t;
      const ds = verts.filter((v) => v.joint === a).map((v) => segDist(v.p, A0, B0)).sort((x, y) => x - y);
      return { a, b, r: ds[Math.floor(0.9 * (ds.length - 1))] };
    };
    const legs = [m.kneeler.front, m.kneeler.back].flatMap((leg) => [cap(leg.thigh, leg.shin), cap(leg.shin, leg.foot)]);
    const trunk = [cap(m.spine, m.neck), cap(m.support.upper, m.support.fore), cap(m.fire.upper, m.fire.fore)];
    const d0 = trunk.map((sg) => pts.map((q) => sg.r - segDist(q, rig.restWorld.get(sg.a)!.t, rig.restWorld.get(sg.b)!.t)));
    const b0 = rig.restWorld.get(m.weapon)!.t;
    const muzzle = all.reduce((a, q) => (len(sub(q, b0)) > len(sub(a, b0)) ? q : a));
    guns.set(m.p, { pts, pivot, bind: rig.restWorld.get(m.weapon)!, legs, trunk, d0, muzzle });
  }
  /** Degrees about his forward axis, his lateral one and the vertical; then metres stood off his chest along his forward. */
  type Swing = readonly [number, number, number, number];
  const swingNotes: string[] = [];
  const armNotes: string[] = [];
  /** How many clear swings of a HELD carbine are compared by his arms. */
  const HELD_SWING_CHOICES = 48;
  /** The swings tried, least first: about his forward axis and his lateral one (SWING_STEP_DEG apart to SWING_MAX_DEG),
   *  and about the vertical through the sling point (10 degrees apart to 30). */
  const swingsTo = (maxDeg: number, stepDeg: number, yawMax: number, yawStep: number, offMax: number): Swing[] => {
    const out: [number, number, number, number, number][] = [];
    for (let d = 0; d <= offMax + 1e-9; d += 0.01) {
      for (let c = -yawMax; c <= yawMax; c += yawStep) {
        for (let a = -maxDeg; a <= maxDeg; a += stepDeg) {
          for (let b = -maxDeg; b <= maxDeg; b += stepDeg) out.push([a, b, c, d, Math.abs(a) + Math.abs(b) + 2 * Math.abs(c) + 1000 * d]);
        }
      }
    }
    return out.sort((x, y) => x[4] - y[4]).map(([a, b, c, d]) => [a, b, c, Math.round(d * 100) / 100] as const);
  };
  const SWINGS: Swing[] = swingsTo(SWING_MAX_DEG, SWING_STEP_DEG, 30, 10, SWING_STANDOFF_MAX_M);
  /** ...and where none of those is clear, a hung carbine is tried further (round 3: in the huddle the gunner's had no
   *  clear swing beside the launcher, and stood 336 vertices deep in the CLU). */
  const SWINGS_WIDE: Swing[] = swingsTo(90, 15, 90, 15, 0.25);
  /** The carbine at its sculpted seat in the spine's frame under `pose`, and what a swing about its sling point does there:
   *  `total` is how far the swing is from clear (1 + metres while it is not SWING_CLEAR_M outside his legs, or deeper in
   *  his trunk's capsules than the sculpt holds it, or not hanging muzzle-down; else a thousandth for each sample of it
   *  inside his torso by winding number, the gate's own reading); `apply` puts it there. `held`: his two fists go with it
   *  (the observer, whose fists the sculpt closed on it). */
  const swingAt = (pose: Pose, m: Man, held: boolean, steep = false): { total: (sw: Swing) => number; apply: (sw: Swing) => void } => {
    atRest(pose, m.weapon);
    const g = guns.get(m.p)!;
    const W0 = rig.worldOf(m.weapon, pose);
    const toNow = compose(W0, invert(g.bind));
    const pts = g.pts.map((q) => apply(toNow, q));
    const pivot = apply(toNow, g.pivot);
    const w = rig.worlds(pose);
    const segs = g.legs.map((l) => ({ a: w(l.a).t, b: w(l.b).t, r: l.r }));
    const tsegs = g.trunk.map((l) => ({ a: w(l.a).t, b: w(l.b).t, r: l.r }));
    const sR = qmul(rig.worldOf(m.spine, pose).r, qconj(rig.restWorld.get(m.spine)!.r));
    const fwd = qrot(sR, [1, 0, 0]), lat = qrot(sR, [0, 0, 1]), upS = qrot(sR, UP);
    const rotAt = (sw: Swing): Q => qmul(qaxis(upS, deg(sw[2])), qmul(qaxis(fwd, deg(sw[0])), qaxis(lat, deg(sw[1]))));
    const muz = apply(toNow, g.muzzle);
    const miss = (q: Q, off: V3): number => {
      let worst = Infinity, deeper = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const r = add(add(pivot, qrot(q, sub(pts[i], pivot))), off);
        for (const sg of segs) worst = Math.min(worst, segDist(r, sg.a, sg.b) - sg.r);
        // a held carbine is read against the spine alone: his own arms hold it
        for (let k = 0; k < (held ? 1 : tsegs.length); k++) deeper = Math.max(deeper, tsegs[k].r - segDist(r, tsegs[k].a, tsegs[k].b) - Math.max(0, g.d0[k][i]));
      }
      // (the wider search holds it steeper, within CARBINE_STEEP_DEG of straight down: round 3's took it near level
      // in the huddle, its muzzle 0.185 m from the observer)
      const need = steep ? Math.max(CARBINE_HANG_M, Math.cos(deg(CARBINE_STEEP_DEG)) * len(sub(W0.t, muz))) : CARBINE_HANG_M;
      const hang = held ? 0 : Math.max(0, need - (add(pivot, qrot(q, sub(W0.t, pivot)))[1] - add(pivot, qrot(q, sub(muz, pivot)))[1]));
      return Math.max(0, SWING_CLEAR_M - worst) + Math.max(0, deeper - SWING_TRUNK_SLACK_M) + hang;
    };
    const at = (q: Q, off: V3): Xf => ({ t: add(add(pivot, qrot(q, sub(W0.t, pivot))), off), r: qnorm(qmul(q, W0.r)), s: W0.s });
    let soup: ReturnType<typeof buildTriChunks> | null = null;
    let lsoup: ReturnType<typeof buildTriChunks> | null = null;
    return {
      total: (sw) => {
        const q = rotAt(sw), off = scale(fwd, sw[3]);
        const v = miss(q, off);
        if (v > 0) return 1 + v;
        soup ??= torsoSoup(pose, m);
        // the gunner's carbine hangs beside his own load: no sample of it inside the launcher either (round 2's huddle
        // left 666 of its vertices in the CLU; nothing read the one against the other)
        if (m === mG) lsoup ??= launcherSoup(pose);
        return (carbineInside(soup, m, at(q, off)) + (lsoup ? carbineInside(lsoup, m, at(q, off)) : 0)) * 1e-3;
      },
      apply: (sw) => {
        const Wn = at(rotAt(sw), scale(fwd, sw[3]));
        pose.set(m.weapon, rig.localFor(m.weapon, Wn, pose));
        if (held) {
          const delta = compose(Wn, invert(g.bind));
          for (const h of [m.support, m.fire]) placeHand(rig, pose, h.st, delta, h.st.restPole ?? POLE);
        }
      },
    };
  };
  /** One swing for a whole clip: the least that is clear at every key read (a dozen across the clip), or the one that
   *  misses least; then every key takes it. `fixed`: that swing, no search. */
  const settle = (tag: string, poses: Pose[], m: Man, held: boolean, fixed?: Swing): Swing => {
    let pick: Swing = fixed ?? [0, 0, 0, 0];
    const zeros: Swing[] = [];
    if (!fixed) {
      const step = Math.max(1, Math.floor(poses.length / 12));
      const evals = poses.filter((_, i) => i % step === 0).map((p) => swingAt(p, m, held));
      let best = Infinity;
      for (const c of SWINGS) {
        let worst = 0;
        for (const e of evals) {
          worst = Math.max(worst, e.total(c));
          if (worst >= best) break;
        }
        if (worst < best) { best = worst; pick = c; }
        if (worst === 0) zeros.push(c);
        if (best === 0 && (!held || zeros.length >= HELD_SWING_CHOICES)) break;
      }
      if (best > 0 && !held) {
        const before = best;
        best = Infinity;
        const evalsWide = poses.filter((_, i) => i % step === 0).map((p) => swingAt(p, m, held, true));
        for (const c of SWINGS_WIDE) {
          let worst = 0;
          for (const e of evalsWide) {
            worst = Math.max(worst, e.total(c));
            if (worst >= best) break;
          }
          if (worst < best) { best = worst; pick = c; }
          if (best === 0) break;
        }
        armNotes.push(`${tag} ${m.p} carbine: none of the usual swings clear (${before >= 1 ? 'in his legs' : `${Math.round(before * 1e3)} samples in`}), the wider search took (${pick.join(', ')})${best > 0 ? `, ${best >= 1 ? `${((best - 1) * 1000).toFixed(0)} mm short of clear` : `${Math.round(best * 1e3)} samples still in`}` : ''}`);
      }
      if (held && zeros.length > 1) {
        // a held carbine takes his fists with it: of the first clear swings, the one that leaves the fewest of his arm
        // vertices in his own chest (round 3: the least swing alone read 122 in the observer's walk, the next 59)
        // (read at nine keys across the clip: at three, a walk's choice read 27 there and 48 between them)
        const at3 = Array.from({ length: 9 }, (_, k) => poses[Math.min(poses.length - 1, Math.round((k * (poses.length - 1)) / 8))]);
        let least = Infinity;
        const read: string[] = [];
        for (const c of zeros) {
          let w = 0;
          for (const p0 of at3) {
            const trial: Pose = new Map(p0);
            setHoldDt(null);
            swingAt(trial, m, held).apply(c);
            w = Math.max(w, armsInBody(trial, m));
          }
          read.push(`${w}`);
          if (w < least) { least = w; pick = c; }
        }
        for (const h of [m.fire, m.support]) setHandMemoryOf(h.st, undefined);
        armNotes.push(`${tag} ${m.p} held swings read ${read.join(' / ')}, took ${least}`);
      }
      swingNotes.push(`${tag} ${m.p} (${pick.slice(0, 3).join(', ')}) deg${pick[3] > 0 ? ` and ${Math.round(pick[3] * 1000)} mm off` : ''}${best >= 1 ? `, ${((best - 1) * 1000).toFixed(0)} mm short of clear` : best > 0 ? `, ${Math.round(best * 1e3)} samples in his torso` : ''}`);
    }
    setHoldDt(null);
    for (const p of poses) swingAt(p, m, held).apply(pick);
    return pick;
  };

  // ---- stations ------------------------------------------------------------------------------------------------------
  const sp = ax.spike;
  const onL = (M: Xf, p: V3, axis: V3, ref: V3, thicker = 0): Station => ({ point: apply(M, p), axis: qrot(M.r, norm(axis)), ref: qrot(M.r, ref), thicker });
  const gripSt = (M: Xf, side: 'R' | 'L'): Station => ({ ...onL(M, lerp3(sp.grips[side].bottom, sp.grips[side].top, 0.5), sub(sp.grips[side].top, sp.grips[side].bottom), [1, 0, 0]), launcher: true });
  const stats = { stretch: 0, where: '' };
  const intrude = { worst: 0, where: '' };
  let tagNow = '';
  const note = (who: string, r: { stretch: number; inside?: number }): void => {
    if (r.stretch > stats.stretch) { stats.stretch = r.stretch; stats.where = `${tagNow} ${who}`; }
    if ((r.inside ?? 0) > intrude.worst) { intrude.worst = r.inside ?? 0; intrude.where = `${tagNow} ${who}`; }
  };

  // ---- the carry (idle, move, moveFire, pinned) -------------------------------------------------------------------------
  /** The launcher on the shoulder (its bone's rest, riding his spine), its legs folded; `level`: the bore turned back to
   *  CARRY_PITCH_DEG in the world about where it rests. Then his fists on the CLU's two grips; his carbine hanging in front. */
  const spikeSamples = launcherSamples.get(spikeB)!;
  /** The launcher as `seat` leaves it on his shoulder, moved `off` metres straight out from his head (level). */
  const seat = (pose: Pose, level: boolean, off: number): void => {
    seatAtRest(pose, level);
    if (!off) return;
    const cw = rig.worldOf(spikeB, pose);
    const d = sub(cw.t, rig.worldOf(mG.head, pose).t);
    const side = norm(cross(qrot(modelOf(pose, spikeB, Lrest).r, [1, 0, 0]), UP));
    const dir = scale(side, Math.sign(dot(d, side)) || 1);
    pose.set(spikeB, { ...rig.localFor(spikeB, { ...cw, t: add(cw.t, scale(dir, off)) }, pose), s: 1 });
  };
  const carryNotes: string[] = [];
  /** The least stand-off (5 mm steps) that leaves no sample of the canister and CLU inside his head, neck or torso at any
   *  body pose read: one a clip, found on the bodies before the fists are placed. */
  const carryOff = (tag: string, bodies: Pose[], level: boolean, prep: (p: Pose) => void): number => {
    const step = Math.max(1, Math.floor(bodies.length / 12));
    const read = bodies.filter((_, i) => i % step === 0).map((b) => { const p = new Map(b); prep(p); return { p, soup: torsoSoup(p, mG) }; });
    let pick = 0, left = Infinity;
    for (let d = 0; d <= CARRY_STANDOFF_MAX_M + 1e-9; d += 0.005) {
      let worst = 0;
      for (const r of read) {
        seat(r.p, level, d);
        const to = compose(rig.worldOf(spikeB, r.p), invert(rig.restWorld.get(spikeB)!));
        let n = 0;
        for (const q of spikeSamples) { const x = apply(to, q); if (windingInside(x[0], x[1], x[2], r.soup)) n++; }
        worst = Math.max(worst, n);
      }
      if (worst < left) { left = worst; pick = d; }
      if (worst === 0) break;
    }
    carryNotes.push(`${tag} ${Math.round(pick * 1000)} mm${left ? `, ${left} samples still inside` : ''}`);
    return pick;
  };
  const carryIt = (pose: Pose, fresh: boolean, level: boolean, off = 0): void => {
    seat(pose, level, off);
    carryHands(pose, fresh);
  };
  // the bore's own turn off his heading where it rests (the bind pose): the sweep is taken about that, not about zero
  const rest0Turn: number | null = (() => {
    const bx = qrot(Lrest.r, [1, 0, 0]);
    const fw = qrot(restXf({ t: [0, 0, 0], r: qbasis([1, 0, 0], UP) }).r, [1, 0, 0]);
    return Math.atan2(dot(cross(fw, norm([bx[0], 0, bx[2]])), UP), dot(fw, norm([bx[0], 0, bx[2]])));
  })();
  const seatAtRest = (pose: Pose, level: boolean): void => {
    atRest(pose, spikeB);
    foldLegs(pose);
    if (level) {
      const M0 = modelOf(pose, spikeB, Lrest);
      const bx = qrot(M0.r, [1, 0, 0]);
      // its heading: his own, and CARRY_SWEEP_FRAC of his shoulders' turn off it
      const fw = qrot(own(pose, mG).r, [1, 0, 0]);
      const bh = norm([bx[0], 0, bx[2]]);
      const turn = Math.atan2(dot(cross(fw, bh), UP), dot(fw, bh));
      const h = qrot(qaxis(UP, (rest0Turn ?? 0) + CARRY_SWEEP_FRAC * (turn - (rest0Turn ?? 0))), fw);
      const want = add(scale(h, Math.cos(deg(CARRY_PITCH_DEG))), scale(UP, Math.sin(deg(CARRY_PITCH_DEG))));
      const q = qfromToSafe(bx, want);
      const pivot = apply(M0, [sp.carry_x, 0, 0]);
      const cw = rig.worldOf(spikeB, pose);
      const placed: Xf = { t: add(pivot, qrot(q, sub(cw.t, pivot))), r: qnorm(qmul(q, cw.r)), s: cw.s };
      pose.set(spikeB, { ...rig.localFor(spikeB, placed, pose), s: 1 });
    }
  };
  const carryHands = (pose: Pose, fresh: boolean): void => {
    const M = modelOf(pose, spikeB, Lrest);
    atRest(pose, mG.weapon);
    fistsOn(pose, ['R', 'L']);
    if (fresh) chooseElbows('the grips, carried', mG, (trial) => { grip(trial, mG.fire, gripSt(M, 'R'), true); grip(trial, mG.support, gripSt(M, 'L'), true); }, pose);
    note(`${G} firing fist on the right grip`, grip(pose, mG.fire, gripSt(M, 'R'), fresh));
    note(`${G} support fist on the left grip`, grip(pose, mG.support, gripSt(M, 'L'), fresh));
  };
  const spotterCarries = (pose: Pose): void => {
    sculptHold(pose, mS);
    atRest(pose, binosB);
    atRest(pose, strapB);
  };
  const hangNotes: string[] = [];
  /** The glasses and their strap, hanging at rest on his chest, stood off it along his forward by the least (5 mm steps)
   *  that leaves no sample of the glasses inside his head, neck or torso at any key read: one stand-off a clip. */
  const hangClear = (tag: string, poses: Pose[]): void => {
    const step = Math.max(1, Math.floor(poses.length / 12));
    const read = poses.filter((_, i) => i % step === 0).map((p) => {
      const sR = qmul(rig.worldOf(mS.spine, p).r, qconj(rig.restWorld.get(mS.spine)!.r));
      return { soup: torsoSoup(p, mS), W: rig.worldOf(binosB, p), fwd: qrot(sR, [1, 0, 0]) };
    });
    let pick = BINO_HANG_MAX_M, left = Infinity;
    for (let d = 0; d <= BINO_HANG_MAX_M + 1e-9; d += 0.005) {
      const worst = Math.max(...read.map((r) => binosInside(r.soup, { ...r.W, t: add(r.W.t, scale(r.fwd, d)) })));
      if (worst < left) { left = worst; pick = d; }
      if (worst === 0) break;
    }
    hangNotes.push(`${tag} ${Math.round(pick * 1000)} mm${left ? `, ${left} samples still inside` : ''}`);
    for (const p of poses) {
      const sR = qmul(rig.worldOf(mS.spine, p).r, qconj(rig.restWorld.get(mS.spine)!.r));
      for (const b of [binosB, strapB]) {
        const W = rig.worldOf(b, p);
        p.set(b, { ...rig.localFor(b, { ...W, t: add(W.t, scale(qrot(sR, [1, 0, 0]), pick)) }, p), s: 1 });
      }
    }
  };
  const sampled = (name: string, fps = AT_FPS): { times: number[]; at: (t: number) => Pose; t0: number } => {
    const tr = tracksOf(anim(name));
    const [a, b] = clipRange(tr);
    const n = Math.max(2, Math.round((b - a) * fps));
    return { times: Array.from({ length: n + 1 }, (_, i) => (i / n) * (b - a)), at: (t) => rig.sample(tr, a + t), t0: a };
  };
  const loop = (poses: Pose[]): Pose[] => { poses[poses.length - 1] = new Map(poses[0]); return poses; };
  const fresh = (): void => { setHoldDt(null); for (const m of men.values()) for (const h of [m.fire, m.support]) { h.searched = false; setHandMemoryOf(h.st, undefined); } };

  // idle
  tagNow = 'idle';
  const idleSrc = sampled('idle');
  fresh();
  const idleOff = carryOff('idle', idleSrc.times.map((t) => idleSrc.at(t)), true, () => undefined);
  const idlePoses = idleSrc.times.map((t, fi) => {
    setHoldDt(fi === 0 ? null : 1 / AT_FPS);
    const pose = idleSrc.at(t);
    carryIt(pose, fi === 0, true, idleOff);
    spotterCarries(pose);
    return pose;
  });
  settle('idle', idlePoses, mG, false);
  settle('idle', idlePoses, mS, true);
  hangClear('idle', idlePoses);
  loop(idlePoses);
  const idleStretch = stats.stretch;
  lines.push(`at_team idle: ${idleSrc.times.length} keys over ${idleSrc.times[idleSrc.times.length - 1].toFixed(2)} s; worst wrist stretch ${(idleStretch * 1000).toFixed(1)} mm (${stats.where})`);

  // move / moveFire
  tagNow = 'move';
  stats.stretch = 0;
  const moveTracks = tracksOf(anim('move'));
  const [m0, m1] = clipRange(moveTracks);
  const moveKeys = Array.from(new Set([...moveTracks.values()].flatMap((tr) => Array.from(tr.times)))).sort((a, b) => a - b);
  const moveTimes = moveKeys.flatMap((t, i) => {
    const next = moveKeys[i + 1];
    return next !== undefined ? Array.from({ length: MOVE_SUBKEYS }, (_, k) => t + ((next - t) * k) / MOVE_SUBKEYS) : [t];
  });
  fresh();
  const sweep = { lo: Infinity, hi: -Infinity };
  const moveOff = carryOff('move', moveTimes.map((t) => rig.sample(moveTracks, t)), true, (p) => pitch(p, mG, mG.spine, LOAD_LEAN_DEG));
  // two laps: the second starts where the first ended, so the hands' solution closes on itself (one lap left the last
  // key 27 degrees of upper arm from the first, a jump every stride)
  const moveLap = (first: boolean): Pose[] => moveTimes.map((t, fi) => {
    setHoldDt(fi === 0 ? (first ? null : moveTimes[1] - moveTimes[0]) : t - moveTimes[fi - 1]);
    const pose = rig.sample(moveTracks, t);
    pitch(pose, mG, mG.spine, LOAD_LEAN_DEG);
    carryIt(pose, fi === 0 && first, true, moveOff);
    {
      const bx = qrot(modelOf(pose, spikeB, Lrest).r, [1, 0, 0]);
      const fw = qrot(own(pose, mG).r, [1, 0, 0]);
      const a = (Math.atan2(dot(cross(fw, norm([bx[0], 0, bx[2]])), UP), dot(fw, norm([bx[0], 0, bx[2]]))) * 180) / Math.PI;
      sweep.lo = Math.min(sweep.lo, a); sweep.hi = Math.max(sweep.hi, a);
    }
    spotterCarries(pose);
    return pose;
  });
  moveLap(true);
  sweep.lo = Infinity; sweep.hi = -Infinity;
  const movePoses = moveLap(false);
  settle('move', movePoses, mG, false);
  settle('move', movePoses, mS, true);
  hangClear('move', movePoses);
  loop(movePoses);
  const moveStretch = stats.stretch;
  lines.push(`at_team move: ${moveTimes.length} keys over ${(m1 - m0).toFixed(3)} s, the gunner leaning ${LOAD_LEAN_DEG} deg further, the carried bore sweeping ${(sweep.hi - sweep.lo).toFixed(1)} deg about his heading; worst wrist stretch ${(moveStretch * 1000).toFixed(1)} mm (${stats.where})`);

  // pinned
  tagNow = 'pinned';
  stats.stretch = 0;
  const pinSrc = sampled('pinned');
  fresh();
  const pinnedBody = (pose: Pose): void => {
    for (const n of [mG.spine, mG.neck, mG.head]) atRest(pose, n);
    pitch(pose, mG, mG.spine, PINNED_FOLD_DEG);
  };
  const pinnedOff = carryOff('pinned', pinSrc.times.map((t) => pinSrc.at(t)), false, pinnedBody);
  const pinnedLap = (first: boolean): Pose[] => pinSrc.times.map((t, fi) => {
    setHoldDt(fi === 0 && first ? null : 1 / AT_FPS);
    const pose = pinSrc.at(t);
    pinnedBody(pose);
    carryIt(pose, fi === 0 && first, false, pinnedOff);
    spotterCarries(pose);
    for (const m of men.values()) ground(pose, m);
    return pose;
  });
  pinnedLap(true);
  const pinnedPoses = pinnedLap(false);
  settle('pinned', pinnedPoses, mG, false);
  settle('pinned', pinnedPoses, mS, true);
  hangClear('pinned', pinnedPoses);
  // ...and on the ground again, now the carbines are swung (the observer's went 1.5 mm under at one key)
  for (const pose of pinnedPoses) {
    for (const m of men.values()) {
      const lo = Math.min(lowestY(rig, pose, m.body), lowestY(rig, pose, m.gun));
      if (lo < KNEEL_GROUND_CLEAR - 1e-4) shiftRoot(rig, pose, m.kneeler, KNEEL_GROUND_CLEAR - lo);
    }
  }
  loop(pinnedPoses);
  const pinnedStretch = stats.stretch;
  lines.push(`at_team pinned: ${pinSrc.times.length} keys, the gunner folded ${PINNED_FOLD_DEG} deg under the launcher; worst wrist stretch ${(pinnedStretch * 1000).toFixed(1)} mm (${stats.where})`);

  // ---- the deployed launcher (kneel, fire) ----------------------------------------------------------------------------
  tagNow = 'kneel';
  stats.stretch = 0;
  // keyed at KNEEL_FPS: the observer's arms follow the glasses, the glasses his eye, and at AT_FPS a fist carried by joints
  // that each turn straight between two keys left its barrel by 0.12 mm halfway
  const kneelSrc = sampled('kneel', KNEEL_FPS);
  /** The gunner's kneeling torso: leaning to the sight, his head level along the team's heading. */
  const gunnerSeat = (pose: Pose, lean: number): void => {
    for (const n of [mG.spine, mG.neck, mG.head]) atRest(pose, n);
    pitch(pose, mG, mG.spine, lean);
    const want = qmul(own(pose, mG).r, rig.restWorld.get(mG.head)!.r);
    rotateWorld(rig, pose, mG.head, qmul(want, qconj(rig.worldOf(mG.head, pose).r)));
  };
  /** The gunner from the hips down, SEATED: his root lowered until his buttocks (the lowest of his pelvis and thighs) rest
   *  on the ground, each ankle SIT_ANKLE_FWD_M ahead of its hip and SIT_ANKLE_OUT_M (his own left, right) outboard, the knee up, the sole flat
   *  and on the ground. */
  const seatPts = mG.body.filter((b) => /_(pelvis|hip_[LR]|thigh_[LR])$/.test(b.joint.getName()));
  const sitLower = (pose: Pose): void => {
    const k = mG.kneeler;
    const legs = [[k.back, k.backFoot], [k.front, k.frontFoot]] as const;
    // both legs are solved from the standing rest, not from the kneel's legs: `legIK` turns a thigh by the shortest arc
    // from where it is, so the leg that came from the kneel's grounded knee kept a roll about its own axis that the
    // other did not, and the skin between the spine and that thigh stretched for it (11 triangles on the left, 2 on the
    // right, at the same hip angle)
    for (const [leg] of legs) for (const n of [leg.thigh, leg.shin, leg.foot]) atRest(pose, n);
    const mid = rig.worldOf(mG.spine, pose).t[2];
    const o = own(pose, mG);
    const fwd = qrot(o.r, [1, 0, 0]);
    const hips0 = legs.map(([leg]) => rig.worldOf(leg.thigh, pose).t);
    const ankles = legs.map(([leg], i): V3 => {
      const out = Math.sign(hips0[i][2] - mid) || 1;
      return [hips0[i][0] + fwd[0] * SIT_ANKLE_FWD_M, leg.ankleRest[1], hips0[i][2] + fwd[2] * SIT_ANKLE_FWD_M + out * SIT_ANKLE_OUT_M[leg.thigh.getName().endsWith('_L') ? 'L' : 'R']];
    });
    const pole: V3 = [fwd[0] * 0.3, 1, fwd[2] * 0.3];
    shiftRoot(rig, pose, k, 0.15 - hips0[0][1]);
    for (let round = 0; round < 4; round++) {
      legs.forEach(([leg], i) => {
        legIK(rig, pose, leg, ankles[i], pole);
        footWorld(rig, pose, leg, [0, 0, 0, 1]);
      });
      shiftRoot(rig, pose, k, KNEEL_GROUND_CLEAR - lowestY(rig, pose, seatPts));
    }
    legs.forEach(([leg, foot], i) => {
      legIK(rig, pose, leg, ankles[i], pole);
      footWorld(rig, pose, leg, [0, 0, 0, 1]);
      plantLeg(rig, pose, leg, foot, KNEEL_GROUND_CLEAR);
    });
  };
  // where the launcher stands: its eye point on his eye at the kneel's first key, the bore level along his heading
  let deployed: Xf | null = null;
  let spreads: number[] = [];
  // the gunner from the hips down, as the kneel's first key has him: a man braced at a sight is still (left to the kneel's
  // own breath, his eye wandered 18.7 mm about the eyepiece, into the cup)
  const gLower = rig.nodes.filter((n) => n.getName().startsWith(`${G}_`) && !mG.owned.includes(n) && !props.includes(n));
  let anchor: Pose | null = null;
  const eyeMiss = { worst: 0 };
  let binoGap: number | null = null;
  const raise = (pose: Pose, fresh0: boolean): void => {
    const w = rig.worlds(pose);
    const eye = carry(rig, w, mS.head, mS.eye);
    const turn = qmul(w(mS.head).r, qconj(rig.restWorld.get(mS.head)!.r));
    const f = qrot(turn, [1, 0, 0]);
    // the glasses' own +Y (toward the eyepieces) back at his face, their own +X up
    const at = (gap: number): Xf => ({ t: add(eye, scale(f, 0.5 * ax.binos.length + gap)), r: qnorm(qmul(turn, qaxis([0, 0, 1], deg(90)))), s: 1 });
    if (binoGap === null) {
      // the eye relief: the least (5 mm steps from BINO_EYE_GAP_M) that leaves nothing of the glasses inside his head
      const soup = torsoSoup(pose, mS);
      let left = Infinity;
      for (let g = BINO_EYE_GAP_M; g <= BINO_EYE_GAP_MAX_M + 1e-9; g += 0.005) {
        placeModel(pose, binosB, Brest, at(g));
        const n = binosInside(soup, rig.worldOf(binosB, pose));
        if (n < left) { left = n; binoGap = g; }
        if (n === 0) break;
      }
      hangNotes.push(`at his eyes ${Math.round((binoGap ?? 0) * 1000)} mm off${left ? `, ${left} samples still inside` : ''}`);
    }
    const B = at(binoGap ?? BINO_EYE_GAP_M);
    placeModel(pose, binosB, Brest, B);
    atRest(pose, strapB, 0);
    const barrel = (z: number, thicker: number): Station => ({ point: apply(B, [0, -BINO_FIST_FWD_M, z]), axis: qrot(B.r, [0, 1, 0]), ref: qrot(B.r, [1, 0, 0]), thicker });
    // his right fist on the right barrel (glTF +Z), his left on the left
    const zFire = Math.sign(dot(sub(w(mS.fire.upper).t, w(mS.support.upper).t), qrot(B.r, [0, 0, 1]))) * 0.5 * ax.binos.spacing;
    if (!spotChosen) {
      spotChosen = true;
      chooseElbows('the glasses', mS, (trial) => {
        grip(trial, mS.fire, barrel(zFire, BARREL_THICKER_M.fire), true);
        grip(trial, mS.support, barrel(-zFire, BARREL_THICKER_M.support), true);
      }, pose);
    }
    note(`${S} firing fist on its barrel`, grip(pose, mS.fire, barrel(zFire, BARREL_THICKER_M.fire), fresh0));
    note(`${S} support fist on its barrel`, grip(pose, mS.support, barrel(-zFire, BARREL_THICKER_M.support), fresh0));
  };
  const kneelFrame = (pose: Pose, fi: number, recoil: number): Pose => {
    if (anchor) for (const n of gLower) pose.set(n, anchor.get(n) ?? rig.rest.get(n)!);
    else sitLower(pose);
    gunnerSeat(pose, SIT_LEAN_DEG - recoil);
    if (!anchor) {
      ground(pose, mG);
      anchor = new Map(pose);
    }
    ground(pose, mS);
    if (!deployed) {
      gunnerSeat(pose, SIT_LEAN_DEG);
      const eye = carry(rig, rig.worlds(pose), mG.head, mG.eye);
      const o = own(pose, mG);
      deployed = { t: sub(eye, qrot(o.r, sp.eye)), r: o.r, s: 1 };
      gunnerSeat(pose, SIT_LEAN_DEG - recoil);
    }
    placeModel(pose, spikeB, Lrest, deployed);
    const eNow = deployLegs(pose);
    if (fi === 0 && recoil === 0) spreads = eNow;
    const eyeNow = carry(rig, rig.worlds(pose), mG.head, mG.eye);
    if (recoil === 0) eyeMiss.worst = Math.max(eyeMiss.worst, len(sub(eyeNow, apply(deployed, sp.eye))));
    fistsOn(pose, ['R', 'L']);
    if (fi === 0 && recoil === 0) {
      const D0 = deployed;
      chooseElbows('the grips, deployed', mG, (trial) => { grip(trial, mG.fire, gripSt(D0, 'R'), true); grip(trial, mG.support, gripSt(D0, 'L'), true); }, pose);
    }
    note(`${G} firing fist on the right grip`, grip(pose, mG.fire, gripSt(deployed, 'R'), fi === 0));
    note(`${G} support fist on the left grip`, grip(pose, mG.support, gripSt(deployed, 'L'), fi === 0));
    raise(pose, fi === 0);
    return pose;
  };
  fresh();
  const kneelPoses = kneelSrc.times.map((t, fi) => {
    setHoldDt(fi === 0 ? null : 1 / KNEEL_FPS);
    return kneelFrame(kneelSrc.at(t), fi, 0);
  });
  const gKneelSwing = settle('kneel', kneelPoses, mG, false);
  const sKneelSwing = settle('kneel', kneelPoses, mS, false);
  loop(kneelPoses);
  const kneelStretch = stats.stretch;
  const D = deployed as unknown as Xf;
  const hubY = apply(D, sp.hub)[1];
  lines.push(
    `at_team kneel: ${kneelSrc.times.length} keys; the launcher stands with its bore ${apply(D, [0, 0, 0])[1].toFixed(3)} m up, level, the tripod's head ${hubY.toFixed(3)} m up, ` +
      `its fixed ${sp.leg_length} m legs spread ${spreads.map((e) => e.toFixed(1)).join(' / ')} deg to the ground; the gunner's eye ${carry(rig, rig.worlds(kneelPoses[0]), mG.head, mG.eye)[1].toFixed(3)} m up; it stays within ${(eyeMiss.worst * 1000).toFixed(1)} mm of the sight's eye point; ` +
      `worst wrist stretch ${(kneelStretch * 1000).toFixed(1)} mm (${stats.where})`
  );
  {
    // the tripod and the launcher against the gunner's whole body (legs and boots included), at the kneel's first key
    const bodyG = tris.filter((t) => t.every((i) => verts[i].joint.getName().startsWith(`${G}_`) && !isGear(verts[i].role) && !props.includes(verts[i].joint))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]);
    const { soup } = soupOf(kneelPoses[0], bodyG);
    const hits: string[] = [];
    for (const b of launcherB) {
      const W = rig.worldOf(b, kneelPoses[0]);
      if (W.s < 1e-3) continue;
      const to = compose(W, invert(rig.restWorld.get(b)!));
      let n = 0;
      for (const q of launcherSamples.get(b)!) { const r = apply(to, q); if (windingInside(r[0], r[1], r[2], soup)) n++; }
      if (n) hits.push(`${n} on ${b.getName()}`);
    }
    lines.push(`at_team kneel: samples of the standing launcher inside the gunner's body (legs and boots included): ${hits.length ? hits.join(', ') : 'none'}`);
  }
  {
    // the observer is not in the 30 degree cone behind the canister's rear (the plan's 6.2)
    const rear = apply(D, [0, 0, 0]);
    const back = scale(qrot(D.r, [1, 0, 0]), -1);
    const to = sub(rig.worldOf(mS.spine, kneelPoses[0]).t, rear);
    const off = (Math.acos(dot(norm([to[0], 0, to[2]]), norm([back[0], 0, back[2]]))) * 180) / Math.PI;
    lines.push(`at_team kneel: the observer kneels ${off.toFixed(0)} deg off the line behind the canister's rear, ${len([to[0], 0, to[2]]).toFixed(2)} m from it`);
    if (!draft && off < 30) throw new Error(`${id}: the observer kneels ${off.toFixed(0)} deg off the canister's rear: inside the back-blast cone`);
  }
  // fire: the kneel, with the shot
  tagNow = 'fire';
  stats.stretch = 0;
  const kick = (t: number): number => RECOIL_DEG * (t <= RECOIL_PEAK_S ? smoothstep(t / RECOIL_PEAK_S) : 1 - smoothstep((t - RECOIL_PEAK_S) / (RECOIL_END_S - RECOIL_PEAK_S)));
  fresh();
  // the rock is keyed four times as often as the rest (through the rock an arm's joints turn about a degree a key at
  // AT_FPS, and a fist carried by joints that each turn straight between two keys leaves its grip by 0.07 mm halfway)
  const fireTimes = kneelSrc.times.flatMap((t, i) => {
    const next = kneelSrc.times[i + 1];
    return next !== undefined && t < RECOIL_END_S ? Array.from({ length: FIRE_ROCK_SUBKEYS }, (_, k) => k).map((k) => t + ((next - t) * k) / FIRE_ROCK_SUBKEYS) : [t];
  });
  const firePoses = fireTimes.map((t, fi) => {
    setHoldDt(fi === 0 ? null : t - fireTimes[fi - 1]);
    return kneelFrame(kneelSrc.at(t), fi, kick(t));
  });
  settle('fire', firePoses, mG, false, gKneelSwing);
  settle('fire', firePoses, mS, false, sKneelSwing);
  firePoses[0] = new Map(kneelPoses[0]);
  firePoses[firePoses.length - 1] = new Map(kneelPoses[0]);
  const fireStretch = stats.stretch;
  lines.push(`at_team fire: the kneel with a ${RECOIL_DEG} deg rock at ${RECOIL_PEAK_S} s, back by ${RECOIL_END_S} s; worst wrist stretch ${(fireStretch * 1000).toFixed(1)} mm (${stats.where})`);
  setHoldDt(null);

  // ---- the carried tripod against the men ------------------------------------------------------------------------------
  // One pitch for the four carry clips: the least of STOW_PITCHES_DEG at which no sample of a leg is inside either man
  // (the whole body, both men) at any pose read. A leg's local depends on the pitch alone, so it is set after the fact.
  {
    const bodyAll = tris.filter((t) => t.every((i) => !isGear(verts[i].role))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]);
    const pick = (ps: Pose[]): Pose[] => [0, 0.25, 0.5, 0.75].map((f) => ps[Math.floor(f * (ps.length - 1))]);
    const readPoses = [...pick(idlePoses), ...pick(movePoses), ...pick(pinnedPoses)];
    const inAt = (pitch: number): number => {
      let n = 0;
      for (const p0 of readPoses) {
        const pose: Pose = new Map(p0);
        foldLegs(pose, pitch);
        const body = soupOf(pose, bodyAll);
        const cache = new Map<Node, Xf>();
        for (const bone of legB.values()) for (const q of launcherSamples.get(bone)!) {
          const r = carry(rig, (x: Node) => rig.worldOf(x, pose, cache), bone, q);
          if (r[0] < body.lo[0] || r[1] < body.lo[1] || r[2] < body.lo[2] || r[0] > body.hi[0] || r[1] > body.hi[1] || r[2] > body.hi[2]) continue;
          if (windingInside(r[0], r[1], r[2], body.soup)) n++;
        }
      }
      return n;
    };
    let P = 0, left = Infinity;
    const tried: string[] = [];
    for (const pitch of STOW_PITCHES_DEG) {
      const n = inAt(pitch);
      tried.push(`${pitch}: ${n}`);
      if (n < left) { left = n; P = pitch; }
      if (n === 0) break;
    }
    if (left !== 0) throw new Error(`${id}: the closed tripod meets a man at every pitch tried (${tried.join(', ')}): hang it straight down instead`);
    for (const ps of [idlePoses, movePoses, pinnedPoses]) for (const pose of ps) foldLegs(pose, P);
    lines.push(`at_team carry: the tripod closed and swung forward on its hinges, ${P} deg up from the bore's direction (samples of a leg in a man, by pitch: ${tried.join(', ')})`);
  }
  // ---- the transitions -------------------------------------------------------------------------------------------------
  const ownedAll = [...mG.owned, ...mS.owned, ...props];
  const transition = (name: 'kneelIn' | 'kneelOut'): { times: number[]; poses: Pose[]; nodes: Node[] } => {
    const a = anim(name);
    const tr = tracksOf(a);
    const [t0, t1] = clipRange(tr);
    const times = Array.from(new Set([...tr.values()].flatMap((x) => Array.from(x.times)))).sort((x, y) => x - y);
    const from = name === 'kneelIn' ? idlePoses[0] : kneelPoses[0];
    const to = name === 'kneelIn' ? kneelPoses[0] : idlePoses[0];
    const nodes = [...new Set([...[...tr.values()].map((x) => x.node), ...ownedAll, ...gLower])];
    const poses = times.map((t) => {
      const pose = rig.sample(tr, t);
      const u = smoothstep((t - t0) / (t1 - t0));
      for (const n of ownedAll) pose.set(n, lerpXf(from.get(n) ?? rig.rest.get(n)!, to.get(n) ?? rig.rest.get(n)!, u));
      // the gunner sits and rises: his hips and legs go from the carry's first key to the seat (the Rifle Squad's own
      // transition kneels him), and he is kept out of the ground on the way
      for (const n of gLower) pose.set(n, lerpXf(from.get(n) ?? rig.rest.get(n)!, to.get(n) ?? rig.rest.get(n)!, u));
      ground(pose, mG);
      return pose;
    });
    // the kneeling end IS the kneel's first key, whole (its bodies are grounded there, and the tripod stands on that ground)
    const k = name === 'kneelIn' ? poses.length - 1 : 0;
    for (const n of nodes) poses[k].set(n, kneelPoses[0].get(n) ?? rig.rest.get(n)!);
    // between its two swings a carbine passed through its man's chest (round 5: 7 samples of the gunner's, mid-way): it
    // stands off along his forward by a bump that is nothing at both ends, the least (10 mm steps) that leaves no sample
    // of it in his torso at any key, nor of the gunner's in his launcher
    for (const m of men.values()) {
      const us = times.map((t) => (t - t0) / (t1 - t0));
      const base = poses.map((pz) => rig.worldOf(m.weapon, pz));
      const inAt = (i: number, d: number): number => {
        const pz = poses[i];
        const f = qrot(qmul(rig.worldOf(m.spine, pz).r, qconj(rig.restWorld.get(m.spine)!.r)), [1, 0, 0]);
        const W: Xf = { t: add(base[i].t, scale(f, d * Math.sin(Math.PI * us[i]))), r: base[i].r, s: base[i].s };
        return carbineInside(torsoSoup(pz, m), m, W) + (m === mG ? carbineInside(launcherSoup(pz), m, W) : 0);
      };
      let D = 0, left = Infinity;
      for (let d = 0; d <= 0.3 + 1e-9; d += 0.01) {
        let n = 0;
        for (let i = 1; i < poses.length - 1; i++) n += inAt(i, d);
        if (n < left) { left = n; D = d; }
        if (n === 0) break;
      }
      if (D > 0) {
        for (let i = 1; i < poses.length - 1; i++) {
          const pz = poses[i];
          const f = qrot(qmul(rig.worldOf(m.spine, pz).r, qconj(rig.restWorld.get(m.spine)!.r)), [1, 0, 0]);
          pz.set(m.weapon, rig.localFor(m.weapon, { t: add(base[i].t, scale(f, D * Math.sin(Math.PI * us[i]))), r: base[i].r, s: base[i].s }, pz));
        }
        swingNotes.push(`${name} ${m.p} stood ${Math.round(D * 1000)} mm off mid-way${left ? `, ${left} samples still in` : ''}`);
      }
    }
    return { times: times.map((t) => t - t0), poses, nodes };
  };
  const tIn = transition('kneelIn');
  const tOut = transition('kneelOut');
  lines.push(`at_team kneelIn / kneelOut: ${tIn.times.length} / ${tOut.times.length} keys over ${tIn.times[tIn.times.length - 1].toFixed(3)} / ${tOut.times[tOut.times.length - 1].toFixed(3)} s`);
  lines.push(`at_team launcher: at most ${intrude.worst} of its samples inside a hand or forearm that holds it${intrude.worst ? ` (${intrude.where})` : ''}`);
  if (!draft && intrude.worst > 0) throw new Error(`${id}: ${intrude.worst} samples of the launcher inside the arm that holds it (${intrude.where})`);
  lines.push(`at_team elbows, the highest over the shoulder joint and the furthest outboard of it, mm: ${[...elbowNotes].map(([k, v]) => `${k} ${(v.over * 1000).toFixed(0)} / ${(v.out * 1000).toFixed(0)}`).join('; ')}`);
  lines.push(`at_team launcher on the shoulder, stood out from his head: ${carryNotes.join('; ')}`);
  lines.push(`at_team glasses, stood off his chest where they hang, and their eye relief: ${hangNotes.join('; ')}`);
  lines.push(`at_team carbines, each swung about its sling point clear of his legs and out of his torso (one swing a clip): ${swingNotes.join('; ')}`);
  lines.push(`at_team arms: ${armNotes.join('; ')}`);
  const worst = Math.max(idleStretch, moveStretch, pinnedStretch, kneelStretch, fireStretch);
  if (worst > MAX_WRIST_STRETCH_M && !draft) {
    throw new Error(`${id}: a wrist stretches ${(worst * 1000).toFixed(1)} mm to its station (idle ${(idleStretch * 1000).toFixed(1)}, move ${(moveStretch * 1000).toFixed(1)}, pinned ${(pinnedStretch * 1000).toFixed(1)}, kneel ${(kneelStretch * 1000).toFixed(1)}, fire ${(fireStretch * 1000).toFixed(1)}); the bound is ${MAX_WRIST_STRETCH_M * 1000} mm`);
  }

  // ---- write -------------------------------------------------------------------------------------------------------------
  const keyedOf = (name: string): Node[] => [...new Set([...tracksOf(anim(name)).values()].map((tr) => tr.node))];
  const replace = (name: string, nodes: Node[], times: number[], poses: Pose[]): void => {
    const old = root.listAnimations().find((a) => a.getName() === name);
    if (old) {
      const data = old.listSamplers().flatMap((s) => [s.getInput(), s.getOutput()]).filter((x): x is NonNullable<typeof x> => x !== null);
      for (const c of old.listChannels()) c.dispose();
      for (const s of old.listSamplers()) s.dispose();
      old.dispose();
      for (const acc of new Set(data)) if (acc.listParents().every((p) => p === root)) acc.dispose();
    }
    const a = doc.createAnimation(name);
    for (const n of nodes) {
      writeTrack(doc, a, n, 'translation', times, poses.flatMap((p) => [...(p.get(n) ?? rig.rest.get(n)!).t]));
      writeTrack(doc, a, n, 'rotation', times, poses.flatMap((p) => [...(p.get(n) ?? rig.rest.get(n)!).r]));
      writeTrack(doc, a, n, 'scale', times, poses.flatMap((p) => {
        const s = (p.get(n) ?? rig.rest.get(n)!).s;
        return [s, s, s];
      }));
    }
  };
  const withOwned = (name: string): Node[] => [...new Set([...keyedOf(name), ...ownedAll])];
  const nodesIdle = withOwned('idle'), nodesMove = withOwned('move'), nodesPinned = withOwned('pinned'), nodesKneel = withOwned('kneel');
  replace('idle', nodesIdle, idleSrc.times, idlePoses);
  replace('move', nodesMove, moveTimes.map((t) => t - m0), movePoses);
  replace('moveFire', nodesMove, moveTimes.map((t) => t - m0), movePoses);
  replace('pinned', nodesPinned, pinSrc.times, pinnedPoses);
  replace('kneel', nodesKneel, kneelSrc.times, kneelPoses);
  replace('fire', nodesKneel, fireTimes, firePoses);
  replace('kneelIn', tIn.nodes, tIn.times, tIn.poses);
  replace('kneelOut', tOut.nodes, tOut.times, tOut.poses);
  // The renderer's fire points (`rl_fire`, `fire-points.ts`; metres, the file's frame), as the crew teams declare them:
  // `muzzle` the centre of the canister's front cap and `backblast` the centre of its rear cap, where the launcher
  // stands in `kneel` and `fire` (it does not move between them: the tripod carries it). Measured on the canister's
  // own vertices, the end rings within 5 mm of each end along the bore.
  {
    const cache = new Map<Node, Xf>();
    const world = (n: Node): Xf => rig.worldOf(n, kneelPoses[0], cache);
    // (the bore lies along the gunner's heading; the launcher bone's own +X is not the bore: read along it, the two
    // ends came out swapped, 1,197 mm off, and gate (i) said so)
    const bore = qrot(own(kneelPoses[0], mG).r, [1, 0, 0]);
    const pts = verts.filter((v) => v.joint === spikeB && isGear(v.role)).map((v) => carry(rig, world, spikeB, v.p));
    const along = pts.map((q) => dot(q, bore));
    const lo = Math.min(...along), hi = Math.max(...along);
    const ring = (e: number): V3 => {
      const r = pts.filter((_, i) => Math.abs(along[i] - e) < 0.005);
      if (r.length < 8) throw new Error(`${id}: only ${r.length} canister vertices at an end of the tube`);
      return [0, 1, 2].map((k) => Math.round((r.reduce((x, q) => x + q[k], 0) / r.length) * 1e4) / 1e4) as V3;
    };
    const muzzle = ring(hi), backblast = ring(lo);
    // `standing` (23 Dec 2026, GH-3095's reader): the same two caps where the CARRY holds the tube, for a team drawn
    // standing (a garrison). The same end rings' vertices, their centres at `idle`'s FIRST frame (agreed with the
    // renderer's builder; the tube rides his spine and breathes with him after it).
    const can = verts.filter((v) => v.joint === spikeB && isGear(v.role));
    const ends = [hi, lo].map((e) => can.filter((_, i) => Math.abs(along[i] - e) < 0.005));
    const standing = ends.map((set) => {
      let o: V3 = [0, 0, 0];
      for (const pose of [idlePoses[0]]) {
        const c2 = new Map<Node, Xf>();
        const w2 = (n: Node): Xf => rig.worldOf(n, pose, c2);
        for (const v of set) o = add(o, carry(rig, w2, spikeB, v.p));
      }
      return [0, 1, 2].map((k) => Math.round((o[k] / set.length) * 1e4) / 1e4) as V3;
    });
    scene.setExtras({ ...((scene.getExtras() ?? {}) as Record<string, unknown>), rl_fire: { muzzle, backblast, standing: { muzzle: standing[0], backblast: standing[1] } } });
    lines.push(`at_team: rl_fire.standing muzzle (${standing[0].map((x) => x.toFixed(3)).join(', ')}), backblast (${standing[1].map((x) => x.toFixed(3)).join(', ')}), the carried tube's caps at idle's first frame`);
    lines.push(`at_team: rl_fire muzzle (${muzzle.map((x) => x.toFixed(3)).join(', ')}) at the tube's mouth, backblast (${backblast.map((x) => x.toFixed(3)).join(', ')}) at its rear, ${(hi - lo).toFixed(3)} m apart`);
  }
  // every other clip (the fall and the corpses) keeps its bodies; the props get their keys, each at its rest: the launcher
  // on his shoulder with its legs folded, the glasses on the observer's chest (GH-2961 settles how a dropped weapon lies,
  // for every team at once; nothing is invented here)
  const built = new Set(['idle', 'move', 'moveFire', 'pinned', 'kneel', 'fire', 'kneelIn', 'kneelOut']);
  for (const a of root.listAnimations()) {
    if (built.has(a.getName())) continue;
    const [d0, d1] = clipRange(tracksOf(a));
    for (const b of props) {
      const r = rig.rest.get(b)!;
      writeTrack(doc, a, b, 'translation', [d0, d1], [...r.t, ...r.t]);
      writeTrack(doc, a, b, 'rotation', [d0, d1], [...r.r, ...r.r]);
      writeTrack(doc, a, b, 'scale', [d0, d1], [1, 1, 1, 1, 1, 1]);
    }
  }
  // `down` is the Rifle Squad's kneel with the hands to the head, and it is seen in play: nobody holds the launcher, so it
  // stands on its tripod as the kneel has it (round 5 review: at rest on his spine it hung in the air, 0.49 to 1.14 m up).
  // It keeps the kneel's place on the ground, moved along the team's forward by the least (50 mm steps) that leaves none
  // of it in either man and none of either man in it; its grips are drawn.
  {
    const a = root.listAnimations().find((x) => x.getName() === 'down');
    if (!a) throw new Error(`${id}: no down clip`);
    const tr = tracksOf(a);
    const times = Array.from(new Set([...tr.values()].flatMap((x) => Array.from(x.times)))).sort((x, y) => x - y);
    const K = kneelPoses[0];
    const W0 = rig.worldOf(spikeB, K);
    const rigid = [...legB.values(), heldB.R, heldB.L];
    const bodyTris = tris.filter((t) => t.every((i) => !isGear(verts[i].role))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]);
    const bodyPts = verts.map((v, i) => (!isGear(v.role) ? ptOf(i) : null)).filter((x): x is Pt => x !== null);
    const gunTrisG = tris.filter((t) => t.every((i) => verts[i].joint === mG.weapon && isGear(verts[i].role))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]);
    const poseAt = (t: number, d: number): Pose => {
      const pose = rig.sample(tr, t);
      for (const n of rigid) pose.set(n, { ...(K.get(n) ?? rig.rest.get(n)!), s: 1 });
      pose.set(spikeB, rig.localFor(spikeB, { t: add(W0.t, [d, 0, 0]), r: W0.r, s: 1 }, pose));
      return pose;
    };
    const read = [times[0], times[Math.floor(times.length / 2)], times[times.length - 1]];
    const costAt = (d: number): number => {
      let n = 0;
      for (const t of read) {
        const pose = poseAt(t, d);
        const cache = new Map<Node, Xf>();
        const world = (x: Node): Xf => rig.worldOf(x, pose, cache);
        const body = soupOf(pose, bodyTris);
        for (const bone of launcherB) for (const q of launcherSamples.get(bone)!) {
          const r = carry(rig, world, bone, q);
          if (r[0] < body.lo[0] || r[1] < body.lo[1] || r[2] < body.lo[2] || r[0] > body.hi[0] || r[1] > body.hi[1] || r[2] > body.hi[2]) continue;
          if (windingInside(r[0], r[1], r[2], body.soup)) n++;
        }
        const ls = soupOf(pose, launcherTris);
        // ...nor may it meet the gunner's carbine where the Rifle Squad's clip holds it (at 250 mm it did, 47 samples,
        // and the carbine had to leave his hands by 73 mm to clear it)
        n += carbineInside(ls.soup, mG, rig.worldOf(mG.weapon, pose));
        const gs = soupOf(pose, gunTrisG).soup;
        for (const bone of launcherB) for (const q of launcherSamples.get(bone)!) {
          const r = carry(rig, world, bone, q);
          if (windingInside(r[0], r[1], r[2], gs)) n++;
        }
        for (const pt of bodyPts) {
          let r: V3 = [0, 0, 0];
          if (pt.influences) for (const f of pt.influences) r = add(r, scale(carry(rig, world, f.joint, f.p), f.w));
          else r = carry(rig, world, pt.joint, pt.p);
          if (r[0] < ls.lo[0] || r[1] < ls.lo[1] || r[2] < ls.lo[2] || r[0] > ls.hi[0] || r[1] > ls.hi[1] || r[2] > ls.hi[2]) continue;
          if (windingInside(r[0], r[1], r[2], ls.soup)) n++;
        }
      }
      return n;
    };
    let D = 0, left = Infinity, at0 = 0;
    for (let d = 0; d <= 1.0 + 1e-9; d += 0.05) {
      const n = costAt(d);
      if (d === 0) at0 = n;
      if (n < left) { left = n; D = d; }
      if (n === 0) break;
    }
    const poses = times.map((t) => poseAt(t, D));
    for (const n of [spikeB, ...rigid]) {
      writeTrack(doc, a, n, 'translation', times, poses.flatMap((q) => [...q.get(n)!.t]));
      writeTrack(doc, a, n, 'rotation', times, poses.flatMap((q) => [...q.get(n)!.r]));
      writeTrack(doc, a, n, 'scale', times, poses.flatMap(() => [1, 1, 1]));
    }
    let low = Infinity;
    {
      const cache = new Map<Node, Xf>();
      for (const bone of launcherB) for (const q of launcherSamples.get(bone)!) low = Math.min(low, carry(rig, (x: Node) => rig.worldOf(x, poses[0], cache), bone, q)[1]);
    }
    lines.push(`at_team down: the launcher stands on its tripod as the kneel has it, ${Math.round(D * 1000)} mm forward of there (samples of it in a man and of a man in it, and of it and his carbine in each other: ${at0} at 0, ${left} there); its lowest point ${(low * 1000).toFixed(1)} mm`);
  }
  // ---- the launcher in the death clips (the manager's ruling of 23 Dec 2026, option (c)) -------------------------------
  // `fall` and `wreck` are the DEPLOYED case: the team is hit at the sight, and the launcher stands exactly where `fire`
  // has it (every abandoned tripod launcher in the reference photos stands on its spread legs) while the men slump from
  // their seats (`deployedDeath`, above). `fallAlt` and `wreckAlt` are the CARRIED case: the Rifle Squad's fall, the tube dropped off his
  // shoulder to lie near level on its side beside him, the tripod closed as in the carry. `rl_death_by_posture` names
  // the two pairs for the renderer (GH-3095), and the bone a ragdoll must leave where the deployed clip puts it; until
  // the renderer reads it the pick is the entity's hash.
  {
    const K = kneelPoses[0];
    const W0 = rig.worldOf(spikeB, K);
    const rigid = [...legB.values(), heldB.R, heldB.L];
    for (const n of rigid) if (n.getParentNode() !== spikeB) throw new Error(`${id}: ${n.getName()} is not under the launcher's bone; rl_death_by_posture.standing must name it`);
    const copyClip = (src: Animation, name: string): Animation => {
      if (root.listAnimations().some((x) => x.getName() === name)) throw new Error(`${id}: ${name} is already in the file`);
      const c = doc.createAnimation(name);
      for (const tr of tracksOf(src).values()) writeTrack(doc, c, tr.node, tr.path, Array.from(tr.times), Array.from(tr.values));
      return c;
    };
    const fallA = anim('fall'), wreckA = anim('wreck');
    const fallAltA = copyClip(fallA, 'fallAlt'), wreckAltA = copyClip(wreckA, 'wreckAlt');
    const timesOf = (c: Animation): number[] => Array.from(new Set([...tracksOf(c).values()].flatMap((x) => Array.from(x.times)))).sort((x, y) => x - y);
    const bodyTrisOf = (m: Man): [Pt, Pt, Pt][] => tris.filter((t) => t.every((i) => !isGear(verts[i].role) && verts[i].joint.getName().startsWith(`${m.p}_`))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]);
    const at = (world: (n: Node) => Xf, b: Pt): V3 => {
      if (!b.influences) return carry(rig, world, b.joint, b.p);
      let o: V3 = [0, 0, 0];
      for (const f of b.influences) o = add(o, scale(carry(rig, world, f.joint, f.p), f.w));
      return o;
    };
    /** The launcher's sample points and its solid, with the spike at `W` and its legs and grips as `from` has them. */
    const launcherAt = (W: Xf, from: Pose): { pts: V3[]; soup: ReturnType<typeof soupOf>; low: number; high: number } => {
      const pose: Pose = new Map(from);
      pose.set(spikeB, rig.localFor(spikeB, W, pose));
      const cache = new Map<Node, Xf>();
      const world = (n: Node): Xf => rig.worldOf(n, pose, cache);
      const pts: V3[] = [];
      for (const bone of launcherB) for (const q of launcherSamples.get(bone)!) pts.push(carry(rig, world, bone, q));
      let low = Infinity, high = -Infinity;
      for (const v of verts) if (isGear(v.role) && launcherB.includes(v.joint)) { const y = carry(rig, world, v.joint, v.p)[1]; low = Math.min(low, y); high = Math.max(high, y); }
      return { pts, soup: soupOf(pose, launcherTris), low, high };
    };
    const inSoup = (q: V3, sp: ReturnType<typeof soupOf>): boolean =>
      q[0] >= sp.lo[0] && q[1] >= sp.lo[1] && q[2] >= sp.lo[2] && q[0] <= sp.hi[0] && q[1] <= sp.hi[1] && q[2] <= sp.hi[2] && windingInside(q[0], q[1], q[2], sp.soup);

    // -- carried: the tube lies beside the gunner
    // as the carry has it (the tripod closed), with its two grips drawn: no hand is on them
    const C: Pose = new Map(idlePoses[0]);
    for (const n of [heldB.R, heldB.L]) C.set(n, { ...(K.get(n) ?? rig.rest.get(n)!), s: 1 });
    const bore = qrot(own(K, mG).r, [1, 0, 0]);
    const lat = norm(cross(bore, UP));
    const restPose = rig.sample(tracksOf(wreckAltA), timesOf(wreckAltA)[0]);
    const restBodies = [mG, mS].map((m) => {
      const cache = new Map<Node, Xf>();
      const world = (n: Node): Xf => rig.worldOf(n, restPose, cache);
      return { soup: soupOf(restPose, bodyTrisOf(m)), pts: m.body.map((b) => at(world, b)) };
    });
    const gC = restBodies[0].pts.reduce((o, q) => add(o, scale(q, 1 / restBodies[0].pts.length)), [0, 0, 0] as V3);
    let lie: { W: Xf; n: number; side: number; roll: number; off: number; low: number; high: number } | null = null;
    // which way up it lies. The tube rests on its end rings at every roll that keeps its sight and its closed tripod off
    // the ground (its line one tube radius up); of those, it lies at the one that brings them lowest: rolled over until
    // they touch, as a dropped thing comes to rest, not balanced on the tube with the tripod in the air.
    const rolls: { roll: number; axis: number; top: number }[] = [];
    for (let roll = -180; roll < 180; roll += 3) {
      const L = launcherAt({ t: W0.t, r: qmul(qaxis(bore, deg(roll)), W0.r), s: 1 }, C);
      rolls.push({ roll, axis: W0.t[1] - L.low, top: L.high - L.low });
    }
    const lowAxis = Math.min(...rolls.map((x) => x.axis));
    const lowRoll = rolls.filter((x) => x.axis <= lowAxis + 0.002).sort((p, q) => p.top - q.top)[0].roll;
    search: for (let off = 0.35; off <= 1.6 + 1e-9; off += 0.05) for (const side of [1, -1]) for (const roll of [lowRoll]) {
      const r = qmul(qaxis(bore, deg(roll)), W0.r);
      // the canister's middle beside his fallen body's middle, then down until the lowest point is 1 mm up
      const mid0 = add(W0.t, scale(bore, 0.6));
      let W: Xf = { t: add(W0.t, sub(add([gC[0], 0, gC[2]], scale(lat, side * off)), [mid0[0], 0, mid0[2]])), r, s: 1 };
      let L = launcherAt(W, C);
      W = { t: add(W.t, [0, 0.001 - L.low, 0]), r, s: 1 };
      L = launcherAt(W, C);
      let n = 0;
      for (const b of restBodies) {
        for (const q of L.pts) if (inSoup(q, b.soup)) n++;
        for (const q of b.pts) if (inSoup(q, L.soup)) n++;
      }
      if (!lie || n < lie.n) lie = { W, n, side, roll, off, low: L.low, high: L.high };
      if (n === 0) break search;
    }
    if (!lie || lie.n !== 0) throw new Error(`${id}: no place beside the fallen gunner leaves the lying launcher clear of both men`);
    const lying = lie;
    lines.push(`at_team fallAlt / wreckAlt: the tube lies ${Math.round(lying.off * 1000)} mm to his ${lying.side > 0 ? 'right' : 'left'}, rolled ${lying.roll} deg about its bore (on its end rings, its line ${(lowAxis * 1000).toFixed(0)} mm up, its sight and tripod rolled down to the ground), level; its lowest point ${(lying.low * 1000).toFixed(1)} mm, its highest ${(lying.high * 1000).toFixed(0)} mm`);
    const DROP_S = 0.55;
    for (const c of [fallAltA, wreckAltA]) {
      const tr = tracksOf(c);
      const times = timesOf(c);
      const falling = c === fallAltA;
      const poses = times.map((t) => {
        const pose = rig.sample(tr, t);
        for (const n of rigid) pose.set(n, { ...(C.get(n) ?? rig.rest.get(n)!) });
        let W = lying.W;
        if (falling) {
          // off his shoulder, as a thing dropped: from where the carry holds it on his spine at this key, to the ground
          const carried: Pose = new Map(pose);
          carried.set(spikeB, C.get(spikeB)!);
          const u = Math.min(1, Math.max(0, (t - times[0]) / DROP_S));
          W = { ...lerpXf(rig.worldOf(spikeB, carried), lying.W, u * u), s: 1 };
          const low = launcherAt(W, pose).low;
          if (low < 0.001) W = { ...W, t: add(W.t, [0, 0.001 - low, 0]) };
        }
        pose.set(spikeB, rig.localFor(spikeB, W, pose));
        return pose;
      });
      for (const n of [spikeB, ...rigid]) {
        writeTrack(doc, c, n, 'translation', times, poses.flatMap((q) => [...q.get(n)!.t]));
        writeTrack(doc, c, n, 'rotation', times, poses.flatMap((q) => [...q.get(n)!.r]));
        writeTrack(doc, c, n, 'scale', times, poses.flatMap((q) => { const k = q.get(n)!.s; return [k, k, k]; }));
      }
    }
    deployedDeath();
    scene.setExtras({
      ...((scene.getExtras() ?? {}) as Record<string, unknown>),
      rl_death_by_posture: { deployed: ['fall', 'wreck'], carried: ['fallAlt', 'wreckAlt'], standing: [spikeB.getName()] },
    });
  }
  // ...and each man's carbine, which these clips key as a rifleman holds or drops it. One shift a man and a CLIP, in his
  // spine's frame, the least (5 mm steps to 30 mm, then 50 mm steps) that leaves no sample of the carbine in his own
  // torso at any key read, nor of the gunner's and the launcher inside each other, and none of it lower than it was
  // (round 4: 98 of the gunner's vertices stood in the launcher in `fall`, 123 in `down`; round 5: 51 of the observer's
  // in his torso in `down`). Round 5's one shift for the three clips lifted the gunner's carbine 10 cm off his hands in
  // `down`, where the launcher no longer is.
  const built2 = built;
  // (`wreck` is where `fall` ends, so it is asked for the fall's shift first: the carbine must not jump between them)
  const fallPick = new Map<string, V3>();
  // (`fall` and `wreck` are the seated slump: each carbine stays where `fire` has it on his spine)
  const deathOrder = root.listAnimations().filter((x) => !built2.has(x.getName()) && x.getName() !== 'fall' && x.getName() !== 'wreck').sort((x, y) => Number(!x.getName().startsWith('fall')) - Number(!y.getName().startsWith('fall')));
  for (const mD of [mG, mS]) for (const a of deathOrder) {
    const gunTris = tris.filter((t) => t.every((i) => verts[i].joint === mD.weapon && isGear(verts[i].role))).map((t) => t.map(ptOf) as [Pt, Pt, Pt]);
    const isLauncher = new Set<Node>([spikeB, ...legB.values(), heldB.R, heldB.L]);
    const lIdx = verts.map((v, i) => (isLauncher.has(v.joint) ? i : -1)).filter((i) => i >= 0);
    const toRest = invert(rig.restWorld.get(mD.weapon)!);
    interface Key { t: number; pose: Pose; W0: Xf; sR: Q }
    const keys: Key[] = [];
    {
      const tr = tracksOf(a);
      const times = [...new Set([...(tr.get(`${mD.weapon.getName()}.translation`)?.times ?? []), ...(tr.get(`${mD.weapon.getName()}.rotation`)?.times ?? [])])].sort((x, y) => x - y);
      for (const t of times) {
        const pose = rig.sample(tr, t);
        keys.push({ t, pose, W0: rig.worldOf(mD.weapon, pose), sR: rig.worldOf(mD.spine, pose).r });
      }
    }
    // (read at 8 keys of the fall's 115, a 9 mm shift cleared them and left 48 vertices in the launcher between them)
    const stepK = Math.max(1, Math.floor(keys.length / 40));
    const read = keys.filter((_, i) => i % stepK === 0 || i === keys.length - 1);
    const lowOf = (W: Xf): number => {
      const to = compose(W, toRest);
      let lo = Infinity;
      for (const q of gunSamples.get(mD.p)!) lo = Math.min(lo, apply(to, q)[1]);
      return lo;
    };
    const evals = read.map((k) => {
      const lsoup = launcherSoup(k.pose), tsoup = torsoSoup(k.pose, mD);
      const cache = new Map<Node, Xf>();
      const lpts = lIdx.map((i) => carry(rig, (n: Node) => rig.worldOf(n, k.pose, cache), verts[i].joint, verts[i].p));
      const low0 = lowOf(k.W0);
      const at = (off: V3): Xf => ({ t: add(k.W0.t, qrot(k.sR, off)), r: k.W0.r, s: k.W0.s });
      const parts = (off: V3): [number, number] => {
        const W = at(off);
        const inTorso = carbineInside(tsoup, mD, W);
        if (mD !== mG) return [inTorso, 0];
        let n = carbineInside(lsoup, mD, W);
        if (n === 0) {
          const trial: Pose = new Map(k.pose);
          trial.set(mD.weapon, rig.localFor(mD.weapon, W, trial));
          const gs = soupOf(trial, gunTris).soup;
          for (const q of lpts) if (windingInside(q[0], q[1], q[2], gs)) n++;
        }
        return [inTorso, n];
      };
      return {
        parts,
        cost: (off: V3): number => {
          if (lowOf(at(off)) < Math.min(low0, 0) - 1e-3) return Infinity;
          const [x, y] = parts(off);
          return x + y;
        },
      };
    });
    const offs: V3[] = [];
    for (let x = -0.03; x <= 0.03 + 1e-9; x += 0.005) for (let y = -0.03; y <= 0.03 + 1e-9; y += 0.005) for (let z = -0.03; z <= 0.03 + 1e-9; z += 0.005) offs.push([x, y, z]);
    for (let x = -0.4; x <= 0.4 + 1e-9; x += 0.05) for (let y = -0.3; y <= 0.4 + 1e-9; y += 0.05) for (let z = -0.4; z <= 0.4 + 1e-9; z += 0.05) offs.push([x, y, z]);
    offs.sort((p, q) => len(p) - len(q));
    const fallOf = a.getName() === 'wreck' ? 'fall' : a.getName() === 'wreckAlt' ? 'fallAlt' : '';
    if (fallOf && fallPick.has(`${mD.p} ${fallOf}`)) offs.unshift(fallPick.get(`${mD.p} ${fallOf}`)!);
    let best = Infinity, pick: V3 = [0, 0, 0];
    const zero = evals.reduce((n, e) => { const [x, y] = e.parts([0, 0, 0]); return [Math.max(n[0], x), Math.max(n[1], y)]; }, [0, 0]);
    // the nearest offset that is clean at every key read; the key that refused the last offset is asked first
    const order = [...evals];
    for (const off of offs) {
      const bad = order.findIndex((e) => e.cost(off) !== 0);
      if (bad < 0) { best = 0; pick = off; break; }
      order.unshift(...order.splice(bad, 1));
    }
    if (best !== 0) throw new Error(`${id}: no shift of ${mD.p}'s carbine in ${a.getName()} clears every key read`);
    if (a.getName() === 'fall' || a.getName() === 'fallAlt') fallPick.set(`${mD.p} ${a.getName()}`, pick);
    const local = keys.map((k) => rig.localFor(mD.weapon, { t: add(k.W0.t, qrot(k.sR, pick)), r: k.W0.r, s: k.W0.s }, k.pose));
    writeTrack(doc, a, mD.weapon, 'translation', keys.map((k) => k.t), local.flatMap((x) => [...x.t]));
    writeTrack(doc, a, mD.weapon, 'rotation', keys.map((k) => k.t), local.flatMap((x) => [...x.r]));
    lines.push(`at_team ${a.getName()}: ${mD.p}'s carbine shifted (${pick.map((x) => Math.round(x * 1000)).join(', ')}) mm in his spine's frame, ${keys.length} keys; worst key read, unshifted: ` +
      `${zero[0]} samples of it in his torso, ${zero[1]} of it and the launcher inside each other; shifted: ${best}`);
  }
  return lines;
}
