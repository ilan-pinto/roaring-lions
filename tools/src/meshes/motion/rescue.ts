/**
 * The medic team's rescue clips (GH-707 P2, 22 Oct 2026; `drag`, GH-3158), built from the
 * team's own `move` and `idle` the way `work.ts` and `pinned.ts` are, because
 * both need what the earlier steps made: the replanted, grounded legs of
 * `move`, and the hold's `{prefix}_weapon` bones.
 *
 *   carry   Two bearers carry a casualty on the litter. The file ships the
 *           litter on a bone (`med_a_litter`) and the casualty on another
 *           (`med_a_casualty`, his other bones under it) that
 *           every clip rig.py wrote scales to 0; here both are scale 1. The men fall in at `RescueSpec.bearers` (front and
 *           rear of a 2.2 m litter, the lead's allowance of +-1.35 m, past the
 *           +-1.2 m rest footprint, for this clip only) and each closes both
 *           hands on a pole grip by two-bone IK, every frame, refusing a hand
 *           more than `MAX_GRIP_GAP_M` off. The legs are `move`'s, re-timed by
 *           1 / `carryMult` so a planted foot moves at the unit's own carrying
 *           speed (`rescue.carry_speed_mult` x `mobility.speed_tiles_s`): a
 *           `carry` is not a locomotion clip (`LOCOMOTION_CLIPS`), so the
 *           renderer will not rate-match it, exactly as `crawl`. The litter
 *           rides the bearers' mean bob.
 *   drag    Two men pull the casualty out of sight (GH-3158), as the training
 *           card for a two-person kit drag shows it (TCCC skill card SC1-10,
 *           Jan 2020): both face the way they go, each has the hand nearer him
 *           on his shoulder strap, and he comes behind on his back, head
 *           first, his heels on the ground. The litter is scale 0. The legs
 *           are `move`'s with a shorter step, re-timed so a planted foot moves
 *           at `rescue.drag_speed_mult` x `mobility.speed_tiles_s`.
 *   treat   Both men kneel over a casualty (`kneel.ts`'s unarmed kneel, the
 *           body of it) and work with both hands low and forward, in turn. He
 *           lies on his back and breathes.
 *   roll    Two men turn him from his front onto his back (GH-3152), as the
 *           first-aid manuals have it: hands on his far shoulder and waist, and
 *           he comes over toward the man who pulls while the other pushes. The
 *           renderer scrubs it (`take-hold.ts`); its last frame is `treat`'s first.
 *
 * In `roll` and `treat` the casualty is keyed in HIS OWN frame (`casualty.ts`) and
 * each medic in his own slot: the renderer puts the men at his sides
 * (`tend.ts`), and `roll`'s hands are solved for those places.
 *
 * In all of them, the carbine is SLUNG: the hold's weapon bone is set to one fixed
 * pose in the spine's frame, muzzle up behind the shoulder, outside the pack
 * and the folded stretcher, so a man whose hands are busy is not holding it.
 * (In every other clip the hold owns the weapon.)
 *
 * Runs once, inside `runMotionPass`, after the kneel clips (it reads `move`, `idle` and
 * the hold's weapon bones).
 */
import type { Document, Node } from '@gltf-transform/core';
import { writeTrack } from './edit';
import { handPoint, MAX_GRIP_GAP_M, rotateWorld, twoBoneIK, type HoldFigure } from './hold';
import { CASUALTY_GROUND_CLEAR, CASUALTY_HIPS_X, casualtyRig, foldArms, rollCasualty, seatCasualty, setTurn, showCasualty, type CasualtyRig } from './casualty';
import { footWorld, KNEEL_FPS, KNEEL_UNARMED_LEAN, kneelBody, kneelerOf, KNEEL_GROUND_CLEAR, legIK, legOf, lowestY, PLANT_POLE_FORWARD, writeClip, type Kneeler } from './kneel';
import { add, deg, lerp3, norm, qaxis, qbasis, qconj, qmul, sub, type Q, type V3 } from './math';
import { carry, clipRange, denseTimes, restVertices, Rig, tracksOf, type Pose } from './rig';
import type { MotionTeam } from './teams';

export const RESCUE_VERSION = 3;

