/**
 * GH-3170: every bone of a figure as it is now, so that a death can start from the pose the man was last DRAWN in.
 *
 * Stopping a clip puts every bone it drove back in the pose the file was built in, and that is a man on his feet. The death stops
 * the clips of each man of a squad before anything else, so a kneeling squad stood up at the kill and then fell.
 *
 * `physics/ragdoll-rig.ts` holds a pose for the ragdolls (`ScreenPose`) in the same way. Nothing here may use it: that folder is
 * reached only through `ThreeRenderer.ts` (GH-1223), and `low` never loads what is behind it.
 */
import * as THREE from 'three';
import { ARM, HELD } from './go-slack';

export interface DrawnPose {
  readonly bones: readonly THREE.Bone[];
  readonly p: readonly THREE.Vector3[];
  readonly q: readonly THREE.Quaternion[];
  readonly s: readonly THREE.Vector3[];
  /** `blendFromDrawn`: which way round each bone was going when last blended. */
  readonly round?: (THREE.Quaternion | undefined)[];
}

export function takeDrawnPose(root: THREE.Object3D): DrawnPose {
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
  });
  return { bones, p: bones.map((b) => b.position.clone()), q: bones.map((b) => b.quaternion.clone()), s: bones.map((b) => b.scale.clone()), round: [] };
}

/** Reads the bones again into the same pose. */
export function retakeDrawnPose(pose: DrawnPose): void {
  pose.bones.forEach((b, i) => {
    pose.p[i].copy(b.position);
    pose.q[i].copy(b.quaternion);
    pose.s[i].copy(b.scale);
  });
}

export function putDrawnPose(pose: DrawnPose): void {
  pose.bones.forEach((b, i) => {
    b.position.copy(pose.p[i]);
    b.quaternion.copy(pose.q[i]);
    b.scale.copy(pose.s[i]);
  });
}

/** Moves every bone from where it is back towards `pose`: 0 is the pose, 1 is where the bone is. Not the scales: they say which
 *  body is shown, and one half grown is no body.
 *
 *  `arms` is how far his arms are: they are light, and thrown over with the rest of him a hand flicked 0.27 m in a frame. `gun` is how far
 *  what he held is: turned right round in the time his arms take, the end of a rifle went 0.63 m in a frame.
 *
 *  A bone goes on the way round it set out. The clip it goes to is moving, and where that passes half a turn from the drawn pose the
 *  shorter way is the other one: a grenadier's hand went 0.55 m in one frame, over to the far side of him. */
export function blendFromDrawn(pose: DrawnPose, w: number, arms: number = w, gun: number = arms): void {
  if (w >= 1 && gun >= 1) return;
  const to = new THREE.Quaternion();
  pose.bones.forEach((b, i) => {
    const t = Math.max(0, HELD.test(b.name) ? gun : ARM.test(b.name) ? arms : w);
    if (t >= 1) return;
    b.position.lerpVectors(pose.p[i], b.position, t);
    to.copy(b.quaternion);
    const last = pose.round?.[i];
    if (to.dot(last ?? pose.q[i]) < 0) to.set(-to.x, -to.y, -to.z, -to.w);
    if (pose.round) (pose.round[i] ??= new THREE.Quaternion()).copy(to);
    // `slerpQuaternions` turns back to the shorter way: this does not.
    const from = pose.q[i];
    const half = Math.acos(Math.min(1, Math.max(-1, from.dot(to))));
    const sin = Math.sin(half);
    const [a, c] = sin < 1e-4 ? [1 - t, t] : [Math.sin((1 - t) * half) / sin, Math.sin(t * half) / sin];
    b.quaternion.set(a * from.x + c * to.x, a * from.y + c * to.y, a * from.z + c * to.z, a * from.w + c * to.w).normalize();
  });
}
