/**
 * The medic team's rescue clips (GH-707 P2, 22 Oct 2026; `drag`, GH-3158), built from the
 * team's own `move` and `idle` the way `work.ts` and `pinned.ts` are, because
 * both need what the earlier steps made: the replanted, grounded legs of
 * `move`, and the hold's `{prefix}_weapon` bones.
 *
 *   carry   Two bearers carry a casualty on the litter. The file ships the
 *           litter on a bone (`med_a_litter`) and the casualty on another
 *           (`med_a_casualty`, with his legs and forearms under it) that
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
 *           body of it) and work with both hands low and forward, in turn.
 *
 * In all three, the carbine is SLUNG: the hold's weapon bone is set to one fixed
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
import { footWorld, KNEEL_FPS, KNEEL_UNARMED_LEAN, kneelBody, kneelerOf, legIK, legOf, lowestY, PLANT_POLE_FORWARD, writeClip } from './kneel';
import { add, deg, norm, qaxis, qbasis, qconj, qmul, qrot, sub, type Q, type V3 } from './math';
import { carry, clipRange, denseTimes, restVertices, Rig, tracksOf, type Pose } from './rig';
import type { MotionTeam } from './teams';

export const RESCUE_VERSION = 2;

export interface RescueSpec {
  /** The parentless bone the litter rides (scale 0 outside `carry`). */
  readonly litter: string;
  /** The parentless bone the casualty rides (scale 0 outside `carry` and `drag`), at the litter's own rest place. */
  readonly casualty: string;
  /** Where each bearer stands in `carry`, team frame (x forward, z the figures' right), metres. */
  readonly bearers: readonly { readonly prefix: string; readonly x: number; readonly z: number }[];
  /** The grip centres, relative to the litter's centre: x along it, z across, and the
   *  height of the poles above the ground. Both poles, both ends. */
  readonly grips: { readonly x: number; readonly z: number; readonly y: number };
  /** `rescue.carry_speed_mult` of the unit JSON (pinned by test). */
  readonly carryMult: number;
  /** Where `treat` puts the hands, forward of the figure's own slot and above the ground. */
  readonly treatHands: { readonly forward: number; readonly across: number; readonly y: number };
  readonly drag: DragSpec;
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
/** `treat`: the extra forward lean over the casualty, degrees, on top of the unarmed kneel's. */
export const TREAT_LEAN_EXTRA = 16;
/** `treat`: the hands move this far (metres) about their mark, in turn. */
export const TREAT_STROKE = 0.045;
/** The IK's tolerance in `treat`, where no hand is closing on an object. */
export const TREAT_REACH_SLACK = 0.09;

/** The weapon bone's local pose that puts the carbine in its sling, solved at REST. */
function slingLocal(rig: Rig, h: HoldFigure, weapon: Node): { t: V3; r: Q; s: number } {
  const spine = rig.node(`${h.prefix}_spine`);
  const head = rig.restWorld.get(spine)!.t;
  const butt = add(head, SLING_BUTT);
  const dir = norm(SLING_DIR);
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
  const parts = casualtyParts(rescue.casualty);
  for (const n of [parts.legs, ...parts.fore].map((x) => rig.node(x))) {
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
        p.set(n, { t: [at.t[0], at.t[1] + lift, at.t[2]], r: at.r, s: 1 });
      }
      for (const b of rescue.bearers) {
        const pre = b.prefix;
        for (const n of ['upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R', 'neck', 'head', 'spine']) reset(p, rig.node(`${pre}_${n}`));
        // The hold's chest weapon is gone from the hands: the carbine hangs on the back.
        p.set(rig.node(`${pre}_weapon`), { ...p.get(rig.node(`${pre}_weapon`))!, ...sling.get(pre)! });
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
    let worst = 0;
    let lo = Infinity;
    const poses: Pose[] = times.map((t, i) => {
      const p = rig.sample(tracks, t0 + t);
      const u = (2 * Math.PI * i) / n;
      for (const k of kneelers) {
        kneelBody(rig, p, k);
        rotateWorld(rig, p, rig.node(`${k.prefix}_spine`), qaxis([0, 0, 1], -deg(KNEEL_UNARMED_LEAN + TREAT_LEAN_EXTRA)));
        const slot = rig.rest.get(rig.node(`${k.prefix}_root`))!.t;
        for (const a of ['upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R']) reset(p, rig.node(`${k.prefix}_${a}`));
        p.set(rig.node(`${k.prefix}_weapon`), { ...p.get(rig.node(`${k.prefix}_weapon`))!, ...sling.get(k.prefix)! });
        for (const [side, sgn] of [['L', 1], ['R', -1]] as const) {
          // hands alternate: one presses while the other eases off
          const ph = sgn > 0 ? 0 : Math.PI;
          const target: V3 = [
            slot[0] + rescue.treatHands.forward + TREAT_STROKE * Math.sin(u + ph),
            rescue.treatHands.y + 0.5 * TREAT_STROKE * (1 + Math.cos(u + ph)),
            slot[2] + sgn * rescue.treatHands.across,
          ];
          worst = Math.max(
            worst,
            twoBoneIK(rig, p, rig.node(`${k.prefix}_upperarm_${side}`), rig.node(`${k.prefix}_forearm_${side}`), hands(k.prefix, side), target, [-0.1, -1, sgn * 0.4])
          );
        }
        lo = Math.min(lo, lowestY(rig, p, k.bodyVerts));
      }
      return p;
    });
    if (worst > TREAT_REACH_SLACK) throw new Error(`${id} treat: a hand ${worst.toFixed(3)} m off its mark (slack ${TREAT_REACH_SLACK})`);
    if (lo < 0) throw new Error(`${id} treat: lowest vertex ${lo.toFixed(4)} m, under the ground`);
    writeClip(doc, 'treat', nodes, times, poses);
    lines.push(`treat: unarmed kneel +${TREAT_LEAN_EXTRA} deg lean, hands alternating; ${n} frames over ${(t1 - t0).toFixed(2)} s, worst reach miss ${worst.toFixed(3)} m, lowest vertex ${lo.toFixed(4)} m`);
  }

  lines.push(applyDrag(doc, id, rig, verts, rescue, sling, hands));

  const scene = root.listScenes()[0];
  scene.setExtras({ ...((scene.getExtras() ?? {}) as Record<string, unknown>), rl_rescue: { version: RESCUE_VERSION, litter: rescue.litter, bearers: rescue.bearers.map((b) => b.prefix) } });
  return lines;
}