export interface RescueSpec {
  /** The parentless bone the litter rides (scale 0 outside `carry`). */
  readonly litter: string;
  /** The parentless bone the casualty rides (scale 0 outside `carry`, `drag`, `roll` and `treat`), at the litter's own rest place. */
  readonly casualty: string;
  /** Where each bearer stands in `carry`, team frame (x forward, z the figures' right), metres. */
  readonly bearers: readonly { readonly prefix: string; readonly x: number; readonly z: number }[];
  /** The grip centres, relative to the litter's centre: x along it, z across, and the
   *  height of the poles above the ground. Both poles, both ends. */
  readonly grips: { readonly x: number; readonly z: number; readonly y: number };
  /** `rescue.carry_speed_mult` of the unit JSON (pinned by test). */
  readonly carryMult: number;
  /** How far toward his feet the casualty lies on the litter, metres: his head clear of the front bearer's kit. */
  readonly slide: number;
  readonly treat: TreatSpec;
  readonly drag: DragSpec;
  readonly roll: RollSpec;
}

/** `treat`: where each man's hands press on the casualty as he lies on his back. The men kneel in `roll`'s places. */
export interface TreatSpec {
  /** By the hand nearer his head and the other: a point toward his head, to his right and above the ground, metres; how much
   *  further the man leans (degrees) and how far he comes forward off his heels (metres). */
  readonly men: readonly { readonly prefix: string; readonly head: V3; readonly hips: V3; readonly lean: number; readonly rock: number }[];
}

/** `roll`: where the two men kneel beside him and where they take hold of him. */
export interface RollSpec {
  /** Seconds, at its own pace (treated where he lies). */
  readonly seconds: number;
  /** Each man: `side` 1 is his right, the side he comes over to; his place in the casualty's frame, toward his head and out to that
   *  side (`tend.ts`; pinned by test); what he holds (points of his trunk at rest, by the hand
   *  nearer the head and the other), when he lets go (share of the roll), and at the start how much further he leans (degrees) and how far he comes forward
   *  off his heels over his planted boots (metres). */
  readonly men: readonly { readonly prefix: string; readonly side: 1 | -1; readonly along: number; readonly out: number; readonly shoulder: V3; readonly waist: V3; readonly free: number; readonly lean: number; readonly rock: number }[];
}

/** `drag`: two men pull the casualty on his back, head first, each with one hand on his shoulder strap. */
export interface DragSpec {
  /** `rescue.drag_speed_mult` of the unit JSON (pinned by test). */
  readonly mult: number;
  /** The step's length against `move`'s: men pulling a weight take short steps. The clip is re-timed so a planted foot still moves at the drag's speed. */
  readonly stride: number;
  /** Each man: where he walks (team frame), the hand on the strap, how far his head turns toward the casualty on top of his
   *  shoulders' turn (degrees; negative, back to the way he goes), and how far he sinks at the knees (metres: the taller man goes lower, his arms being the shorter). */
  readonly men: readonly { readonly prefix: string; readonly x: number; readonly z: number; readonly hand: 'L' | 'R'; readonly look: number; readonly drop: number }[];
  /** How much of `move`'s rise and fall is left in the hips: a man bent under a pull keeps them level. */
  readonly bob: number;
  /** Degrees each man leans into the pull, turns the pulling shoulder back, and tips it down toward the casualty. */
  readonly lean: number;
  readonly turn: number;
  readonly tip: number;
  /** The casualty: where his hips are (x), and how far his trunk is raised (degrees). */
  readonly hipX: number;
  readonly trunk: number;
  /** The strap, a point of the casualty at rest (on his +z side; the other is its mirror). */
  readonly grip: V3;
}

/** The slung carbine: its butt, from the figure's spine head, in the figure's own axes
 *  (x forward, y up, z right), and its direction. Behind the pack (whose back face is
 *  ~0.43 m behind the spine), the muzzle up beside the folded stretcher's poles. */
