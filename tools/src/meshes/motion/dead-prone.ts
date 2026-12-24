/**
 * A man who falls on his face lies on it (GH-2961). In the bought fall his left arm ends folded under him, below the floor, and
 * the lift that keeps an arm out of the ground held the whole man 14 to 20 cm over it: a push-up on one hand. Seen from above the
 * pose is right -- head to one side, both arms bent up beside it, one knee out -- so only the height of each part is changed.
 * His trunk is turned onto the face its weight settles it on (`settle`), and then, from the trunk outwards, each part is turned
 * straight up or down at its own joint until the first of it touches the ground the trunk lies on. Slack ankles let the boots lie.
 */
import type { Node } from '@gltf-transform/core';
import { add, cross, norm, qaxis, qconj, qfromTo, qmul, qrot, qslerp, scale, sub, type Q, type V3 } from './math';
import type { PosedMesh } from './posed-mesh';
import type { Pose, Rig } from './rig';
import { withTurn } from './dead-limbs';
import { settle } from './settle';

interface Part {
  readonly turns: string;
  /** What is laid down: the vertices of these bones. */
  readonly carries: readonly string[];
  /** The joint its far end is at (none: the middle of what it carries). */
  readonly end?: string;
  /** No more than this, touching or not (degrees). His right elbow stays off the ground: on this short an upper arm it would only
   *  reach with the arm twisted in under his shoulder. */
  readonly mostDeg: number;
  readonly mayFloat?: boolean;
  /** Its far joint stays this far over the ground (m): room for the elbow of the part beyond it. */
  readonly endOverM?: number;
}
/** How one team's men lie on their faces. */
export interface ProneShape {
  /** The ankle gives this much (degrees): square to the shin, the boot would stand on its toe with the heel up. */
  readonly ankleDeg: number;
  readonly parts: readonly Part[];
  /** These bones fall last (`LAST_S`). */
  readonly last: readonly string[];
  /** His hips and his chest are each turned square to the ground, not onto the side he happens to end on, and he gives at the
   *  waist until both lie on it. On his side the kit's pouches held the unkitted man 50 to 110 mm up. */
  readonly onChest?: boolean;
  /** On his back: his chest gives back at the waist by as little as brings his head down, and at most this much (degrees). */
  readonly archDeg?: number;
  /** On his back over a pack: his waist bends back so that his hips hang down past its edge, and their weight rocks all of him that far
   *  over it (degrees). His neck pays for the second: it goes back until his head is down again, and his chest after it. */
  readonly hangs?: { readonly waistDeg: number; readonly rockDeg: number };
  /** First of all he goes slack: these bones come this share of the way back to how they hang on a standing man. A man killed on his
   *  knees would lie as folded as he knelt. */
  readonly slack?: Readonly<Record<string, number>>;
  /** He is laid down between these moments (s), and not as his head comes down: a man who tips over from his knees is low already. */
  readonly overS?: readonly [number, number];
  /** The head is turned about its own long axis until he faces this far below level (degrees): his cheek is down, not his nose. */
  readonly faceBelowDeg?: number;
}
export const SARIM_PRONE: ProneShape = { ankleDeg: 55, last: ['upperarm_R', 'forearm_R'], parts: [
  { turns: 'neck', carries: ['head'], mostDeg: 40 },
  ...(['L', 'R'] as const).flatMap((x): Part[] => [
    { turns: `thigh_${x}`, carries: [`thigh_${x}`], end: `shin_${x}`, mostDeg: 35 },
    { turns: `shin_${x}`, carries: [`shin_${x}`, `foot_${x}`], end: `foot_${x}`, mostDeg: 50 },
    { turns: `foot_${x}`, carries: [`foot_${x}`], mostDeg: 25 },
    { turns: `upperarm_${x}`, carries: [`upperarm_${x}`], end: `forearm_${x}`, ...(x === 'R' ? { mostDeg: 25, mayFloat: true } : { mostDeg: 45 }) },
    { turns: `forearm_${x}`, carries: [`forearm_${x}`], mostDeg: 40 },
  ]),
] };
/** A militia man on his face on his chest rig (GH-2803, the Observer Team's radio man): trunk turned square to the ground,
 *  because left on his side one thigh stays up. The rig holds his shoulders 24 cm up, so an upper arm alone cannot reach:
 *  it goes as far down as it may and the forearm lands. */
