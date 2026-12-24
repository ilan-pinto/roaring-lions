// How a killed machine goes down (GH-3175): the Recon Robot and the Armed Motorcycle.
//
// A man topples over his own feet (`mesh-death.ts`). A machine does not. The robot's legs give way and it drops onto its
// belly; the motorcycle goes over onto its side and its two riders come off it. Tipped a quarter turn like a man, the robot
// ended a third under the ground, and both jumped at the cut to the wreck (0.51 m and 1.08 m), because each wreck is
// authored about the spot the unit stood on.
//
// So the fall is worked back from the wreck. The tools that made these files posed each wreck from the SAME parts as the
// living model: `import_meshy_dog.py` folds the legs and rolls the body, `import_meshy_moto_rpg.py` tips the bike and lays
// two bodies beside it. The table below states those poses again as motions of the living bones, and the fall moves the
// living model there. It ends in the wreck's own pose, so the cut moves no part of the machine by 2 cm, nor a rider's
// middle (his limbs do change pose there, and the launcher, which the wreck has not, goes).
// `machine-fall.test.ts` holds the table against the shipped files: a wreck authored anew, with the table left alone, is red.
//
// Presentation only: it is stepped by `stepMeshDeath` on the clock every other death runs on, it reads nothing the sim will
// read back, and it is the same at every quality setting (the ragdolls take neither rig: `physics/ragdoll-rig-fit.test.ts`).
import * as THREE from 'three';
import { recordGroundSupport, supportHeight, type GroundSupport } from './ground-support';
import type { MeshUnitEntity } from './mesh-unit';
import { isSilhouette } from './silhouette';

type Triple = readonly [number, number, number];

/** How far a joint ends from its rest pose, nose down, in degrees in the body's own frame (a chain's joints are each stated
 *  on their own, not added up), and the share of the body's fall it moves in: all of it, unless said. */
export interface MachineJoint {
  readonly turn: number;
  readonly during?: readonly [number, number];
}

/** One rigid body of a machine and where it goes. Metres and degrees in the unit's own frame: x ahead, y up, z to its right. */
export interface MachineBody {
  /** The bone that carries it. A body that hangs from another body's bone comes after it. */
  readonly bone: string;
  /** The point of it, in the living rest pose, that `to` places and that `roll` and `pitch` turn it about. */
  readonly about: Triple;
  /** Its middle (the mean of its surface) in the same pose, where that is not `about`. */
  readonly centre?: Triple;
  readonly to: Triple;
  /** Turned onto its right side (top toward +z), and nose down, by this much. Pitched first. */
  readonly roll: number;
  readonly pitch: number;
  /** Joints that give way. A joint that is not named keeps the pose it was killed in. */
  readonly joints?: Readonly<Record<string, MachineJoint>>;
  readonly seconds: number;
  /** It comes off the machine: it turns and moves off at one rate as it drops. Anything else gathers speed in all three. */
  readonly tumbles?: boolean;
}

export interface MachineFall {
  readonly bodies: readonly MachineBody[];
}

/** A leg folded under, and the one thrown forward (`rig.py`, `dog_pose_angles`: `fold` and `out`). The thrown leg swings up
 *  at the hip first and straightens after: both at once stood the robot up on it, 6 cm higher than it had stood. */
const leg = (end: string, side: string, thrown = false): Record<string, MachineJoint> => {
  const shin: MachineJoint = thrown ? { turn: -50.65, during: [0.4, 1] } : { turn: -25.65 };
  return {
    [`dog_${end}_thigh_${side}`]: thrown ? { turn: -129.35, during: [0, 0.7] } : { turn: 45.65 },
    [`dog_${end}_lower_${side}`]: shin,
    [`dog_${end}_foot_${side}`]: shin,
  };
};

/**
 * By unit type, as the wreck in its file was posed. The poses are the files' own. The times are OUR OWN CHOICE, with no
 * source behind them, set beside worked figures. A thing let go drops 0.25 m (the robot's centre) in 0.23 s and 0.80 m (a
 * rider's) in 0.40 s, and no body here may beat that; legs that fold under a load, and a man coming off a seat, are slower.
 * (The robot's thrown leg does beat it, as if its hip were still driven: the wreck has it out ahead.) A motorcycle let go 5
 * degrees off upright, its centre 0.58 m up, is over in a little under a second; 0.8 s is what one already leaning 8 or 9
 * degrees takes, or one shoved at about 30 degrees a second, and that the hit does this is our assumption.
 */
