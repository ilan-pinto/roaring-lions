/**
 * GH-2068 (Performance C4): the distance LOD of figures and vehicles, by ZOOM band.
 *
 * The camera is orthographic, so a unit's size on screen is the same for all of them and depends on `camera.zoom` alone: the LOD is a
 * flag of the FRAME, like `lod1Active` for the buildings, never a per-unit distance. Below `UNIT_LOD_BELOW_ZOOM` (held to
 * `UNIT_LOD_BELOW_ZOOM + UNIT_LOD_HYSTERESIS` on the way back) a living unit stops drawing the role meshes that cover a pixel or two:
 *
 *  - an INFANTRY team (one skinned mesh a role, 4 to 9 of them) drops `INFANTRY_LOD_HIDDEN_ROLES`: the parts a figure draws at 3 px or
 *    less at that zoom. Each is three draw calls a team (the sun's depth pass, the AO normal pre-pass, the colour pass);
 *  - a VEHICLE (rigid parts, one mesh each) drops a part whose own bounding box is under `VEHICLE_LOD_MIN_PX` on screen at the frame's
 *    zoom, a kit part (`kit_*`, the graft's accessories) judged by the same test: a slat cage or an aerial that shapes the outline stays.
 *
 * It is NOT a mesh swap. No GLB is re-exported and no new geometry exists: a part is hidden (`mesh.visible = false`), which takes it out
 * of all three passes at once. The occlusion silhouette is one merged mesh per entity and keeps the unit's whole outline. Above the
 * band every part draws exactly as before (full art). A real far mesh (a merged skinned mesh, instanced, or baked vertex animation) is
 * the C2 slice; `docs/superpowers/specs/2026-12-04-skinned-draw-call-cut-design.md` costs it.
 *
 * What it must never touch: a mesh something else hid (a kit part whose tier was not bought, a shed figure's collapsed bones). It only
 * ever hides a mesh that is VISIBLE and records that it did (`userData.rlLodHid`), and only ever un-hides one it hid.
 */
import * as THREE from 'three';
import { TILE_W } from '../../project';
import { VEHICLE_DEATH_ROOT_NAME } from './mesh-vehicle';
import { MESH_SCALE } from './mesh-anim';
import { meshRoleOf } from './civilian-tint';

/** Below this camera zoom a living unit draws its LOD, not its full art. Tunable (the lead's look call); the backdrop's twin is 0.6. */
export const UNIT_LOD_BELOW_ZOOM = 0.7;

/** Zoom headroom above the band before the full art comes back, so a zoom held at the edge does not flicker. */
export const UNIT_LOD_HYSTERESIS = 0.05;

/**
 * Is the LOD drawn at `zoom`, given whether it was drawn last frame? Entering is strict (`zoom < 0.7`: at exactly 0.7 the full art is
 * drawn); leaving waits for `zoom >= 0.7 + hysteresis`.
 */
export function unitLodActive(zoom: number, wasActive: boolean): boolean {
  return zoom < (wasActive ? UNIT_LOD_BELOW_ZOOM + UNIT_LOD_HYSTERESIS : UNIT_LOD_BELOW_ZOOM);
}

/**
 * The roles an infantry team stops drawing in the LOD: a figure is about 1 tile tall, 22 to 45 px at the zoom range the LOD covers
 * (0.35 to 0.7), so a face, a boot and the bare skin are about 1 px each, and each is already covered or grounded by a part that stays
 * (the face sits inside the balaclava, the cranium inside the hood, a boot is 3% of the figure; tech-artist, `tools/units/kit.py`).
 * `uniform`, `weapon`, `metal`, `webbing` and the rest stay: the uniform is the body and the team colour, the weapon is what tells a
 * launcher from a rifle at a glance. `keffiyeh` STAYS: `kit.py` makes the head-and-shoulder drape the enemy's silhouette channel, 4 to 5 px
 * at zoom 0.4, the thing that tells a Sarim figure from a KDF one without colour (the tech-artist's ruling on this slice).
 */
export const INFANTRY_LOD_HIDDEN_ROLES: ReadonlySet<string> = new Set(['boot', 'face', 'skin_shadow']);

/** A vehicle part under this many screen pixels (its longest bounding-box side, at the frame's zoom) is not drawn in the LOD. */
export const VEHICLE_LOD_MIN_PX = 4;

export type UnitLodKind = 'infantry' | 'vehicle';

const extentOf = new WeakMap<THREE.BufferGeometry, number>();

/** The longest side of a geometry's bounding box, in glTF units (memoised: clones share their geometry). */
function geometryExtent(g: THREE.BufferGeometry): number {
  let e = extentOf.get(g);
  if (e === undefined) {
    if (g.boundingBox === null) g.computeBoundingBox();
    const b = g.boundingBox;
    e = b === null ? 0 : Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
    extentOf.set(g, e);
  }
  return e;
}

/**
 * How many screen pixels a part's longest side covers at `zoom`. A tile edge runs about `TILE_W / 2` px at zoom 1 in the dimetric
 * view, and one glTF unit is `MESH_SCALE` of a tile (`mesh-anim.ts`).
 */
export function partScreenPx(extentGltfUnits: number, zoom: number): number {
  return extentGltfUnits * MESH_SCALE * (TILE_W / 2) * zoom;
}

/** Does the LOD at `zoom` hide this part of a unit of `kind`? A pure answer from the role, the name and the part's size. */
export function lodHidesPart(kind: UnitLodKind, role: string, extentGltfUnits: number, zoom: number): boolean {
  if (kind === 'infantry') return INFANTRY_LOD_HIDDEN_ROLES.has(role);
  return partScreenPx(extentGltfUnits, zoom) < VEHICLE_LOD_MIN_PX;
}

const HID = 'rlLodHid';

/**
 * Puts one living entity's root into the LOD (`far`) or back to its full art, at the frame's `zoom`. Returns how many meshes it hid
 * (far) or restored (near). Idempotent: a mesh already in the wanted state is left alone, so calling it every frame would be wasted
 * walk but never wrong; the renderer calls it on a CHANGE of the frame's state and at an entity's creation.
 */
export function applyUnitLod(root: THREE.Object3D, kind: UnitLodKind, far: boolean, zoom: number): number {
  let changed = 0;
  const walk = (o: THREE.Object3D): void => {
    // A wreck-bearing vehicle GLB carries a second copy of every part under `death_root`: it is not drawn alive, and not ours.
    if (o.name === VEHICLE_DEATH_ROOT_NAME) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh === true && mesh.geometry !== undefined) {
      const ud = mesh.userData as Record<string, unknown>;
      if (far) {
        if (mesh.visible && lodHidesPart(kind, meshRoleOf(mesh), geometryExtent(mesh.geometry), zoom)) {
          mesh.visible = false;
          ud[HID] = true;
          changed++;
        }
      } else if (ud[HID] === true) {
        mesh.visible = true;
        ud[HID] = false;
        changed++;
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  return changed;
}