/** `drag`: the hand not on the strap hangs this far below its shoulder and this far ahead of it, and swings by the last. */
const FREE_HAND = { below: 0.36, ahead: 0.14, swing: 0.09 };
/** `drag`: the casualty is this far clear of the ground, metres. */
const DRAG_GROUND_CLEAR = 0.003;

/** Bones of the casualty below his trunk (`tools/units/medic_casualty.py`). */
export const casualtyParts = (casualty: string) => ({ legs: `${casualty}_legs`, fore: [`${casualty}_fore_L`, `${casualty}_fore_R`] as const });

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
  const trunk = rig.node(rescue.casualty);
  const parts = casualtyParts(rescue.casualty);
  const legs = rig.node(parts.legs);
  const fores = parts.fore.map((n) => rig.node(n));
  const ptsOf = (n: Node) => verts.filter((v) => v.joint === n).map((v) => ({ joint: v.joint, p: v.p }));
  const pts = new Map([trunk, legs, ...fores].map((n) => [n, ptsOf(n)] as const));
  const hipRest = rig.restWorld.get(legs)!.t;
  const flip = qaxis([1, 0, 0], Math.PI);
  const pitch = (d: number): Q => qaxis([0, 0, 1], deg(d));
  /** Turn a casualty bone about its own head: `q` is the turn from rest, in the world. */
  const turn = (p: Pose, n: Node, q: Q): void => setTurn(rig, p, n, q);
  /** The angle in [lo, hi] at which the part just clears the ground (its lowest point falls as the angle grows). */
  const settle = (p: Pose, n: Node, lo: number, hi: number, q: (a: number) => Q): void => {
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      turn(p, n, q(mid));
      if (lowestY(rig, p, pts.get(n)!) < DRAG_GROUND_CLEAR) hi = mid;
      else lo = mid;
    }
    turn(p, n, q(lo));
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

    // The casualty. Two steps to a cycle, so he is hitched along twice in it.
    const trunkQ = qmul(pitch(spec.trunk + 1.5 * Math.sin(2 * u)), flip);
    const base = rig.restWorld.get(trunk)!;
    const place = (y: number): void => {
      // his hips at (hipX, y): the bone's own head is above them, so it goes round with the turn
      const head = add([spec.hipX, y, 0], qrot(trunkQ, sub(base.t, hipRest)));
      p.set(trunk, { t: head, r: qmul(trunkQ, base.r), s: 1 });
    };
    for (const n of [legs, ...fores]) p.set(n, { ...rig.rest.get(n)!, s: 1 });
    place(1);
    place(1 + DRAG_GROUND_CLEAR - lowestY(rig, p, pts.get(trunk)!));
    settle(p, legs, -5, 30, (a) => qmul(pitch(a), flip));
    for (const f of fores) settle(p, f, 0, 80, (a) => qmul(pitch(180 + a), flip));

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
      const strap = carry(rig, rig.worlds(p), trunk, [spec.grip[0], spec.grip[1], -Math.sign(m.z) * spec.grip[2]]);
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

/** Set `node`'s world rotation to its rest one turned by `q`. */
function setTurn(rig: Rig, pose: Pose, node: Node, q: Q): void {
  const at = rig.worldOf(node, pose);
  pose.set(node, { ...rig.localFor(node, { ...at, r: qmul(q, rig.restWorld.get(node)!.r) }, pose), s: pose.get(node)!.s });
}