export const SLING_BUTT: V3 = [-0.47, -0.2, -0.14];
export const SLING_DIR: V3 = [-0.05, 0.9, 0.43];
/** The same in `carry`: upright beside the folded stretcher's poles and over the litter, or it goes through the casualty's head and the bed. */
export const CARRY_SLING_BUTT: V3 = [-0.39, 0.2, 0.22];
export const CARRY_SLING_DIR: V3 = [-0.05, 0.9, 0];
/** `treat`: the extra forward lean over the casualty, degrees, on top of the unarmed kneel's. */
export const TREAT_LEAN_EXTRA = 16;
/** `treat`: one hand presses while the other eases off, up to this far (metres) up from its mark. */
export const TREAT_STROKE = 0.03;
/** `treat`: each man's back goes down this far on the one hand and up again on the other, degrees; the man at the chest is a quarter
 *  of a turn behind the man at the hips. `u` is the clip's own turn. */
export const TREAT_PRESS = 4;
const pressTurn = (side: 1 | -1, u: number): number => u - (side < 0 ? Math.PI / 2 : 0);
const pressLean = (side: 1 | -1, u: number): number => TREAT_PRESS * 0.5 * (1 - Math.cos(pressTurn(side, u)));
/** `treat`: how far his chest rises and falls, degrees. */
const BREATH_DEG = 0.7;
/** `roll`: he goes this far toward the man who pulls while he is on his side, metres, and is eased back. */
const ROLL_SHIFT = 0.05;
/** `roll`: no hand goes lower than this, metres, and none is further than the second off what it holds. */
const ROLL_HAND_Y = 0.07;
export const ROLL_GRIP_M = 0.06;
/** `treat`: no hand is further off its mark. */
export const TREAT_REACH_SLACK = 0.02;

/** The weapon bone's local pose that puts the carbine in its sling, solved at REST. */
function slingLocal(rig: Rig, h: HoldFigure, weapon: Node, at: V3 = SLING_BUTT, along: V3 = SLING_DIR): { t: V3; r: Q; s: number } {
  const spine = rig.node(`${h.prefix}_spine`);
  const head = rig.restWorld.get(spine)!.t;
  const butt = add(head, at);
  const dir = norm(along);
  const r = qmul(qbasis(dir, [0, 1, 0]), qconj(qbasis(h.axis, h.up)));
  return rig.localFor(weapon, { t: butt, r, s: 1 }, new Map(rig.rest));
}

