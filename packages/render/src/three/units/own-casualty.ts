/**
 * GH-3184: a casualty who is not a KDF soldier is drawn as himself for the whole rescue.
 *
 * The man in the medics' own file is a KDF soldier (`light-casualty.ts`). A civilian went down standing, and became that soldier
 * the moment two medics pulled or carried him; so did a Sarim fighter. Here the casualty's OWN figure is laid down, pulled and
 * carried, and the soldier in the medics' rig is hidden while they have him. No new geometry and no new clip:
 *
 *   * A civilian has no clip to lie in (`down` is a crumple that goes under the ground), so his standing pose is tipped onto its
 *     back, his arms put to his sides and his head turned (`FLAT`, a row for each figure).
 *   * A figure with a lying clip of its own keeps it, face down.
 *   * In the medics' hands he goes where the soldier's shoulders and hips are in their clip (`layInHands`), so the clip needs to
 *     know nothing about him.
 *   * What he holds that would break in their hands stays where he fell (`leaveBehind`): the farm worker's hoe, a stiff copy of his own.
 *
 * Presentation only.
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { ClipName } from '../../sheet';
import { topOf, type TopOf } from './own-hands';
import { RESCUE_CLIPS } from './rescue-pose';
import { OWN_OUTLINE_KEY } from './surrender-arms';

/** The soldier's nape and hips in the medics' rig, and the stretcher. */
const RIG = { nape: 'med_a_casualty_nape', hips: 'med_a_casualty', litter: 'med_a_litter' } as const;
/** Along his own length, metres ahead of the middle of him: where the medics look for the nape of a man on the ground. */
export const NAPE_X = 0.487;
/** The stretcher's bed over its bone, metres (it lies level under him). */
export const BED_OVER_LITTER = -0.003;
/** He falls onto his back in this long, seconds. */
export const FALL_S = 0.45;
/** He is on his feet again in this long, seconds, when the rules walk him on. */
const RISE_S = 0.3;
/** And starts to get up once they have for this long: the tick he is put down in moves him too. */
const SETS_OFF_S = 0.06;
/** A standing figure's heels are this far behind his middle, metres. */
const HEEL_M = 0.1;
/** His arms from the shoulder and from the elbow, against his length: how far to the front and out to the side they go. */
const [ARM_BACK, ARM_OUT, FOREARM_FRONT, FOREARM_OUT] = [0.06, 0.22, 0.1, 0.1];
/** Sat up, he is this much higher at the hips than when he lies: the seat of his trousers comes down with his back. Metres. */
const SEAT_M = 0.06;
/** Half way through a move that swings an arm or a foot past the ground he is this much higher, metres. */
const SWING_M = 0.015;
/** A standing figure's own soles are up to this deep, metres. */
const SOLE_M = 0.003;
/** From one hold to the next, seconds. */
const HOLD_EASE_S = 0.3;

/** How a standing figure lies on his back: degrees his head turns to his left and lifts off the ground, how far his back is tipped
 *  from level so that head and heels both rest, and how far his middle line is over what he lies on, metres. Read off each figure's
 *  own shape; `own-casualty.test.ts` checks every row against the shipped file. */
interface Flat {
  readonly turn: number;
  readonly nod: number;
  readonly tip: number;
  readonly lift: number;
  /** How far behind the middle of him his heels rest, metres. */
  readonly heel: number;
  /** Pulled, his boot stands this much lower than his heel lay, metres. */
  readonly boot: number;
  /** The hand that holds something which is fixed to his toe as well: that arm stays as he stands, or the thing breaks. */
  readonly keeps?: 'Left' | 'Right';
  /** The meshes of that thing. It stays where he fell when the medics take him: in their hands it would break. */
  readonly leaves?: readonly string[];
}
/** One with a lying clip of his own: his bones at the nape and the hips, and how far behind his middle his toes are, metres. */
interface Prone {
  readonly nape: string;
  readonly hips: string;
  readonly toes: number;
  /** His arms, from the shoulder out: put to his sides in the medics' hands, where they lie spread on the ground. */
  readonly arms: readonly string[];
}
/** By the figure's own file. One with no row is not drawn in anybody's hands. */
export const OWN_FIGURES: Readonly<Record<string, Flat | Prone>> = {
  civilian_child: { turn: 75, nod: 40, tip: 1, lift: 0.067, heel: 0.32, boot: 0.029 },
  civilian_woman: { turn: 25, nod: 0, tip: 1, lift: 0.154, heel: 0.75, boot: 0.04 },
  farm_worker: { turn: 25, nod: 40, tip: 1, lift: 0.217, heel: 0.86, boot: 0.057, keeps: 'Right', leaves: ['wood', 'metal'] },
  office_worker: { turn: 25, nod: 0, tip: -1, lift: 0.21, heel: 0.91, boot: 0.055 },
  wounded_sarim: { nape: 'w0_neck', hips: 'w0_pelvis', toes: 0.83, arms: ['w0_upperarm_L', 'w0_forearm_L', 'w0_upperarm_R', 'w0_forearm_R'] },
};