export const CHEST_RIG_PRONE: ProneShape = { ...SARIM_PRONE, onChest: true, faceBelowDeg: 25, parts: SARIM_PRONE.parts.map((p) => (p.turns.startsWith('upperarm') ? { ...p, mostDeg: 60, mayFloat: true } : p)) };
/** The Rifle Squad's man: he comes down on his chest with both arms flung out, and his hands have bones of their own. */
export const RIFLE_PRONE: ProneShape = { ankleDeg: 0, onChest: true, faceBelowDeg: 25, last: ['upperarm_L', 'forearm_L', 'hand_L'], parts: [
  { turns: 'neck', carries: ['head'], mostDeg: 45 },
  ...(['L', 'R'] as const).flatMap((x): Part[] => [
    { turns: `thigh_${x}`, carries: [`thigh_${x}`], end: `shin_${x}`, mostDeg: 40 },
    { turns: `shin_${x}`, carries: [`shin_${x}`, `foot_${x}`], end: `foot_${x}`, mostDeg: 50 },
    { turns: `foot_${x}`, carries: [`foot_${x}`], mostDeg: 76 },
    { turns: `upperarm_${x}`, carries: [`upperarm_${x}`], end: `forearm_${x}`, mostDeg: 50, mayFloat: true, endOverM: 0.05 },
    { turns: `forearm_${x}`, carries: [`forearm_${x}`, `hand_${x}`], end: `hand_${x}`, mostDeg: 50 },
    { turns: `hand_${x}`, carries: [`hand_${x}`], mostDeg: 60 },
  ]),
] };

/** The engineers: the same fall on the same skeleton (GH-1572), in thicker sleeves. At the Rifle Squad's 50 mm the right elbow pressed
 *  the sleeve into the ground and his forearm stood up from it by up to 63 degrees. Their boots come to rest toe down, so the ankles give. */
export const ENGINEER_PRONE: ProneShape = { ...RIFLE_PRONE, ankleDeg: 55, parts: RIFLE_PRONE.parts.map((p) => (p.turns === 'upperarm_R' ? { ...p, endOverM: 0.08 } : p)) };

/** The Anti-Tank Team's gunner (GH-3116): the Rifle Squad's fall in a thicker man. Turned square onto his chest his hips stood 74 mm up over
 *  his pouches; lying as his weight settles him, 33. His knee pads and sleeves want the room under knee and elbow, or shin and forearm
 *  stand up on end from them. */
export const GUNNER_PRONE: ProneShape = { ...RIFLE_PRONE, onChest: false, ankleDeg: 40, parts: RIFLE_PRONE.parts.map((p) => (p.turns.startsWith('thigh') ? { ...p, endOverM: 0.09 } : p.turns.startsWith('upperarm') ? { ...p, endOverM: 0.07 } : p)) };

/** The spotter killed kneeling at the launcher (GH-3116): the seated death leaves him tipped onto his side, propped on his elbow with a leg in
 *  the air. He goes on over, onto his chest, and his limbs come down after him. His face as far aside as the skin of his neck goes: at 25
 *  degrees, as the others have it, 40 of its triangles stretch, the longest 257 mm. */
export const SPOTTER_PRONE: ProneShape = { ...GUNNER_PRONE, onChest: true, overS: [0.3, 0.95], faceBelowDeg: 62, slack: { neck: 1, spine: 0.8, thigh_L: 0.6, thigh_R: 0.75, shin_L: 0.5, shin_R: 0.7 }, parts: GUNNER_PRONE.parts.map((p) => (/^(thigh|shin)/.test(p.turns) ? { ...p, mostDeg: 80 } : p)) };

/** A man on his back (GH-1572): the same way outwards from the trunk. His legs were held out straight, so each comes down whole at
 *  the hip. The plate on his back holds his shoulders up. His head already lay 23 degrees back against his chest; 35 more is as far
 *  as a neck goes, and for the rest he gives back at the waist. Every degree there lifts his seat 4 mm and lowers his head 6: at 12 the
 *  stoutest man has 4 to 5 cm under both. */