export function applyRescue(doc: Document, id: string, spec: MotionTeam, holds: readonly { hold: HoldFigure; weaponName: string }[]): string[] {
  const rescue = spec.rescue;
  if (!rescue) return [];
  const lines: string[] = [];
  const rig = new Rig(doc);
  const root = doc.getRoot();
  const verts = restVertices(rig);
  const clip = (name: string) => {
    const a = root.listAnimations().find((x) => x.getName() === name);
    if (!a) throw new Error(`${id}: no ${name} to build the rescue clips from`);
    return a;
  };
  const litter = rig.node(rescue.litter);
  const casualty = rig.node(rescue.casualty);
  for (const b of rescue.bearers) {
    if (!holds.find((h) => h.hold.prefix === b.prefix)) throw new Error(`${id}: bearer ${b.prefix} has no hold (no carbine to sling)`);
  }
  // Under a parent at scale 0 the exporter writes his lower bones as 0 too, in every clip. Hiding him is the trunk's job alone, so
  // they are put back to rest, or he would come back without his legs.
  const man = casualtyRig(rig, verts, rescue.casualty);
  for (const n of man.bones.slice(1)) {
    const at = rig.rest.get(n)!;
    for (const a of root.listAnimations()) {
      const [s, e] = clipRange(tracksOf(a));
      writeTrack(doc, a, n, 'translation', [s, e], [...at.t, ...at.t]);
      writeTrack(doc, a, n, 'rotation', [s, e], [...at.r, ...at.r]);
      writeTrack(doc, a, n, 'scale', [s, e], [1, 1, 1, 1, 1, 1]);
    }
  }
  const sling = new Map<string, { t: V3; r: Q; s: number }>();
  for (const h of holds) sling.set(h.hold.prefix, slingLocal(rig, h.hold, rig.node(h.weaponName)));
  const carried = new Map(holds.map((h) => [h.hold.prefix, slingLocal(rig, h.hold, rig.node(h.weaponName), CARRY_SLING_BUTT, CARRY_SLING_DIR)] as const));
  const hands = (prefix: string, side: 'L' | 'R'): V3 => handPoint(rig, verts, rig.node(`${prefix}_forearm_${side}`));
  const reset = (pose: Pose, node: Node): void => {
    pose.set(node, { ...pose.get(node)!, t: rig.rest.get(node)!.t, r: rig.rest.get(node)!.r });
  };

  // ---------------------------------------------------------------- carry
  {
    const move = clip('move');
    const tracks = tracksOf(move);
    const [t0, t1] = clipRange(tracks);
    const times = denseTimes(tracks, 30);
    const k = 1 / rescue.carryMult;
    const nodes = [...new Set([...tracks.values()].map((t) => t.node))];
    for (const n of [litter, casualty]) if (!nodes.includes(n)) throw new Error(`${id}: move does not key ${n.getName()}`);
    let worst = 0;
    const poses: Pose[] = times.map((t) => {
      const p = rig.sample(tracks, t);
      const bob: number[] = [];
      for (const b of rescue.bearers) {
        const rootNode = rig.node(`${b.prefix}_root`);
        const rest = rig.rest.get(rootNode)!;
        const cur = p.get(rootNode)!;
        bob.push(cur.t[1] - rest.t[1]);
        p.set(rootNode, { ...cur, t: [b.x + (cur.t[0] - rest.t[0]), cur.t[1], b.z + (cur.t[2] - rest.t[2])] });
      }
      const lift = bob.reduce((a, c) => a + c, 0) / bob.length;
      for (const n of [litter, casualty]) {
        const at = rig.rest.get(n)!;
        p.set(n, { t: [at.t[0] - (n === casualty ? rescue.slide : 0), at.t[1] + lift, at.t[2]], r: at.r, s: 1 });
      }
      foldArms(rig, p, man, [0, 0, 0, 1]);
      for (const b of rescue.bearers) {
        const pre = b.prefix;
        for (const n of ['upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R', 'neck', 'head', 'spine']) reset(p, rig.node(`${pre}_${n}`));
        // The hold's chest weapon is gone from the hands: the carbine hangs on the back.
        p.set(rig.node(`${pre}_weapon`), { ...p.get(rig.node(`${pre}_weapon`))!, ...carried.get(pre)! });
        // A man's anatomical right is +z, which rig.py calls `_L`.
        for (const [side, sgn] of [['L', 1], ['R', -1]] as const) {
          const target: V3 = [(b.x > 0 ? 1 : -1) * rescue.grips.x, rescue.grips.y + lift, sgn * rescue.grips.z];
          const gap = twoBoneIK(
            rig,
            p,
            rig.node(`${pre}_upperarm_${side}`),
            rig.node(`${pre}_forearm_${side}`),
            hands(pre, side),
            target,
            [-0.2, -1, sgn * 0.5]
          );
          worst = Math.max(worst, gap);
        }
      }
      return p;
    });
    if (worst > MAX_GRIP_GAP_M) throw new Error(`${id} carry: a hand ${worst.toFixed(3)} m off its grip (limit ${MAX_GRIP_GAP_M})`);
    const dur = t1 - t0;
    writeClip(doc, 'carry', nodes, times.map((t) => (t - t0) * k), poses);
    lines.push(
      `carry: from move, bearers ${rescue.bearers.map((b) => `${b.prefix} at x ${b.x}`).join(', ')}; ${times.length} keys, ` +
        `${dur.toFixed(3)} s -> ${(dur * k).toFixed(3)} s (x${k.toFixed(3)}), worst grip gap ${worst.toFixed(3)} m, litter scale 1`
    );
  }

  // ---------------------------------------------------------------- treat
  {
    const idle = clip('idle');
    const tracks = tracksOf(idle);
    const [t0, t1] = clipRange(tracks);
    const nodes = [...new Set([...[...tracks.values()].map((t) => t.node), ...holds.map((h) => rig.node(h.weaponName))])];
    const kneelers = rescue.bearers.map((b) => kneelerOf(rig, b.prefix, verts));
    const n = Math.max(2, Math.round((t1 - t0) * KNEEL_FPS));
    const times = Array.from({ length: n + 1 }, (_, i) => (i / n) * (t1 - t0));
    const off = new Map<string, number>();
    let lo = Infinity;
    /** One man on his knees over the casualty, his hands free. */
    const kneelOver = (p: Pose, k: (typeof kneelers)[number], lean: number, rock = 0): void => {
      kneelBody(rig, p, k);
      if (rock > 0) rockForward(rig, p, k, rock);
      rotateWorld(rig, p, rig.node(`${k.prefix}_spine`), qaxis([0, 0, 1], -deg(KNEEL_UNARMED_LEAN + TREAT_LEAN_EXTRA + lean)));
      for (const a of ['upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R']) reset(p, rig.node(`${k.prefix}_${a}`));
      p.set(rig.node(`${k.prefix}_weapon`), { ...p.get(rig.node(`${k.prefix}_weapon`))!, ...sling.get(k.prefix)! });
    };
    const poses: Pose[] = times.map((t, i) => {
      const p = rig.sample(tracks, t0 + t);
      const u = (2 * Math.PI * i) / n;
      rollCasualty(rig, p, man, 1);
      setTurn(rig, p, man.trunk, qaxis([0, 0, 1], deg(BREATH_DEG * 0.5 * (1 - Math.cos(u)))));
      seatCasualty(rig, p, man, CASUALTY_HIPS_X, 0);
      for (const k of kneelers) {
        const m = rescue.treat.men.find((x) => x.prefix === k.prefix)!;
        const at = rescue.roll.men.find((x) => x.prefix === k.prefix)!;
        kneelOver(p, k, m.lean + pressLean(at.side, u), m.rock);
        const slot = rig.rest.get(rig.node(`${k.prefix}_root`))!.t;
        for (const [side, sgn] of [['L', 1], ['R', -1]] as const) {
          // hands alternate: one presses while the other eases off
          const ph = sgn > 0 ? 0 : Math.PI;
          const [along, across, y] = sgn === at.side ? m.head : m.hips;
          const target: V3 = [slot[0] + at.out - at.side * across, y + 0.5 * TREAT_STROKE * (1 + Math.cos(pressTurn(at.side, u) + ph)), slot[2] + at.side * (along - at.along)];
          const miss = twoBoneIK(rig, p, rig.node(`${k.prefix}_upperarm_${side}`), rig.node(`${k.prefix}_forearm_${side}`), hands(k.prefix, side), target, [-0.1, -1, sgn * 0.4]);
          const which = `${k.prefix} ${side}`;
          off.set(which, Math.max(off.get(which) ?? 0, miss));
        }
        lo = Math.min(lo, lowestY(rig, p, k.bodyVerts));
      }
      return p;
    });
    const worst = Math.max(...off.values());
    if (worst > TREAT_REACH_SLACK) throw new Error(`${id} treat: hands off their marks by ${[...off].map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', ')} m (slack ${TREAT_REACH_SLACK})`);
    if (lo < 0) throw new Error(`${id} treat: lowest vertex ${lo.toFixed(4)} m, under the ground`);
    writeClip(doc, 'treat', nodes, times, poses);
    lines.push(`treat: unarmed kneel +${TREAT_LEAN_EXTRA} deg lean, hands alternating; ${n} frames over ${(t1 - t0).toFixed(2)} s, worst reach miss ${worst.toFixed(3)} m, lowest vertex ${lo.toFixed(4)} m`);

    // -------------------------------------------------------------- roll
    const spec = rescue.roll;
    const frames = Math.round(spec.seconds * KNEEL_FPS);
    let slip = 0;
    let rise = 0;
    let low = Infinity;
    const still = poses[0];
    const rolls: Pose[] = Array.from({ length: frames + 1 }, (_, i) => {
      const f = i / frames;
      const p = rig.sample(tracks, t0);
      rollCasualty(rig, p, man, f);
      seatCasualty(rig, p, man, CASUALTY_HIPS_X, ROLL_SHIFT * Math.sin(Math.PI * f));
      rise = Math.max(rise, p.get(man.hips)!.t[1] - still.get(man.hips)!.t[1]);
      for (const m of spec.men) {
        const k = kneelers.find((x) => x.prefix === m.prefix)!;
        const slot = rig.rest.get(rig.node(`${m.prefix}_root`))!.t;
        const then = rescue.treat.men.find((x) => x.prefix === m.prefix)!;
        const go = Math.min(1, Math.max(0, (f - m.free) / (1 - m.free)));
        const let0 = go * go * (3 - 2 * go);
        kneelOver(p, k, m.lean * (1 - let0) + (then.lean + pressLean(m.side, 0)) * let0, m.rock * (1 - let0) + then.rock * let0);
        for (const [hand, sgn] of [['L', 1], ['R', -1]] as const) {
          // `L` is his right hand, at +z of his slot; facing the casualty from his side 1 that is the hand nearer the head.
          const holds = sgn === m.side ? m.shoulder : m.waist;
          const on = carry(rig, rig.worlds(p), man.trunk, holds);
          const held: V3 = [slot[0] + m.out - m.side * on[2], Math.max(on[1], ROLL_HAND_Y), slot[2] + m.side * (on[0] - m.along)];
          const mark = carry(rig, rig.worlds(still), rig.node(`${m.prefix}_forearm_${hand}`), hands(m.prefix, hand));
          const miss = twoBoneIK(rig, p, rig.node(`${m.prefix}_upperarm_${hand}`), rig.node(`${m.prefix}_forearm_${hand}`), hands(m.prefix, hand), lerp3(held, mark, let0), [-0.1, -1, sgn * 0.4]);
          if (f <= m.free) slip = Math.max(slip, miss);
        }
        low = Math.min(low, lowestY(rig, p, k.bodyVerts));
      }
      return p;
    });
    if (slip > ROLL_GRIP_M) throw new Error(`${id} roll: a hand ${slip.toFixed(3)} m off him (limit ${ROLL_GRIP_M})`);
    if (low < 0) throw new Error(`${id} roll: lowest vertex ${low.toFixed(4)} m, under the ground`);
    writeClip(doc, 'roll', nodes, rolls.map((_, i) => (i / frames) * spec.seconds), rolls);
    lines.push(`roll: front to back in ${spec.seconds} s, ${frames} frames, his hips up to ${rise.toFixed(3)} m higher on the way, a hand at most ${slip.toFixed(3)} m off its hold`);
  }

  lines.push(applyDrag(doc, id, rig, verts, rescue, sling, hands));

  const scene = root.listScenes()[0];
  scene.setExtras({ ...((scene.getExtras() ?? {}) as Record<string, unknown>), rl_rescue: { version: RESCUE_VERSION, litter: rescue.litter, bearers: rescue.bearers.map((b) => b.prefix) } });
  return lines;
}