/** The row a GLB's address names: its file, with or without the build's hash. */
export function ownFigureOf(address: string): string {
  const file = address.split(/[?#]/)[0].split('/').pop() ?? '';
  return Object.keys(OWN_FIGURES).find((n) => file === n || (file.startsWith(n) && /[-.]/.test(file[n.length]))) ?? file;
}

/** What a template needs once, for every casualty made from it. */
export interface OwnShape {
  /** Every bone as he lies, in its parent's frame; of one with a lying clip of his own, his arms in the medics' hands. */
  readonly bones: ReadonlyMap<string, { readonly q: THREE.Quaternion; readonly p: THREE.Vector3 }>;
  /** On level ground: from the unit's frame to his own. */
  readonly p: THREE.Vector3;
  readonly q: THREE.Quaternion;
  /** On level ground, in the unit's frame: the nape, the hips, and where his heels (or toes) rest. */
  readonly nape: THREE.Vector3;
  readonly hips: THREE.Vector3;
  readonly feet: THREE.Vector3;
  /** The bones that let his legs trail when his shoulders are up; none, and all of him tips up on his toes. */
  readonly thighs: readonly string[];
  readonly boot: number;
  /** He was standing, and falls. */
  readonly falls: boolean;
  /** The outermost points of his shoes, each in its bone's frame. */
  readonly shoes: readonly { readonly bone: string; readonly at: THREE.Vector3 }[];
  /** His upper side as he lies: where the hands that treat him rest. */
  readonly top: TopOf;
  /** What he leaves lying where he fell, by its mesh's name, as it lies there: in his unit's frame, metres. */
  readonly leaves: ReadonlyMap<string, THREE.BufferGeometry>;
}

const RAD = Math.PI / 180;
const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);

/** On his back, head ahead, from standing. */
const onBack = (tip: number): THREE.Quaternion => new THREE.Quaternion().setFromAxisAngle(Z, -Math.PI / 2 + tip * RAD).multiply(new THREE.Quaternion().setFromAxisAngle(Y, Math.PI));

/** Turn `bone` by `q`, given in `root`'s frame. */
function turnInRoot(root: THREE.Object3D, bone: THREE.Object3D, q: THREE.Quaternion): void {
  root.updateMatrixWorld(true);
  const base = root.getWorldQuaternion(new THREE.Quaternion());
  const parent = base.invert().multiply(bone.parent!.getWorldQuaternion(new THREE.Quaternion()));
  bone.quaternion.premultiply(parent).premultiply(q).premultiply(parent.invert());
  root.updateMatrixWorld(true);
}

/** Every vertex of `root`, in its frame. */
function pointsIn(root: THREE.Object3D): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    for (let i = 0; i < m.geometry.getAttribute('position').count; i++) out.push(root.worldToLocal(m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld)));
  });
  return out;
}