export const MACHINE_FALLS: Readonly<Record<string, MachineFall>> = {
  ugv_recon_dog: {
    bodies: [
      {
        bone: 'dog_root',
        about: [0, 0.612, 0],
        to: [0, 0.3, 0],
        roll: 20,
        pitch: 0,
        joints: {
          dog_head: { turn: 0 },
          ...leg('fore', 'L'),
          ...leg('hind', 'L'),
          ...leg('hind', 'R'),
          ...leg('fore', 'R', true),
        },
        seconds: 0.4,
      },
    ],
  },
  moto_rpg: {
    bodies: [
      {
        bone: 'm_root',
        about: [0, 0, 0],
        centre: [-0.044, 0.583, 0],
        to: [0, 0.397, 0],
        roll: 80,
        pitch: 0,
        joints: { m_wheel0: { turn: 0 }, m_wheel1: { turn: 0 } },
        seconds: 0.8,
      },
      {
        bone: 'rid_seat',
        about: [0.031, 1.055, -0.004],
        to: [0.356, 0.264, 0.362],
        roll: 5,
        pitch: 120,
        seconds: 0.6,
        tumbles: true,
      },
      {
        bone: 'pas_seat',
        about: [-0.271, 1.057, -0.002],
        to: [-0.265, 0.252, -0.518],
        roll: 0,
        pitch: 110,
        seconds: 0.6,
        tumbles: true,
      },
      // The passenger's launcher. The wreck has none, so it goes where he falls on it: a tenth of it shows, on average over the
      // headings the game is seen from (three tenths at the worst), and that is what goes at the cut.
      {
        bone: 'm_launcher',
        about: [-0.39, 1.326, 0.173],
        to: [-0.15, 0.07, -0.4],
        roll: 90,
        pitch: -29,
        seconds: 0.6,
        tumbles: true,
      },
    ],
  },
};

/** One body on its way: where it was at the kill, where its wreck lies, and its skin's lowest points. */
interface FallingBody {
  readonly bone: THREE.Bone;
  readonly seconds: number;
  /** `about` in the bone's own space: the point that is led from `from` to `to`, in the unit's frame. */
  readonly point: THREE.Vector3;
  readonly from: THREE.Vector3;
  readonly to: THREE.Vector3;
  readonly fromTurn: THREE.Quaternion;
  readonly toTurn: THREE.Quaternion;
  readonly tumbles: boolean;
  readonly joints: readonly {
    readonly bone: THREE.Bone;
    readonly from: THREE.Quaternion;
    readonly to: THREE.Quaternion;
    /** Where it hangs in its parent: a wheel goes back to its rest from wherever its spring had it. */
    readonly fromAt: THREE.Vector3;
    readonly toAt: THREE.Vector3;
    readonly during: readonly [number, number];
  }[];
  readonly skin: readonly {
    readonly mesh: THREE.SkinnedMesh;
    readonly support: GroundSupport;
    readonly vertices: readonly number[];
  }[];
  /** From `point` to its middle, in the bone's own space, and how high the middle is as its wreck lies. */
  readonly middle: THREE.Vector3;
  readonly floor: number;
  /** And how high it was at the kill. */
  readonly ceiling: number;
  /** Its lowest point over the ground (under it, if negative), in metres: at the kill, and as its wreck lies. */
  readonly stood: number;
  readonly rests: number;
}

export interface MachineFallState {
  readonly bodies: readonly FallingBody[];
  /** The longest of its bodies' falls. */
  readonly seconds: number;
  /** The fall has been drawn at rest: the next step cuts to the wreck (`stepMeshDeath`). */
  landed: boolean;
}

const AHEAD = new THREE.Vector3(1, 0, 0);
const RIGHT = new THREE.Vector3(0, 0, 1);
const ONE = new THREE.Vector3(1, 1, 1);
const DEG = Math.PI / 180;
/** How far over where it was a middle may come, in metres. Our own choice: more lifts a robot shot in mid-stride higher
 *  before it drops, less puts the foot of its thrown leg deeper (`applyMachineFall`). */
const RISE = 0.01;

const noseDown = (deg: number): THREE.Quaternion => new THREE.Quaternion().setFromAxisAngle(RIGHT, -deg * DEG);

/** How far along the fall is at `t`, 0 to 1: a thing that drops gathers speed. */
const fallen = (t: number, seconds: number): number => Math.min(1, Math.max(0, t / seconds)) ** 2;

/** `skin`'s lowest point over the ground, in metres, as it is posed now; `Infinity` with no skin. The caller has updated the
 *  world matrices. */
function lowestOf(entity: MeshUnitEntity, skin: FallingBody['skin']): number {
  let low = Infinity;
  for (const { mesh, support, vertices } of skin) for (const k of vertices) low = Math.min(low, supportHeight(mesh, support, k));
  return (low - entity.root.position.y) / entity.root.scale.y;
}

