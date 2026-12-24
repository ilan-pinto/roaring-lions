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

export interface DrawnPose {
  readonly bones: readonly THREE.Bone[];
  readonly p: readonly THREE.Vector3[];
  readonly q: readonly THREE.Quaternion[];
  readonly s: readonly THREE.Vector3[];
}

export function takeDrawnPose(root: THREE.Object3D): DrawnPose {
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
  });
  return { bones, p: bones.map((b) => b.position.clone()), q: bones.map((b) => b.quaternion.clone()), s: bones.map((b) => b.scale.clone()) };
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
 *  body is shown, and one half grown is no body. */
export function blendFromDrawn(pose: DrawnPose, w: number): void {
  if (w >= 1) return;
  const t = Math.max(0, w);
  const to = new THREE.Quaternion();
  pose.bones.forEach((b, i) => {
    b.position.lerpVectors(pose.p[i], b.position, t);
    b.quaternion.slerpQuaternions(pose.q[i], to.copy(b.quaternion), t);
  });
}