export const SUPINE: ProneShape = { ankleDeg: 0, archDeg: 12, last: ['upperarm_R', 'forearm_R'], parts: [
  { turns: 'neck', carries: ['head'], mostDeg: 35, mayFloat: true },
  ...(['L', 'R'] as const).flatMap((x): Part[] => [
    { turns: `thigh_${x}`, carries: [`thigh_${x}`, `shin_${x}`, `foot_${x}`], end: `foot_${x}`, mostDeg: 25 },
    { turns: `shin_${x}`, carries: [`shin_${x}`, `foot_${x}`], end: `foot_${x}`, mostDeg: 25 },
    { turns: `upperarm_${x}`, carries: [`upperarm_${x}`], end: `forearm_${x}`, mostDeg: 45, mayFloat: true, endOverM: 0.08 },
    { turns: `forearm_${x}`, carries: [`forearm_${x}`], mostDeg: 50 },
  ]),
] };

/** The Mortar Team: the same on the Rifle Squad's skeleton, whose hands have bones of their own. They lie over the packs on their
 *  backs, thicker than a Grenadier's plate. Stiff at the waist each was a bridge from his pack to his boots: seat 82 to 91 mm up, left
 *  thigh 119 to 137. Bent back over it: 57 to 72 and 61 to 79. Rocked 8 degrees instead of 4 the seat gains 2 to 6 mm more, but his calf
 *  lies on the ground and holds a boot 12 to 17 up. Rolled to either side his seat comes down 15 mm at best, and an arm and a leg go up. */
export const SUPINE_HANDS: ProneShape = { ...SUPINE, hangs: { waistDeg: 20, rockDeg: 4 }, last: ['upperarm_L', 'forearm_L', 'hand_L'], parts: SUPINE.parts.flatMap((p): Part[] => {
  const x = p.turns.slice(-1);
  if (p.turns.startsWith('thigh')) return [{ ...p, mostDeg: 30 }];
  if (!p.turns.startsWith('forearm')) return [p];
  return [{ ...p, carries: [`forearm_${x}`, `hand_${x}`], end: `hand_${x}` }, { turns: `hand_${x}`, carries: [`hand_${x}`], mostDeg: 60, mayFloat: true }];
}) };

/** The bones `layFlat` turns, as they are called after the man's own prefix. */
export const proneBones = (shape: ProneShape): readonly string[] => ['pelvis', ...(shape.onChest || shape.archDeg ? ['spine'] : []), ...shape.parts.map((p) => p.turns)];

/** His hips tip back at most this much from his standing line, and his chest this much (degrees). The stoutest man's hips would
 *  need 36 to touch, and his shin and boot then stand off the ground instead; at 28 they are 11 mm over it. */
const WAIST_MAX_DEG = 28;
const CHEST_UP_DEG = 5;
/** Nearer the ground than this is on it (m). */
const DOWN_M = 0.0001;