/**
 * Reads what `applyMachineFall` needs, at the kill. Null for a unit that is no machine, and, with an error, for a file that
 * does not carry the bones its fall names: that one tips as a man does, and is not left standing.
 */
export function beginMachineFall(entity: MeshUnitEntity): MachineFallState | null {
  const fall = Object.hasOwn(MACHINE_FALLS, entity.typeId) ? MACHINE_FALLS[entity.typeId] : undefined;
  if (!fall) return null;
  entity.root.updateMatrixWorld(true);
  const toUnit = entity.root.matrixWorld.clone().invert();
  const meshes: THREE.SkinnedMesh[] = [];
  const bones = new Map<string, THREE.Bone>();
  /** A bone's rest pose in the unit's frame: the skeleton keeps its inverse, whatever clip has moved the bone since. */
  const rests = new Map<THREE.Object3D, { at: THREE.Vector3; turn: THREE.Quaternion }>();
  entity.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.visible || isSilhouette(mesh)) return;
    meshes.push(mesh);
    mesh.skeleton.bones.forEach((bone, i) => {
      if (rests.has(bone)) return;
      const at = new THREE.Vector3();
      const turn = new THREE.Quaternion();
      mesh.skeleton.boneInverses[i].clone().invert().decompose(at, turn, new THREE.Vector3());
      rests.set(bone, { at, turn });
      bones.set(bone.name, bone);
    });
  });
  const missing = new Set<string>();
  const find = (name: string): { bone: THREE.Bone; at: THREE.Vector3; turn: THREE.Quaternion } | null => {
    const bone = bones.get(name);
    const rest = bone && rests.get(bone);
    if (bone && rest) return { bone, ...rest };
    missing.add(name);
    return null;
  };

  const bodies: FallingBody[] = [];
  const bodyOf = new Map<THREE.Object3D, number>();
  for (const spec of fall.bodies) {
    const root = find(spec.bone);
    const jointAt = Object.entries(spec.joints ?? {}).map(([name, joint]) => ({ found: find(name), joint }));
    if (!root) continue;
    const stands = toUnit.clone().multiply(root.bone.matrixWorld);
    const fromTurn = new THREE.Quaternion().setFromRotationMatrix(stands);
    const point = new THREE.Vector3(...spec.about).sub(root.at).applyQuaternion(root.turn.clone().invert());
    const toTurn = new THREE.Quaternion()
      .setFromAxisAngle(AHEAD, spec.roll * DEG)
      .multiply(noseDown(spec.pitch))
      .multiply(root.turn);
    const from = point.clone().applyMatrix4(stands);
    const middle = new THREE.Vector3(...(spec.centre ?? spec.about))
      .sub(new THREE.Vector3(...spec.about))
      .applyQuaternion(root.turn.clone().invert());
    const middleUp = (turn: THREE.Quaternion): number => middle.clone().applyQuaternion(turn).y;
    const ceiling = middleUp(fromTurn) + from.y;
    // Each joint's end, in its parent's own space. A parent that gives way too is taken where IT ends.
    const ends = new Map<THREE.Object3D, THREE.Quaternion>([[root.bone, root.turn]]);
    for (const { found, joint } of jointAt) if (found) ends.set(found.bone, noseDown(joint.turn).multiply(found.turn));
    const joints: FallingBody['joints'][number][] = [];
    for (const { found, joint } of jointAt) {
      if (!found) continue;
      const parent = found.bone.parent && ends.get(found.bone.parent);
      const end = ends.get(found.bone);
      const above = found.bone.parent && rests.get(found.bone.parent);
      if (!parent || !end || !above) {
        missing.add(`${found.bone.name}'s parent`);
        continue;
      }
      const hung = found.at.clone().sub(above.at).applyQuaternion(above.turn.clone().invert());
      joints.push({
        bone: found.bone,
        from: found.bone.quaternion.clone(),
        to: parent.clone().invert().multiply(end),
        fromAt: found.bone.position.clone(),
        toAt: hung,
        during: joint.during ?? [0, 1],
      });
    }
    const index = bodies.length;
    root.bone.traverse((o) => bodyOf.set(o, index));
    bodies.push({
      bone: root.bone,
      seconds: spec.seconds,
      point,
      middle,
      floor: Math.min(ceiling, middleUp(toTurn) + spec.to[1]),
      ceiling,
      from,
      to: new THREE.Vector3(...spec.to),
      fromTurn,
      toTurn,
      joints,
      tumbles: spec.tumbles ?? false,
      skin: [],
      stood: Infinity,
      rests: Infinity,
    });
  }
  if (missing.size > 0) {
    console.error(`machine-fall: ${entity.typeId} has no ${[...missing].join(', ')}: it tips as a man does`);
    return null;
  }
  const skinned = bodies.map((body, index) => {
    const skin = meshes.flatMap((mesh) => {
      const support = recordGroundSupport(mesh);
      if (!support) return [];
      const vertices: number[] = [];
      for (let k = 0; k < support.count; k++)
        if (bodyOf.get(mesh.skeleton.bones[support.heaviest[k]]) === index) vertices.push(k);
      return vertices.length > 0 ? [{ mesh, support, vertices }] : [];
    });
    return { ...body, skin, stood: lowestOf(entity, skin) };
  });
  // Posed once as the wreck lies, read, and put back: nothing is drawn in between.
  const seconds = Math.max(...skinned.map((b) => b.seconds));
  for (const body of skinned) pose(entity, body, seconds, 0);
  entity.root.updateMatrixWorld(true);
  const resting = skinned.map((body) => ({ ...body, rests: lowestOf(entity, body.skin) }));
  for (const body of resting) pose(entity, body, 0, 0);
  entity.root.updateMatrixWorld(true);
  return { bodies: resting, seconds, landed: false };
}