/** Of each foot and toe bone's vertices the furthest one in each of 26 directions: whichever is lowest at any tilt, or near enough. */
function shoesOf(root: THREE.Object3D): { bone: string; at: THREE.Vector3 }[] {
  const out: { bone: string; at: THREE.Vector3 }[] = [];
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const [p, index, weight] = [m.geometry.getAttribute('position'), m.geometry.getAttribute('skinIndex'), m.geometry.getAttribute('skinWeight')];
    m.skeleton.bones.forEach((b, k) => {
      if (!/Foot$|ToeBase$/.test(b.name)) return;
      const own: THREE.Vector3[] = [];
      for (let i = 0; i < p.count; i++) {
        let w = 0;
        for (let c = 0; c < 4; c++) if (index.getComponent(i, c) === k) w += weight.getComponent(i, c);
        if (w > 0.4) own.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m.bindMatrix).applyMatrix4(m.skeleton.boneInverses[k]));
      }
      const outer = new Set<THREE.Vector3>();
      for (let d = 0; d < 27 && own.length > 0; d++) {
        const way = new THREE.Vector3((d % 3) - 1, (Math.floor(d / 3) % 3) - 1, Math.floor(d / 9) - 1);
        if (way.lengthSq() > 0) outer.add(own.reduce((a, v) => (v.dot(way) > a.dot(way) ? v : a)));
      }
      for (const at of outer) out.push({ bone: b.name, at });
    });
  });
  return out;
}

function pointIn(root: THREE.Object3D, o: THREE.Object3D): THREE.Vector3 {
  return root.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
}

/** Point the bone at `dir` (toward its child), in `root`'s frame. */
function aim(root: THREE.Object3D, bone: THREE.Object3D, child: THREE.Object3D, dir: THREE.Vector3): void {
  root.updateMatrixWorld(true);
  const now = pointIn(root, child).sub(pointIn(root, bone)).normalize();
  turnInRoot(root, bone, new THREE.Quaternion().setFromUnitVectors(now, dir.normalize()));
}

type Template = { readonly root: THREE.Object3D; readonly clips: ReadonlyMap<ClipName, THREE.AnimationClip> };
const shapes = new WeakMap<THREE.Object3D, OwnShape | null>();

/** How the figure of this template lies, or null: no row for the file it came from (`name`). Asked first at load, while his vertices
 *  are still here (`holdMeshTemplateOnGpu`). */
export function ownShapeOf(template: Template, name: string): OwnShape | null {
  let shape = shapes.get(template.root);
  if (shape === undefined) {
    const row = OWN_FIGURES[name];
    shape = row === undefined ? null : 'toes' in row ? prone(template, row) : flat(template, row);
    shapes.set(template.root, shape);
  }
  return shape;
}

function posed(template: Template, clip: ClipName): THREE.Object3D {
  const root = cloneSkinned(template.root);
  const c = template.clips.get(clip);
  if (!c) throw new Error(`own-casualty: no ${clip} clip`);
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(c).play();
  mixer.update(0);
  root.updateMatrixWorld(true);
  return root;
}

function bone(root: THREE.Object3D, name: string): THREE.Object3D {
  const b = root.getObjectByName(name);
  if (!b) throw new Error(`own-casualty: no bone ${name}`);
  return b;
}

function prone(template: Template, row: Prone): OwnShape {
  const root = posed(template, RESCUE_CLIPS.woundedIdle);
  const [nape, hips] = [pointIn(root, bone(root, row.nape)), pointIn(root, bone(root, row.hips))];
  const top = topOf(pointsIn(root));
  const bones = new Map<string, { q: THREE.Quaternion; p: THREE.Vector3 }>();
  for (const name of row.arms) {
    const b = bone(root, name);
    const out = name.endsWith('_L') ? 1 : -1;
    // This rig's bones run along their own +y.
    const now = new THREE.Vector3(0, 1, 0).applyQuaternion(b.getWorldQuaternion(new THREE.Quaternion())).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()).invert());
    turnInRoot(root, b, new THREE.Quaternion().setFromUnitVectors(now, new THREE.Vector3(-1, 0, 0.12 * out).normalize()));
    bones.set(name, { q: b.quaternion.clone(), p: b.position.clone() });
  }
  return { bones, p: new THREE.Vector3(), q: new THREE.Quaternion(), nape, hips, feet: new THREE.Vector3(-row.toes, 0, 0), thighs: [], boot: 0, falls: false, shoes: [], top, leaves: new Map() };
}

/** The meshes `names`, straight as they were modelled (in his hand they bend), lying on level ground along the line they have in his
 *  hand as `root` is posed, `q` and `p` further on. */
