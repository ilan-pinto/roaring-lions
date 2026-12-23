/**
 * GH-2960: how a team's ragdolls COME TO REST, in numbers: the pure half of `ragdoll-settle.test.ts` (it lives here because of the
 * physics fence, as `ragdoll-bench-lib.ts` does; nothing in the renderer imports it).
 *
 * One death is settled on a flat patch and read off the SHIPPED vertices, skinned to the settled bones: how high the man still
 * stands, how far his trunk is from lying, and how deep his body, worn gear, weapon and aerial lie under the ground.
 */
import * as THREE from 'three';
import { instantiateMeshUnit, type MeshUnitTemplate } from '../units/mesh-unit';
import { applyMeshClip } from '../units/mesh-clip';
import { concealFigures } from '../units/squad-rig';
import { deathPickFor } from '../units/death-posture';
import { MS_PER_TICK } from '../decal-maths';
import { METRES_PER_TILE as METRES } from '../units/squad-motion';
import type { Rapier } from './rapier';
import { HANDOFF_MS, buildFigures, drawnFigureRoots, groundPatch, holdStanding, writePose } from './ragdoll-rig';
import { MAX_STEPS, POSE_STRIDE, RagdollIncident } from './ragdoll-world';

/** What a GLB mesh is, by its name in the file: the man, what he wears, or what he carries. */
export type PartKind = 'body' | 'worn' | 'weapon' | 'aerial';
const KIND: Readonly<Record<string, PartKind>> = {
  boot: 'body', face: 'body', uniform: 'body', keffiyeh: 'body',
  kit_uniform: 'worn', webbing: 'worn', charge: 'worn',
  weapon: 'weapon', kit_weapon: 'weapon', sling: 'weapon', launcher: 'weapon',
};
export function partKind(mesh: string): PartKind {
  return KIND[mesh] ?? 'body';
}

export interface SettledFigure {
  readonly name: string;
  /** The trunk (pelvis to neck) above the horizontal, degrees: 0 lies flat, 90 sits or stands upright. */
  readonly trunkDeg: number;
  /** The body's highest vertex, and the lowest of the body, the worn gear and the weapon (null: he has none), millimetres. */
  readonly topMm: number;
  readonly bodyMm: number;
  readonly wornMm: number | null;
  readonly weaponMm: number | null;
  /** A radio's whip or a tool lashed to the trunk: thin, no shape of its own in the physics. */
  readonly aerialMm: number | null;
  /** The highest point of the weapon, and of what is worn or lashed on (null: none), millimetres: a rifle lying down is low. */
  readonly weaponTopMm: number | null;
  readonly kitTopMm: number | null;
  /** How far the pelvis came to rest from where it was at the handoff, metres. */
  readonly slidM: number;
}

export interface Settled {
  readonly figures: readonly SettledFigure[];
  readonly steps: number;
  /** Every body went quiet, rather than running out of steps. */
  readonly quiet: boolean;
  /** The bones left standing where the crew set them up; they are in no figure's reading. */
  readonly standing: readonly string[];
}

export interface Death {
  readonly entityId: number;
  /** What he was doing: `kneel` is a crew down at the weapon it has set up. */
  readonly clip: 'idle' | 'move' | 'kneel';
  /** The killer's bearing, radians, and the push (absent: the default). */
  readonly bearing: number;
  /** How many men are left in the squad (absent: all of them). */
  readonly left?: number;
  readonly push?: { readonly horizontalMS: number; readonly upMS: number };
}

const DEATH_TICK = 40;

export function settle(R: Rapier, t: MeshUnitTemplate, typeId: string, raw: THREE.Object3D, d: Death): Settled {
  const e = instantiateMeshUnit(t, typeId);
  applyMeshClip(e, d.clip, { cut: true });
  e.mixer.update(0.2);
  if (d.left !== undefined && e.squad) concealFigures(e.squad, d.left);
  const at = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
  const { figures, driver } = buildFigures(e, t, at, {
    entityId: d.entityId, deathTick: DEATH_TICK, away: [Math.cos(d.bearing), Math.sin(d.bearing)], push: d.push,
    // The game's own pick (GH-3095): a crew killed on its feet dies `carried`, one down at its weapon `deployed`.
    pick: deathPickFor(d.entityId, new Set(e.actions.keys()), t.deathByPosture, d.clip === 'kneel' ? 1 : 0),
  });
  const pelvis = (r: THREE.Bone): THREE.Vector3 => find(r, 'pelvis').getWorldPosition(new THREE.Vector3()).multiplyScalar(METRES);
  const men = drawnFigureRoots(e.root).filter((r) => has(r, 'pelvis') && has(r, 'neck'));
  const start = men.map(pelvis);
  const t0 = DEATH_TICK * MS_PER_TICK + HANDOFF_MS;
  const inc = new RagdollIncident(R, { t0Ms: t0, figures, ground: groundPatch(at.x, at.z, () => 0), boxes: [] });
  inc.advanceTo(t0 + 5_000);
  writePose(driver, inc.poseAt(t0 + 5_000, new Float64Array(inc.bodyCount * POSE_STRIDE)));
  holdStanding(driver, e.root, 1);
  e.root.updateMatrixWorld(true);
  const reach = extents(e.root, raw, new Set(driver.held.map((h) => h.bone.name)));
  return {
    steps: inc.steps,
    quiet: inc.steps < MAX_STEPS,
    standing: driver.held.map((h) => h.bone.name),
    figures: men.map((r, i) => {
      const p = pelvis(r);
      const n = find(r, 'neck').getWorldPosition(new THREE.Vector3()).multiplyScalar(METRES);
      const x = reach.get(r.name)!;
      const mm = (v: number): number | null => (Number.isFinite(v) ? v * 1000 : null);
      return {
        name: r.name,
        trunkDeg: (Math.asin((n.y - p.y) / n.distanceTo(p)) * 180) / Math.PI,
        topMm: x.top * 1000,
        bodyMm: x.low.body * 1000,
        wornMm: mm(x.low.worn),
        weaponMm: mm(x.low.weapon),
        aerialMm: mm(x.low.aerial),
        weaponTopMm: mm(x.high.weapon),
        kitTopMm: mm(Math.max(x.high.worn, x.high.aerial)),
        slidM: Math.hypot(p.x - start[i].x, p.z - start[i].z),
      };
    }),
  };
}