/** `drag`: the hand not on the strap hangs this far below its shoulder and this far ahead of it, and swings by the last. */
const FREE_HAND = { below: 0.36, ahead: 0.14, swing: 0.09 };
/** `drag`: how much of his trunk's lift his hips take, how far his head falls back, degrees. */
const DRAG_HIPS = 0.55;
const DRAG_HEAD = 14;
/** The casualty in the drag: on his back, head first, his trunk raised `lift` degrees by the straps (twice a cycle he is
 *  hitched along), his heels on the ground. */
function dragged(rig: Rig, p: Pose, man: CasualtyRig, spec: DragSpec, lift: number, settle: (p: Pose, n: Node, parts: readonly Node[], lo: number, hi: number, q: (a: number) => Q) => void): void {
  const pitch = (d: number): Q => qaxis([0, 0, 1], deg(d));
  showCasualty(rig, p, man);
  const hips = pitch(lift * DRAG_HIPS);
  const trunk = pitch(lift);
  setTurn(rig, p, man.hips, hips);
  setTurn(rig, p, man.trunk, trunk);
  const y = CASUALTY_GROUND_CLEAR - lowestY(rig, p, [...man.points.get(man.hips)!, ...man.points.get(man.trunk)!]);
  p.set(man.hips, { ...p.get(man.hips)!, t: [spec.hipX, p.get(man.hips)!.t[1] + y, 0] });
  setTurn(rig, p, man.nape, pitch(lift - DRAG_HEAD * 0.5));
  setTurn(rig, p, man.skull, pitch(lift - DRAG_HEAD));
  for (const s of ['L', 'R'] as const) {
    // legs: straight back from his hips, down until the heel is on the ground
    const [thigh, shin, foot] = [man.limb('leg', s), man.limb('calf', s), man.limb('boot', s)];
    settle(p, thigh, [thigh, shin, foot], -35, 45, (a) => pitch(a));
  }
  foldArms(rig, p, man, trunk);
}