function leftBy(root: THREE.Object3D, names: readonly string[], q: THREE.Quaternion, p: THREE.Vector3): Map<string, THREE.BufferGeometry> {
  const out = new Map<string, THREE.BufferGeometry>();
  const [modelled, held]: [THREE.Vector3[], THREE.Vector3[]] = [[], []];
  for (const name of names) {
    const m = root.getObjectByName(name) as THREE.SkinnedMesh | undefined;
    if (!m?.isSkinnedMesh) throw new Error(`own-casualty: no mesh ${name}`);
    const g = m.geometry;
    const [at, normal] = [g.getAttribute('position'), g.getAttribute('normal')];
    const [points, normals] = [new Float32Array(at.count * 3), new Float32Array(at.count * 3)];
    for (let i = 0; i < at.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(at, i);
      modelled.push(v);
      held.push(root.worldToLocal(m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld)).applyQuaternion(q).add(p));
      v.toArray(points, i * 3);
      new THREE.Vector3().fromBufferAttribute(normal, i).toArray(normals, i * 3);
    }
    const stiff = new THREE.BufferGeometry();
    stiff.setAttribute('position', new THREE.BufferAttribute(points, 3));
    stiff.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    for (const k of ['uv', 'color']) if (g.hasAttribute(k)) stiff.setAttribute(k, g.getAttribute(k).clone());
    if (g.index) stiff.setIndex(g.index.clone());
    out.set(name, stiff);
  }
  if (held.length === 0) return out;
  // The two vertices furthest apart as it was modelled are its ends.
  const far = (from: THREE.Vector3): number => modelled.reduce((k, v, i) => (v.distanceTo(from) > modelled[k].distanceTo(from) ? i : k), 0);
  const a = far(modelled[0]);
  const b = far(modelled[a]);
  const middle = (v: readonly THREE.Vector3[]): THREE.Vector3 => v[a].clone().add(v[b]).multiplyScalar(0.5);
  const [from, to] = [middle(modelled), middle(held).setY(0)];
  const level = held[b].clone().sub(held[a]).setY(0).normalize();
  const lie = new THREE.Matrix4().makeTranslation(to.x, 0, to.z)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(modelled[b].clone().sub(modelled[a]).normalize(), level)))
    .multiply(new THREE.Matrix4().makeTranslation(-from.x, -from.y, -from.z));
  const all = modelled.map((v) => v.clone().applyMatrix4(lie));
  // Down until it touches, and over that point until its other end does.
  const foot = all.reduce((x, v) => (v.y < x.y ? v : x));
  const way = Math.sign(all[a].clone().add(all[b]).multiplyScalar(0.5).sub(foot).dot(level));
  const tip = Math.min(...all.map((v) => [way * v.clone().sub(foot).dot(level), v.y - foot.y]).filter(([d]) => d > 0.1).map(([d, h]) => Math.atan2(h, d)));
  const down = new THREE.Matrix4().makeTranslation(foot.x, 0, foot.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(-level.z, 0, level.x), -way * tip))
    .multiply(new THREE.Matrix4().makeTranslation(-foot.x, -foot.y, -foot.z)).multiply(lie);
  for (const g of out.values()) g.applyMatrix4(down);
  return out;
}

/** From him to the ground, metres, and how fast it drops, m/s. */
const [LEFT_FROM_M, LEFT_DROP_M_S] = [0.22, 1.5];

/** What he leaves where he fell, over the place where his unit's root was then: `dropLeft` lets it down. Null when he has nothing to leave. */
export function leaveBehind(c: OwnCasualty): THREE.Group | null {
  if (c.shape.leaves.size === 0) return null;
  const left = new THREE.Group();
  for (const [name, geometry] of c.shape.leaves) {
    const his = c.lay.getObjectByName(name) as THREE.Mesh;
    const m = new THREE.Mesh(geometry, his.material);
    m.name = `${name}_left`;
    m.castShadow = his.castShadow;
    m.receiveShadow = his.receiveShadow;
    left.add(m);
  }
  leaveOff(c);
  left.name = 'left_behind';
  left.userData.ground = c.fell.p.y;
  left.position.copy(c.fell.p);
  left.position.y += LEFT_FROM_M * c.root.scale.y;
  left.rotation.y = c.fell.yaw;
  left.scale.copy(c.root.scale);
  return left;
}