const _pose = new THREE.Matrix4();
const _local = new THREE.Matrix4();
const _at = new THREE.Vector3();
const _arm = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _scale = new THREE.Vector3();

/** Writes `_turn`: how `body` is turned when it is `p` of the way down. */
const turnAt = (body: FallingBody, p: number): THREE.Quaternion =>
  _turn.slerpQuaternions(body.fromTurn, body.toTurn, body.tumbles ? Math.sqrt(p) : p);

/** Poses `body` as it is `t` seconds into its fall, `lift` metres higher than its path has it. */
function pose(entity: MeshUnitEntity, body: FallingBody, t: number, lift: number): void {
  const p = fallen(t, body.seconds);
  turnAt(body, p);
  // What comes off is thrown: along the ground it goes at one speed, and only its drop gathers.
  const along = body.tumbles ? Math.sqrt(p) : p;
  _at.lerpVectors(body.from, body.to, along).setY(body.from.y + (body.to.y - body.from.y) * p);
  _at.sub(_arm.copy(body.point).applyQuaternion(_turn));
  _at.y += lift;
  // Written into its parent's space: a rider's is the bike, wherever that has got to.
  const parent = body.bone.parent ?? entity.root;
  parent.updateWorldMatrix(true, false);
  _local
    .copy(parent.matrixWorld)
    .invert()
    .multiply(entity.root.matrixWorld)
    .multiply(_pose.compose(_at, _turn, ONE));
  _local.decompose(body.bone.position, body.bone.quaternion, _scale);
  for (const j of body.joints) {
    const [start, end] = j.during;
    const turned = Math.min(1, Math.max(0, (p - start) / (end - start)));
    j.bone.quaternion.slerpQuaternions(j.from, j.to, turned);
    j.bone.position.lerpVectors(j.fromAt, j.toAt, turned);
  }
}

/**
 * Poses the machine `t` seconds into its fall. Every body goes from where it was at the kill to where its wreck lies, and is
 * carried straight up or down off that path by two rules. Its lowest point stays between the ground and where that point
 * was at the kill, the band closing on where it lies: the robot comes down as its legs fold, and the bike goes over on
 * the ground and not through it. And its middle, which outranks that, rises no more than a centimetre (`RISE`) and never dips under
 * where it will rest: by the first rule alone a robot shot in mid-trot stood up 2.5 cm on its folding legs first, and the bike sank onto
 * its flank and was then levered 9 cm up on its bars. The price: where a robot is caught at full stride, the foot of the leg it
 * throws forward goes up to 10 cm under the ground for a tenth of a second on its way.
 */
export function applyMachineFall(entity: MeshUnitEntity, state: MachineFallState, t: number): void {
  for (const body of state.bodies) pose(entity, body, t, 0);
  entity.root.updateMatrixWorld(true);
  // All read before any is moved: a rider hangs from the bike, and is put back where he was after it is carried.
  const lifts = state.bodies.map((body) => {
    const low = lowestOf(entity, body.skin);
    if (low === Infinity) return 0;
    const p = fallen(t, body.seconds);
    const edge = body.stood + (body.rests - body.stood) * p;
    const lift = Math.min(Math.max(low, Math.min(0, edge)), Math.max(0, edge)) - low;
    turnAt(body, p);
    const middle = body.from.y + (body.to.y - body.from.y) * p + _arm.copy(body.middle).applyQuaternion(_turn).y;
    return Math.min(Math.max(lift, body.floor - middle), body.ceiling + RISE - middle);
  });
  state.bodies.forEach((body, i) => pose(entity, body, t, lifts[i]));
}
