/**
 * GH-2068 (Performance C4): the distance LOD of VEHICLES, by ZOOM band.
 *
 * The camera is orthographic, so a part's size on screen depends on its geometry and `camera.zoom` alone: the LOD is a flag of the
 * FRAME, like `lod1Active` for the buildings, never a per-unit distance. Below `UNIT_LOD_BELOW_ZOOM` (held to
 * `UNIT_LOD_BELOW_ZOOM + UNIT_LOD_HYSTERESIS` on the way back) a living vehicle stops drawing a part whose own bounding box is under
 * `VEHICLE_LOD_MIN_PX` on screen at the frame's zoom; a kit part (`kit_*`, the graft's accessories) is judged by the same test, so a slat
 * cage or an aerial that shapes the outline stays.
 *
 * WHO DECIDES. Since GH-2099 (PR 2142) a vehicle's rigid parts are drawn through INSTANCED SETS, one per (geometry, material), and the
 * clone's own mesh is hidden. The decision is therefore taken where the part is drawn: `VehicleInstances` asks `vehiclePartLodHidden`
 * for the part's GEOMETRY (one test a set, because the answer is a function of the geometry and the zoom, never of the unit or of when
 * it spawned) in `syncVehicleParts`, every frame, for every part: a hidden one is not pushed into its set, and a part drawn by its
 * clone (a bound running-gear hull, or the switch off) is not shown. There is no per-mesh flag to go stale and no hand-off to restore:
 * a dying hull is handed back whole by `releaseVehicleParts`, with every part visible.
 *
 * INFANTRY is not here. This slice first hid `boot`, `face` and `skin_shadow` on a team's role meshes. PR 2102 (GH-2066 C2b) merges
 * each team's role meshes into one mesh with no `rl_role`, so that cull would find nothing and its saving (and release note) would be
 * false: it was dropped, and the merge carries the infantry saving.
 *
 * It is NOT a mesh swap. No GLB is re-exported and no new geometry exists. A hidden part leaves its set (and so all three passes: the
 * sun's depth pass, the AO normal pre-pass and the colour pass). The occlusion silhouette is one merged mesh per entity and keeps the
 * unit's whole outline. Above the band every part draws exactly as before (full art).
 */
import type * as THREE from 'three';
import { TILE_W } from '../../project';
import { MESH_SCALE } from './mesh-anim';

/** Below this camera zoom a living vehicle draws its LOD, not its full art. Tunable (the lead's look call); the backdrop's twin is 0.6. */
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

/** A vehicle part under this many screen pixels (its longest bounding-box side, at the frame's zoom) is not drawn in the LOD. */
export const VEHICLE_LOD_MIN_PX = 4;

const extentOf = new WeakMap<THREE.BufferGeometry, number>();

/** The longest side of a geometry's bounding box, in glTF units (memoised: clones share their geometry). */
export function geometryExtent(g: THREE.BufferGeometry): number {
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

/** Does the LOD at `zoom` hide a vehicle part whose longest bounding-box side is `extentGltfUnits`? Strictly under `VEHICLE_LOD_MIN_PX`. */
export function vehicleExtentLodHidden(extentGltfUnits: number, zoom: number): boolean {
  return partScreenPx(extentGltfUnits, zoom) < VEHICLE_LOD_MIN_PX;
}

/** The same test on a geometry. */
export function vehiclePartLodHidden(geometry: THREE.BufferGeometry, zoom: number): boolean {
  return vehicleExtentLodHidden(geometryExtent(geometry), zoom);
}