/** One frame of what somebody left on its way to the ground. */
export function dropLeft(left: THREE.Object3D, dt: number): void {
  left.position.y = Math.max(left.userData.ground as number, left.position.y - LEFT_DROP_M_S * left.scale.y * dt);
}

/** He is drawn without what he left, or (`has`) with it again. */
export function leaveOff(c: OwnCasualty, has = false): void {
  for (const name of c.shape.leaves.keys()) c.lay.getObjectByName(name)!.visible = has;
}

function flat(template: Template, row: Flat): OwnShape {
  // Before the outlines are built: what he leaves has one of its own, or his would go on showing it in his hand.
  for (const name of row.leaves ?? []) template.root.getObjectByName(name)!.userData[OWN_OUTLINE_KEY] = 'left behind';
  const root = posed(template, 'idle');
  // His arms by his sides, a little out, level with his back.
  for (const [side, out] of [['Left', -1], ['Right', 1]] as const) {
    if (side === row.keeps) continue;
    const [arm, fore, hand] = ['Arm', 'ForeArm', 'Hand'].map((n) => bone(root, side + n));
    aim(root, arm, fore, new THREE.Vector3(ARM_BACK, -1, ARM_OUT * out));
    aim(root, fore, hand, new THREE.Vector3(FOREARM_FRONT, -1, FOREARM_OUT * out));
  }
  const neck = bone(root, 'neck');
  turnInRoot(root, neck, new THREE.Quaternion().setFromAxisAngle(Z, -row.nod * RAD).multiply(new THREE.Quaternion().setFromAxisAngle(Y, row.turn * RAD)));
  const bones = new Map<string, { q: THREE.Quaternion; p: THREE.Vector3 }>();
  root.traverse((o) => { if ((o as THREE.Bone).isBone) bones.set(o.name, { q: o.quaternion.clone(), p: o.position.clone() }); });
  const q = onBack(row.tip);
  const n = pointIn(root, neck).applyQuaternion(q);
  const p = new THREE.Vector3(NAPE_X - n.x, row.lift, -n.z);
  const lying = (o: THREE.Object3D): THREE.Vector3 => pointIn(root, o).applyQuaternion(q).add(p);
  return { bones, p, q, nape: lying(neck), hips: lying(bone(root, 'Hips')), feet: new THREE.Vector3(-row.heel, 0, 0), thighs: ['LeftUpLeg', 'RightUpLeg'], boot: row.boot, falls: true, shoes: shoesOf(root), top: topOf(pointsIn(root).map((v) => v.applyQuaternion(q).add(p))), leaves: leftBy(root, row.leaves ?? [], q, p) };
}

/** One casualty, drawn as himself. */
export interface OwnCasualty {
  readonly shape: OwnShape;
  /** The root his figure was laid under: a unit whose model is loaded again has another. */
  readonly root: THREE.Object3D;
  /** Between his unit's root and his figure, metres. */
  readonly lay: THREE.Group;
  /** His figure's bones that `shape` poses, and how each stood when he fell. */
  readonly bones: readonly { readonly bone: THREE.Object3D; readonly from: THREE.Quaternion; readonly fromP: THREE.Vector3; readonly to: THREE.Quaternion; readonly toP: THREE.Vector3 }[];
  readonly thighs: readonly THREE.Object3D[];
  readonly shoes: readonly { readonly bone: THREE.Object3D; readonly at: THREE.Vector3 }[];
  /** Seconds since he went down, FALL_S at most; back to 0 as he gets up. */
  fallen: number;
  /** Seconds the rules have been walking him while he lies. */
  walked: number;
  /** The way his head points, three.js yaw. */
  yaw: number;
  /** Where he last lay on the ground before anybody had him: his unit's root. */
  readonly fell: { readonly p: THREE.Vector3; yaw: number };
  /** Who has him, and how: 'ground', 'drag' or 'carry'. A change is eased from where he was drawn. */
  held: OwnHold;
  /** How far the arms of one with a lying clip are from his clip's to his sides, 0 to 1. */
  arms: number;
  /** What is left of the last change, in his unit's frame. */
  ease: { t: number; readonly p: THREE.Vector3; readonly q: THREE.Quaternion; readonly bend: number } | null;
  bend: number;
}
export type OwnHold = 'ground' | 'drag' | 'carry';