const has = (r: THREE.Object3D, part: string): boolean => find(r, part) !== undefined;
function find(r: THREE.Object3D, part: string): THREE.Bone {
  let hit: THREE.Bone | undefined;
  r.traverse((o) => {
    if (hit === undefined && o.name.endsWith(`_${part}`)) hit = o as THREE.Bone;
  });
  return hit!;
}

interface Reach {
  top: number;
  readonly low: Record<PartKind, number>;
  readonly high: Record<PartKind, number>;
}

/**
 * Per figure root: the highest body vertex and the lowest of each kind, metres, from the GLB's own meshes on the settled bones. `held`:
 * the bones no ragdoll moves. A launcher still standing on its legs is nobody's weapon at rest, so it is not read.
 */
function extents(root: THREE.Object3D, raw: THREE.Object3D, held: ReadonlySet<string>): Map<string, Reach> {
  const settledBones = new Map<string, THREE.Object3D>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) settledBones.set(o.name, o);
  });
  const rootOf = (b: THREE.Object3D): string => {
    let o = b;
    while ((o.parent as THREE.Bone | null)?.isBone) o = o.parent!;
    return o.name;
  };
  const out = new Map<string, Reach>();
  const v = new THREE.Vector3();
  const acc = new THREE.Vector3();
  raw.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const kind = partKind(mesh.name);
    const bones = mesh.skeleton.bones.map((b) => settledBones.get(b.name)!);
    const mats = bones.map((b, j) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, mesh.skeleton.boneInverses[j]).multiply(mesh.bindMatrix));
    const names = bones.map(rootOf);
    // `kit_weapon` holds every dark kit part: on a leaf it is the weapon's or the head's, on a body bone it is lashed to the man.
    const lashed = bones.map((b) => b.children.some((c) => (c as THREE.Bone).isBone));
    const onHead = bones.map((b) => b.name.endsWith('_head'));
    // The determinant, not the decomposed scale: three's `decompose` answers scale 1 for a collapsed matrix, and a part a clip
    // hides (a mortar's tube, a round) then counted as a point at its bone, a metre up.
    const stands = (b: THREE.Object3D | null): boolean => b !== null && (held.has(b.name) || stands(b.parent));
    const shown = bones.map((b) => Math.abs(b.matrixWorld.determinant()) > 1e-12 && !stands(b));
    const { position: P, skinIndex: J, skinWeight: W } = mesh.geometry.attributes;
    for (let i = 0; i < P.count; i++) {
      acc.set(0, 0, 0);
      let main = 0;
      for (let k = 1; k < 4; k++) if (W.getComponent(i, k) > W.getComponent(i, main)) main = k;
      const joint = J.getComponent(i, main);
      if (!shown[joint]) continue;
      for (let k = 0; k < 4; k++) {
        const w = W.getComponent(i, k);
        if (w > 0) acc.addScaledVector(v.fromBufferAttribute(P, i).applyMatrix4(mats[J.getComponent(i, k)]), w);
      }
      const y = acc.y * METRES;
      const part: PartKind = mesh.name !== 'kit_weapon' ? kind : lashed[joint] ? 'aerial' : onHead[joint] ? 'worn' : 'weapon';
      let r = out.get(names[joint]);
      if (r === undefined) out.set(names[joint], (r = {
        top: -Infinity,
        low: { body: Infinity, worn: Infinity, weapon: Infinity, aerial: Infinity },
        high: { body: -Infinity, worn: -Infinity, weapon: -Infinity, aerial: -Infinity },
      }));
      if (kind === 'body' && y > r.top) r.top = y;
      if (y < r.low[part]) r.low[part] = y;
      if (y > r.high[part]) r.high[part] = y;
    }
  });
  return out;
}