/** The turns, each in the frame its bone hangs in, that lay a man down whole from the pose he ends in. */
export function layFlat(rig: Rig, mesh: PosedMesh, prefix: string, rest: Pose, shape: ProneShape): { readonly turns: ReadonlyMap<Node, Q>; readonly said: string } {
  let pose = rest;
  const turns = new Map<Node, Q>();
  const degs: string[] = [];
  const vertsOf = (bones: readonly string[]): number[] => {
    const mine = new Set(bones.map((b) => `${prefix}_${b}`));
    return mesh.pieces.filter((p) => p.man === prefix && !p.weapon).flatMap((p) => Array.from(p.verts).filter((v) => mine.has(mesh.dominant[v].getName())));
  };
  const points = (p: Pose, verts: readonly number[]): V3[] => {
    const pos = mesh.positions(p);
    return verts.map((v): V3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
  };
  const mean = (ps: readonly V3[]): V3 => scale(ps.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / ps.length);
  const low = (p: Pose, verts: readonly number[]): number => Math.min(...points(p, verts).map((x) => x[1]));
  /** `turn` is in the world; the bone wants it in its parent's frame. */
  const local = (bone: Node, turn: Q): Q => {
    const over = rig.worldOf(rig.parent.get(bone)!, pose).r;
    return qmul(qconj(over), qmul(turn, over));
  };
  const turnBy = (name: string, turn: Q): void => {
    const bone = rig.node(`${prefix}_${name}`);
    const q = local(bone, turn);
    pose = withTurn(pose, bone, q);
    turns.set(bone, qmul(q, turns.get(bone) ?? [0, 0, 0, 1]));
  };
  /** The level axis about which a part hanging from `joint` towards `tip` goes straight down. */
  const down = (joint: V3, tip: V3): V3 => {
    const out = sub(tip, joint);
    return norm(cross([out[0], 0, out[2]], [0, -1, 0]));
  };
  const at = (name: string): V3 => rig.worldOf(rig.node(`${prefix}_${name}`), pose).t;

  /** Where a direction of the rest (he faces along +x there, his crown up) points now. */
  const now = (bone: string, v: V3): V3 => qrot(rig.worldOf(rig.node(`${prefix}_${bone}`), pose).r, qrot(qconj(rig.restWorld.get(rig.node(`${prefix}_${bone}`))!.r), v));
  for (const [name, share] of Object.entries(shape.slack ?? {})) {
    const bone = rig.node(`${prefix}_${name}`);
    const was = pose.get(bone)!.r;
    const q = qmul(qslerp(was, rig.rest.get(bone)!.r, share), qconj(was));
    pose = withTurn(pose, bone, q);
    turns.set(bone, q);
  }
  let ground: number;
  if (shape.onChest) {
    for (const bone of ['pelvis', 'spine']) {
      const front = now(bone, [1, 0, 0]);
      turnBy(bone, qfromTo(front, [0, -1, 0]));
      degs.push(`${bone} ${((Math.acos(-front[1]) * 180) / Math.PI).toFixed(0)}`);
    }
    // His chest is the thicker of the two: it stays near level and he gives at the waist until his hips come down as well.
    const [hips, chest] = [vertsOf(['pelvis']), vertsOf(['spine'])];
    const axis = down(at('pelvis'), at('neck'));
    const level = pose;
    const had = new Map(turns);
    const give = (deg: number): void => {
      pose = level;
      for (const [bone, q] of had) turns.set(bone, q);
      turnBy('pelvis', qaxis(axis, (-deg * Math.PI) / 180));
      turnBy('spine', qaxis(axis, ((deg - CHEST_UP_DEG) * Math.PI) / 180));
    };
    let [a, b] = [0, WAIST_MAX_DEG];
    const chestOver = (deg: number): number => {
      give(deg);
      return low(pose, chest) - low(pose, hips);
    };
    if (chestOver(a) > 0) throw new Error(`dead prone: ${prefix}'s hips are thicker than his chest`);
    if (chestOver(b) >= 0) for (let i = 0; i < 40; i++) {
      const m = (a + b) / 2;
      if (chestOver(m) < 0) a = m;
      else b = m;
    }
    give(b);
    degs.push(`waist ${b.toFixed(0)}`);
    ground = low(pose, [...hips, ...chest]);
  } else {
    const trunk = vertsOf(['spine', 'pelvis']);
    const body = points(pose, trunk);
    const { up, tiltDeg } = settle(body, mean(body), [0, -1, 0]);
    turnBy('pelvis', qfromTo(up, [0, 1, 0]));
    degs.push(`trunk ${tiltDeg.toFixed(0)}`);
    if (shape.hangs) {
      const { waistDeg, rockDeg } = shape.hangs;
      const axis = down(at('pelvis'), at('neck'));
      turnBy('pelvis', qaxis(axis, (-(waistDeg + rockDeg) * Math.PI) / 180));
      turnBy('spine', qaxis(axis, (waistDeg * Math.PI) / 180));
      degs.push(`waist ${waistDeg}, rock ${rockDeg}`);
    }
    const neck = shape.parts.find((p) => p.turns === 'neck');
    if (shape.archDeg && neck) {
      const head = vertsOf(neck.carries);
      const [axis, level, had] = [down(at('spine'), at('neck')), pose, new Map(turns)];
      const arch = (deg: number): number => {
        pose = level;
        turns.clear();
        for (const [bone, q] of had) turns.set(bone, q);
        turnBy('spine', qaxis(axis, (deg * Math.PI) / 180));
        const bone = rig.node(`${prefix}_neck`);
        const back = qaxis(down(at('neck'), mean(points(pose, head))), (neck.mostDeg * Math.PI) / 180);
        return low(withTurn(pose, bone, local(bone, back)), head) - low(pose, trunk);
      };
      let [a, b] = [0, shape.archDeg];
      if (arch(a) > 0 && arch(b) <= 0) for (let i = 0; i < 40; i++) {
        const m = (a + b) / 2;
        if (arch(m) > 0) a = m;
        else b = m;
      } else if (arch(a) <= 0) b = 0;
      arch(b);
      degs.push(`arch ${b.toFixed(0)}`);
    }
    ground = low(pose, trunk);
  }
  for (const x of ['L', 'R']) if (shape.ankleDeg !== 0 || shape.parts.some((p) => p.turns === `foot_${x}`)) turnBy(`foot_${x}`, qaxis(down(at(`shin_${x}`), at(`foot_${x}`)), (-shape.ankleDeg * Math.PI) / 180));
  for (const part of shape.parts) {
    if (part.turns === 'neck' && shape.faceBelowDeg !== undefined) {
      const crown = now('head', [0, 1, 0]);
      const face = now('head', [1, 0, 0]);
      const level = -Math.sin((shape.faceBelowDeg * Math.PI) / 180);
      let least = Infinity;
      for (let d = -120; d <= 120; d++) if (qrot(qaxis(crown, (d * Math.PI) / 180), face)[1] >= level && Math.abs(d) < Math.abs(least)) least = d;
      if (!Number.isFinite(least)) throw new Error(`dead prone: ${prefix} cannot turn his face off the ground`);
      turnBy('neck', qaxis(crown, (least * Math.PI) / 180));
      degs.push(`face ${least}`);
    }
    const bone = rig.node(`${prefix}_${part.turns}`);
    const verts = vertsOf(part.carries);
    const axis = down(at(part.turns), part.end ? at(part.end) : mean(points(pose, verts)));
    const over = (deg: number): number => {
      const p = withTurn(pose, bone, local(bone, qaxis(axis, (deg * Math.PI) / 180)));
      const end = part.end && part.endOverM ? rig.worldOf(rig.node(`${prefix}_${part.end}`), p).t[1] - part.endOverM : Infinity;
      return Math.min(low(p, verts), end) - ground;
    };
    // Down onto the ground, or up out of it. `a` is always clear of it, `b` never.
    const sign = over(0) >= 0 ? 1 : -1;
    let deg = sign * part.mostDeg;
    if (sign > 0 ? over(deg) < 0 : over(deg) >= 0) {
      let [a, b] = sign > 0 ? [0, deg] : [deg, 0];
      for (let i = 0; i < 40; i++) {
        const m = (a + b) / 2;
        if (over(m) >= 0) a = m;
        else b = m;
      }
      deg = a;
    } else if (sign > 0 && over(0) < DOWN_M) deg = 0; // Down already, with the part before it: turned any way he would only lift.
    else if (!part.mayFloat || sign < 0) throw new Error(`dead prone: ${prefix}'s ${part.turns} does not come to the ground in ${part.mostDeg} degrees (${degs.join(', ')})`);
    turnBy(part.turns, qaxis(axis, (deg * Math.PI) / 180));
    degs.push(`${part.turns} ${deg.toFixed(0)}`);
  }
  return { turns, said: degs.join(', ') };
}

/** The arm beside the rifle falls last, after the trunk has landed, and takes this long (s): flung out as he lands, laid down at
 *  once it swept through the rifle. */
const LAST_S = 0.35;

/** How much of a bone's turn is in at each instant: it comes in while his head comes down the last of its way, and is all there
 *  when he lands. With `notBeforeS` nothing of him is laid down before that, and he takes `LAST_S` over it. */
export function flatShare(times: readonly number[], headY: readonly number[], bone: string, shape: ProneShape, notBeforeS?: number): number[] {
  const end = headY[headY.length - 1];
  const top = headY[0];
  const over = (share: number): number => {
    for (let i = headY.length - 1; i >= 0; i--) if (headY[i] - end > share * (top - end)) return i;
    return 0;
  };
  const lands = Math.max(times[over(0.05)], notBeforeS === undefined ? 0 : notBeforeS + LAST_S);
  const last = shape.last.some((x) => bone.endsWith(x));
  const [a, b] = shape.overS ? shape.overS : last ? [lands, Math.min(lands + LAST_S, times[times.length - 1] - 0.05)] : [notBeforeS ?? times[over(0.75)], lands];
  return times.map((t) => {
    const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
    return x * x * (3 - 2 * x);
  });
}