/** Lay `root`'s figure down. `fallen` true: he is found on the ground and does not fall now. `yaw`: the way he faced. */
export function layOwnCasualty(root: THREE.Object3D, shape: OwnShape, yaw: number, fallen: boolean): OwnCasualty {
  const lay = new THREE.Group();
  lay.name = 'own_casualty';
  lay.add(...root.children);
  root.add(lay);
  const bones = [...shape.bones].map(([name, to]) => {
    const b = bone(lay, name);
    return { bone: b, from: b.quaternion.clone(), fromP: b.position.clone(), to: to.q, toP: to.p };
  });
  const c: OwnCasualty = {
    shape, root, lay, bones, thighs: shape.thighs.map((n) => bone(lay, n)), shoes: shape.shoes.map((x) => ({ bone: bone(lay, x.bone), at: x.at })), fallen: fallen ? FALL_S : 0, walked: 0,
    yaw: shape.falls ? yaw + Math.PI : yaw, fell: { p: root.position.clone(), yaw: shape.falls ? yaw + Math.PI : yaw }, held: 'ground', arms: 0, ease: null, bend: 0,
  };
  poseOwnOnGround(c, 0);
  return c;
}

/** He stands again: his figure is his own to move. */
export function raiseOwnCasualty(c: OwnCasualty): void {
  const root = c.root;
  poseBones(c, 0);
  root.add(...c.lay.children);
  c.lay.removeFromParent();
}

const from = new THREE.Vector3();
const turn = new THREE.Quaternion();
const heels = new THREE.Vector3();

/** One frame on the ground: his unit's root stands where he lies, turned the way his head points. */
export function poseOwnOnGround(c: OwnCasualty, dt: number): void {
  c.fallen = c.walked > SETS_OFF_S ? Math.max(0, c.fallen - dt * (FALL_S / RISE_S)) : Math.min(FALL_S, c.fallen + dt);
  const u = c.shape.falls ? (c.fallen / FALL_S) ** 2 : 1;
  poseBones(c, c.shape.falls ? u : armsTo(c, 'ground', dt));
  if (u >= 1) return set(c, 'ground', from.copy(c.shape.p).setY(c.shape.p.y + swing(c.arms)), c.shape.q, 0, dt);
  // Over his heels, and forward as he goes, so that he ends where the medics look for him.
  turn.setFromAxisAngle(Y, Math.PI).slerp(c.shape.q, u);
  heels.set(-HEEL_M, 0, 0);
  const p = from.copy(heels).applyAxisAngle(Y, Math.PI).sub(heels.applyQuaternion(turn))
    .lerp(c.shape.p, u);
  p.y += swing(u);
  set(c, 'ground', p, turn, 0, dt);
  // Out of a walk one foot trails behind the other, and would swing through the ground.
  c.root.updateMatrixWorld(true);
  let low = Infinity;
  for (const x of c.shoes) low = Math.min(low, c.root.worldToLocal(from.copy(x.at).applyMatrix4(x.bone.matrixWorld)).y);
  c.lay.position.y += Math.max(0, swing(u) - SOLE_M - low);
}

/**
 * One frame in the medics' hands. `rig` is the medics' root, posed for this frame; his own unit's root has been put where that one
 * is. His nape goes where the soldier's is. Pulled, his back lies along the soldier's and his legs trail to the ground; on the
 * stretcher he lies on it as he lay on the ground.
 */
