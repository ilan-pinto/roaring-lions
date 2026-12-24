/**
 * GH-3158: a fallen man pulled to the medics' hands. The sim takes him aboard from up to 2 tiles away (6 m), so for the first
 * `HAUL_S` after it he is drawn lying, sliding from where he lay to where the medics are, with a line from each man's hand to
 * his shoulders, instead of being hidden at once.
 *
 * It starts when he goes ABOARD and runs its whole length whatever the medic does next: a medic already standing where he
 * means to go drags for one tick, and that is the longest jump of all. Presentation only, on the sim clock; the sim is read
 * and never written.
 */
import * as THREE from 'three';
import { hexToLinear } from '../terrain/shared';
import { beamPxToWorld } from './beam-look';
import { MESH_UNITS_PER_TILE } from './mesh-anim';
import { HULL_RENDER_ORDER } from './render-order';

/** How long the pull takes, seconds of sim time. */
export const HAUL_S = 0.5;

/** The bone that carries the casualty in a medic team's own GLB ends in this. */
export const CASUALTY_BONE_SUFFIX = '_casualty';

/** Where the two near hands are in the medic team's frame in `drag`, and the shoulders they pull on a man lying in
 *  `idleWounded`, metres (x forward, y up, z right). `mesh_rescue.test.ts` measures both off the GLBs. */
export const HAUL_HANDS = [[0.32, 0.55, 0.12], [0.32, 0.55, -0.12]] as const;
export const HAUL_SHOULDERS = [[0.52, 0.17, 0.18], [0.52, 0.17, -0.18]] as const;

/** The medics' own dark webbing; it reads on sand and on grass. */
export const HAUL_LINE_KEY = 'gunmetal.3';
const LINE_M = 0.025;
const LINE_MIN_PX = 1.4;

interface Haul {
  readonly medic: number;
  readonly x: number;
  readonly y: number;
  readonly yaw: number;
  readonly startMs: number;
}

/** Where a hauled man is drawn this frame. */
export interface HaulPose {
  readonly medic: number;
  readonly x: number;
  readonly y: number;
  readonly yaw: number;
}

/** Slow off the ground and slow into the hands. */
function ease(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Every haul in progress, by the wounded man's entity id. */
export class Hauls {
  durationS = HAUL_S;
  private readonly live = new Map<number, Haul>();

  /** He went aboard `medic` this tick, from (x, y) at `yaw`. `startMs` is the presentation time he still lay there. */
  begin(id: number, medic: number, x: number, y: number, yaw: number, startMs: number): void {
    this.live.set(id, { medic, x, y, yaw, startMs });
  }

  /** Where he is drawn at `nowMs`, on his way to (toX, toY) at `toYaw`, his place in the sim; null when no haul is on. */
  pose(id: number, nowMs: number, toX: number, toY: number, toYaw: number): HaulPose | null {
    const h = this.live.get(id);
    if (h === undefined) return null;
    const t = (nowMs - h.startMs) / (this.durationS * 1000);
    if (t >= 1) {
      this.live.delete(id);
      return null;
    }
    const s = ease(Math.max(0, t));
    const turn = Math.atan2(Math.sin(toYaw - h.yaw), Math.cos(toYaw - h.yaw));
    return { medic: h.medic, x: h.x + (toX - h.x) * s, y: h.y + (toY - h.y) * s, yaw: h.yaw + turn * s };
  }

  /** `medic` is pulling a man in now: her own rig must not draw him in her hands as well. */
  pulledBy(medic: number, nowMs: number): boolean {
    for (const h of this.live.values()) if (h.medic === medic && nowMs - h.startMs < this.durationS * 1000) return true;
    return false;
  }

  drop(id: number): void {
    this.live.delete(id);
  }
}

/** Hides the casualty in a medic team's own rig, and puts him back. The mixer writes a bone only when its clip's value
 *  changed (`putBackClean`), so what it left is kept and restored before it runs again. */
export class CasualtyHide {
  private readonly bone: THREE.Object3D | null;
  private readonly kept = new THREE.Vector3();
  private hidden = false;

  constructor(root: THREE.Object3D) {
    let found: THREE.Object3D | null = null;
    root.traverse((o) => {
      if (o.name.endsWith(CASUALTY_BONE_SUFFIX)) found = o;
    });
    this.bone = found;
  }

  /** Before the mixer. */
  restore(): void {
    if (this.hidden && this.bone) this.bone.scale.copy(this.kept);
    this.hidden = false;
  }

  /** After it. */
  hide(): void {
    if (!this.bone) return;
    this.kept.copy(this.bone.scale);
    this.bone.scale.setScalar(0);
    this.hidden = true;
  }
}

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpD = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpS = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
const ALONG = new THREE.Vector3(1, 0, 0);

/** The lines from the medics' hands to the men they are pulling in: one instanced mesh, one draw call while a haul is on and
 *  none otherwise. */
export class HaulLines {
  readonly mesh: THREE.InstancedMesh;
  private readonly geometry = new THREE.BoxGeometry(1, 1, 1);
  private readonly material: THREE.MeshStandardMaterial;
  private n = 0;

  constructor(scene: THREE.Scene, colorHex: string, private readonly capacity = 16) {
    const [r, g, b] = hexToLinear(colorHex);
    this.material = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
    this.material.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.name = 'haul-lines';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = HULL_RENDER_ORDER;
    this.mesh.count = 0;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  begin(): void {
    this.n = 0;
  }

  /** Both lines between a medic team and the man they pull; the two roots are where each is drawn this frame. */
  add(medic: THREE.Object3D, man: THREE.Object3D, zoom: number): void {
    medic.updateMatrix();
    man.updateMatrix();
    const w = Math.max(LINE_M / MESH_UNITS_PER_TILE, beamPxToWorld(LINE_MIN_PX, zoom));
    // Each hand to the shoulder on its own side: he may still lie the other way round, and the lines must not cross.
    const side = Math.cos(medic.rotation.y - man.rotation.y) >= 0 ? 1 : -1;
    for (let k = 0; k < 2 && this.n < this.capacity; k++) {
      const s = HAUL_SHOULDERS[side > 0 ? k : 1 - k];
      tmpA.fromArray(HAUL_HANDS[k]).applyMatrix4(medic.matrix);
      tmpB.fromArray(s).applyMatrix4(man.matrix);
      tmpD.subVectors(tmpB, tmpA);
      const len = tmpD.length();
      if (len < 1e-4) continue;
      tmpQ.setFromUnitVectors(ALONG, tmpD.divideScalar(len));
      tmpM.compose(tmpA.add(tmpB).multiplyScalar(0.5), tmpQ, tmpS.set(len, w, w));
      this.mesh.setMatrixAt(this.n++, tmpM);
    }
  }

  finish(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