/** A kneeling man comes `by` metres forward off his heels: his boots stay where they are, and he rises as his knees need. */
function rockForward(rig: Rig, p: Pose, k: Kneeler, by: number): void {
  const root = rig.node(`${k.prefix}_root`);
  const was = p.get(root)!;
  const legs = ([[k.back, [1, -0.6, 0]], [k.front, [1, 0.8, 0]]] as const).map(([leg, pole]) => ({ leg, pole, at: rig.worldOf(leg.foot, p) }));
  let up = 0;
  for (let round = 0; round < 8; round++) {
    p.set(root, { ...was, t: [was.t[0] + by, was.t[1] + up, was.t[2]] });
    for (const { leg, pole, at } of legs) {
      legIK(rig, p, leg, at.t, [...pole]);
      footWorld(rig, p, leg, at.r);
    }
    const low = lowestY(rig, p, [...k.backKnee, ...k.frontKnee]);
    if (low >= KNEEL_GROUND_CLEAR - 1e-4) return;
    up += KNEEL_GROUND_CLEAR - low;
  }
}

function applyDrag(
  doc: Document, id: string, rig: Rig, verts: ReturnType<typeof restVertices>, rescue: RescueSpec,
  sling: ReadonlyMap<string, { t: V3; r: Q; s: number }>, hands: (prefix: string, side: 'L' | 'R') => V3
): string {
  const spec = rescue.drag;
  const move = doc.getRoot().listAnimations().find((a) => a.getName() === 'move')!;
  const tracks = tracksOf(move);
  const [t0, t1] = clipRange(tracks);
  const times = denseTimes(tracks, 30);
  const k = spec.stride / spec.mult;
  const nodes = [...new Set([...tracks.values()].map((t) => t.node))];
  const man = casualtyRig(rig, verts, rescue.casualty);
  const pitch = (d: number): Q => qaxis([0, 0, 1], deg(d));
  /** The angle in [lo, hi] at which the part just clears the ground (its lowest point falls as the angle grows). */
  const settle = (p: Pose, n: Node, parts: readonly Node[], lo: number, hi: number, q: (a: number) => Q): void => {
    const pts = parts.flatMap((x) => [...man.points.get(x)!]);
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      setTurn(rig, p, n, q(mid));
      if (lowestY(rig, p, pts) < CASUALTY_GROUND_CLEAR) hi = mid;
      else lo = mid;
    }
    setTurn(rig, p, n, q(lo));
  };
  const bobMean = new Map(spec.men.map((m) => {
    const root = rig.node(`${m.prefix}_root`);
    const ys = Array.from({ length: 48 }, (_, i) => rig.sample(tracks, t0 + ((t1 - t0) * i) / 48).get(root)!.t[1] - rig.rest.get(root)!.t[1]);
    return [m.prefix, ys.reduce((a, c) => a + c, 0) / ys.length] as const;
  }));
  let worst = 0;
  const strapY: number[] = [];
  const poses: Pose[] = times.map((t) => {
    const p = rig.sample(tracks, t);
    const u = (2 * Math.PI * (t - t0)) / (t1 - t0);
    p.set(rig.node(rescue.litter), { ...p.get(rig.node(rescue.litter))!, s: 0 });

    dragged(rig, p, man, spec, spec.trunk + 1.5 * Math.sin(2 * u), settle);

    for (const m of spec.men) {
      const n = (s: string): Node => rig.node(`${m.prefix}_${s}`);
      const root = n('root');
      const cur = p.get(root)!;
      const rest = rig.rest.get(root)!;
      const feet = (['L', 'R'] as const).map((side) => {
        const leg = legOf(rig, m.prefix, side);
        const w = rig.worldOf(leg.foot, p);
        return { leg, r: w.r, at: [m.x + spec.stride * (w.t[0] - rest.t[0]), w.t[1], m.z + (w.t[2] - rest.t[2])] as V3 };
      });
      p.set(root, { ...cur, t: [m.x + spec.stride * (cur.t[0] - rest.t[0]), rest.t[1] + bobMean.get(m.prefix)! + spec.bob * (cur.t[1] - rest.t[1] - bobMean.get(m.prefix)!) - m.drop, m.z + (cur.t[2] - rest.t[2])] });
      for (const f of feet) {
        const knee = sub(rig.worldOf(f.leg.shin, p).t, rig.worldOf(f.leg.thigh, p).t);
        legIK(rig, p, f.leg, f.at, add(knee, [PLANT_POLE_FORWARD, 0, 0]));
        footWorld(rig, p, f.leg, f.r);
      }
      for (const j of ['upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R', 'neck', 'head', 'spine']) {
        p.set(n(j), { ...p.get(n(j))!, t: rig.rest.get(n(j))!.t, r: rig.rest.get(n(j))!.r });
      }
      p.set(n('weapon'), { ...p.get(n('weapon'))!, ...sling.get(m.prefix)! });
      // A man's anatomical right is +z, which rig.py calls `_L`: the hand on the strap is the one nearer the casualty.
      const inner = m.hand === 'L' ? 1 : -1;
      rotateWorld(rig, p, n('spine'), qaxis([0, 1, 0], -inner * deg(spec.turn)));
      rotateWorld(rig, p, n('spine'), qaxis([1, 0, 0], inner * deg(spec.tip)));
      rotateWorld(rig, p, n('spine'), pitch(-spec.lean));
      rotateWorld(rig, p, n('neck'), pitch(spec.lean * 0.55));
      rotateWorld(rig, p, n('head'), qaxis([0, 1, 0], -inner * deg(m.look)));
      const strap = carry(rig, rig.worlds(p), man.trunk, [spec.grip[0], spec.grip[1], Math.sign(m.z) * spec.grip[2]]);
      strapY.push(strap[1]);
      worst = Math.max(worst, twoBoneIK(rig, p, n(`upperarm_${m.hand}`), n(`forearm_${m.hand}`), hands(m.prefix, m.hand), strap, [-0.3, 0.2, -inner]));
      const other = m.hand === 'L' ? 'R' : 'L';
      const s = rig.worldOf(n(`upperarm_${other}`), p).t;
      const free: V3 = [s[0] + FREE_HAND.ahead + FREE_HAND.swing * Math.sin(u), s[1] - FREE_HAND.below, s[2] - inner * 0.06];
      twoBoneIK(rig, p, n(`upperarm_${other}`), n(`forearm_${other}`), hands(m.prefix, other), free, [-1, -0.2, -inner * 0.4]);
    }
    return p;
  });
  if (worst > MAX_GRIP_GAP_M) throw new Error(`${id} drag: a hand ${worst.toFixed(3)} m off the strap (limit ${MAX_GRIP_GAP_M})`);
  const clipTimes = times.map((t) => (t - t0) * k);
  const drag = writeClip(doc, 'drag', nodes, clipTimes, poses);
  // A bone that keeps still needs two keys, not one a frame (most do: only the roots and the casualty's trunk travel).
  for (const n of nodes) {
    for (const [path, of] of [['translation', (x: Pose) => x.get(n)!.t], ['rotation', (x: Pose) => x.get(n)!.r], ['scale', (x: Pose) => [x.get(n)!.s, x.get(n)!.s, x.get(n)!.s]]] as const) {
      const first = of(poses[0]);
      if (poses.every((x) => of(x).every((c, i) => Math.abs(c - first[i]) < 1e-7))) writeTrack(doc, drag, n, path, [clipTimes[0], clipTimes.at(-1)!], [...first, ...first]);
    }
  }
  return (
    `drag: from move, ${times.length} keys, ${(t1 - t0).toFixed(3)} s -> ${((t1 - t0) * k).toFixed(3)} s (steps x${spec.stride}); strap ` +
    `${Math.min(...strapY).toFixed(3)}..${Math.max(...strapY).toFixed(3)} m up, worst grip gap ${worst.toFixed(3)} m`
  );
}