export function poseOwnInHands(c: OwnCasualty, hold: 'drag' | 'carry', rig: THREE.Object3D, dt: number): void {
  poseBones(c, c.shape.falls ? 1 : armsTo(c, hold, dt));
  c.fallen = FALL_S;
  const s = c.shape;
  const nape = pointIn(rig, bone(rig, RIG.nape));
  if (hold === 'carry') {
    const bed = pointIn(rig, bone(rig, RIG.litter)).y + BED_OVER_LITTER;
    return set(c, hold, from.set(s.p.x + nape.x - s.nape.x, s.p.y + bed, s.p.z + nape.z - s.nape.z), s.q, 0, dt);
  }
  const hips = pointIn(rig, bone(rig, RIG.hips));
  const trunk = s.nape.distanceTo(s.hips);
  const flatTrunk = Math.atan2(s.nape.y - s.hips.y, s.nape.x - s.hips.x);
  let up: number;
  let bend = 0;
  if (s.thighs.length > 0) {
    up = Math.min(Math.atan2(nape.y - hips.y, nape.x - hips.x), Math.asin(Math.min(1, Math.max(0, nape.y - s.hips.y - SEAT_M) / trunk)));
    const leg = Math.hypot(s.hips.x - s.feet.x, s.hips.y - s.feet.y);
    const flatLeg = Math.atan2(s.hips.y, s.hips.x - s.feet.x);
    const trail = Math.asin(Math.min(1, Math.max(0, (nape.y - trunk * Math.sin(up) - s.boot) / leg)));
    bend = up - flatTrunk - (trail - flatLeg);
  } else {
    const whole = Math.hypot(s.nape.x - s.feet.x, s.nape.y - s.feet.y);
    up = flatTrunk + Math.asin(Math.min(1, (nape.y - s.feet.y) / whole)) - Math.atan2(s.nape.y - s.feet.y, s.nape.x - s.feet.x);
  }
  turn.setFromAxisAngle(Z, up - flatTrunk);
  const q = turn.clone().multiply(s.q);
  const p = s.p.clone().sub(s.nape).applyQuaternion(turn).add(nape);
  set(c, hold, p, q, bend, dt);
}

const swing = (u: number): number => SWING_M * 4 * u * (1 - u);

/** His arms go to his sides as the medics pull him, and back as he is put down; with a cut onto the stretcher and off it. */
function armsTo(c: OwnCasualty, held: OwnHold, dt: number): number {
  const to = held === 'ground' ? 0 : 1;
  const step = held !== c.held && (held === 'carry' || c.held === 'carry') ? 1 : dt / HOLD_EASE_S;
  c.arms += Math.max(-step, Math.min(step, to - c.arms));
  return c.arms;
}

/** Nothing of a change of hold is left to draw: one with a lying clip of his own lies as it says. */
export function atRest(c: OwnCasualty): boolean {
  return c.held === 'ground' && c.ease === null && c.arms === 0;
}

function poseBones(c: OwnCasualty, u: number): void {
  for (const b of c.bones) {
    b.bone.quaternion.copy(b.from).slerp(b.to, u);
    b.bone.position.copy(b.fromP).lerp(b.toP, u);
  }
}

function set(c: OwnCasualty, held: OwnHold, p: THREE.Vector3, q: THREE.Quaternion, bend: number, dt: number): void {
  if (c.held !== held) {
    // Onto the stretcher and off it is a cut, as the soldier's is.
    const eased = held !== 'carry' && c.held !== 'carry';
    c.ease = eased ? { t: 0, p: c.lay.position.clone().sub(p), q: c.lay.quaternion.clone().multiply(q.clone().invert()), bend: c.bend - bend } : null;
    c.held = held;
  }
  let left = 0;
  if (c.ease) {
    c.ease.t += dt;
    const u = Math.min(1, c.ease.t / HOLD_EASE_S);
    left = 1 - u * u * (3 - 2 * u);
  }
  c.lay.position.copy(p);
  c.lay.quaternion.copy(q);
  c.bend = bend;
  if (c.ease && left > 0) {
    c.lay.position.addScaledVector(c.ease.p, left);
    c.lay.quaternion.premultiply(new THREE.Quaternion().slerp(c.ease.q, left));
    c.bend += c.ease.bend * left;
  } else c.ease = null;
  if (c.bend === 0) return;
  const over = new THREE.Quaternion().setFromAxisAngle(Z, -c.bend);
  const base = c.lay.parent!;
  for (const t of c.thighs) turnInRoot(base, t, over);
}
