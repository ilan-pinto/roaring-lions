/**
 * Reading a loaded backdrop kit GLB into what `buildBackdrop` places.
 *
 * The GLB is one scene of 38 mesh nodes -- 20 pieces and the 18 LOD1 twins
 * of the placed ones (`extras.rl_lod` 1) -- each named by `extras.rl_piece`,
 * all sharing one material and one atlas. Nothing is looked
 * up by node order or index (a re-export reshuffles it): every piece is found by
 * `rl_piece`, the way `campaign/world-scene.ts` finds a region by `rl_region`.
 *
 * ## Both locks, checked at load
 *
 * `rl_textured` says a node ships a bake; `TEXTURED_BACKDROP_KITS` says whether
 * this kit may. A kit outside the list, a node with no flag, a piece outside
 * `BACKDROP_KIT_PIECES`, a second atlas or a missing piece all THROW, and the renderer
 * turns the throw into a `console.error` naming the file and today's skirt
 * (`ThreeRenderer.loadBackdropKit`). The mirror-image checks on the bytes are
 * `check_backdrop_meshes` in `tools/validate_mesh_assets.py`.
 *
 * Positions arrive in metres and are scaled by `MESH_SCALE` here, so the kit is
 * in tiles from then on. Anchors and olives travel as JSON strings in node
 * extras, in the same GLB-local metres (x, up, z).
 *
 * ## Props (GH-1402)
 *
 * A kit may also carry PROP pieces (K2 `coastal_plain_kit`'s `bp_eucalyptus`, `bp_citrus`, `bp_sabra`), each its own mesh node
 * with no LOD1 twin, planted wherever a placed (LOD0) piece's `extras.rl_props` lists it: a JSON string of an object of point
 * lists, `{"bp_citrus": [[x, up, z], ...], ...}`, in the same metres and convention as `rl_olives`. A prop is a piece some
 * `rl_props` NAMES (not a name pattern: K2's terrain pieces are `bp_*` too); every other node is a piece and meets the closed
 * list. A prop the kit does not carry, or a list that is not of points, THROWS. Props are never required.
 */
import * as THREE from 'three';
import { MESH_SCALE } from '../units/mesh-anim';
import { prepareTexturedMap } from '../world-materials';
import type { KitGeometry, KitPieceSource, KitSource } from './backdrop-kit';
import type { LoadedBackdropKit } from './backdrop';
import { BACKDROP_KIT_PIECES, OLIVE_PIECES, UNPLACED_PIECES, isKitPiece, isTexturedBackdropKit } from './textured-backdrop';

interface PieceExtras {
  rl_textured?: unknown;
  rl_piece?: unknown;
  rl_lod?: unknown;
  rl_anchors?: unknown;
  rl_olives?: unknown;
  rl_props?: unknown;
}

/** GH-1402: a kit as read, with its prop meshes (in tiles, base at the origin, the kit's atlas), by prop piece name. */
export interface LoadedBackdropKitWithProps extends LoadedBackdropKit {
  readonly props: ReadonlyMap<string, THREE.BufferGeometry>;
}

type Point = readonly [number, number, number];

/** GH-1402: how far a baked prop's foot may sit off y = 0, and its footprint off the origin (tiles; 2 cm). */
export const PROP_BASE_SLACK_TILES = 0.02 / 3;

/** `extras.rl_props`, parsed and checked: an object of point lists. Positions still in metres. */
function parseProps(kitId: string, piece: string, raw: string): Map<string, readonly number[][]> {
  const v = JSON.parse(raw) as unknown;
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error(`backdrop kit "${kitId}": piece "${piece}" has rl_props that is not an object of point lists`);
  const out = new Map<string, readonly number[][]>();
  for (const [prop, list] of Object.entries(v as Record<string, unknown>)) {
    const ok = Array.isArray(list) && list.every((p) => Array.isArray(p) && p.length === 3 && p.every((c) => typeof c === 'number' && Number.isFinite(c)));
    if (!ok) throw new Error(`backdrop kit "${kitId}": piece "${piece}" has rl_props for "${prop}" that is not a list of [x, up, z] points`);
    out.set(prop, list as number[][]);
  }
  return out;
}

function floats(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number): Float32Array {
  const out = new Float32Array(a.count * size);
  for (let i = 0; i < a.count; i++) {
    out[i * size] = a.getX(i);
    out[i * size + 1] = a.getY(i);
    if (size > 2) out[i * size + 2] = a.getZ(i);
  }
  return out;
}

const scale3 = (p: readonly number[]): [number, number, number] => [p[0] * MESH_SCALE, p[1] * MESH_SCALE, p[2] * MESH_SCALE];

/**
 * @param root the `gltf.scene` from the shared loader
 * @param kitId the map's `backdrop.kit`
 */
export function readBackdropKit(root: THREE.Object3D, kitId: string): LoadedBackdropKitWithProps {
  try {
    return readBackdropKitUnguarded(root, kitId);
  } catch (err) {
    freeLoaderOwned(root);
    throw err;
  }
}

/** The loader's own geometries and materials (the atlas lives on only in a kit that was read whole). */
function freeLoaderOwned(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      (m as THREE.MeshStandardMaterial).map?.dispose();
      m.dispose();
    }
  });
}

function readBackdropKitUnguarded(root: THREE.Object3D, kitId: string): LoadedBackdropKitWithProps {
  if (!isTexturedBackdropKit(kitId)) {
    throw new Error(
      `backdrop kit "${kitId}" is not in TEXTURED_BACKDROP_KITS -- add it there (and to TEXTURED_BACKDROP_EXEMPT in tools/validate_mesh_assets.py) or drop the kit`
    );
  }
  root.updateMatrixWorld(true);
  // GH-1402: the props are the pieces some LOD0 node's rl_props names; parsed once, here, before any node is classified.
  const propsOf = new Map<THREE.Object3D, Map<string, readonly number[][]>>();
  const named = new Set<string>();
  root.traverse((o) => {
    const ex = o.userData as PieceExtras;
    if (!(o as THREE.Mesh).isMesh || typeof ex.rl_props !== 'string') return;
    // rl_props rides the LOD0 node only (the twin plants nothing): on an LOD1 it is a mistake in the export, never ignored.
    if (ex.rl_lod !== undefined) throw new Error(`backdrop kit "${kitId}": node "${o.name}" is an LOD1 twin and carries rl_props (only the LOD0 node plants props)`);
    const parsed = parseProps(kitId, typeof ex.rl_piece === 'string' ? ex.rl_piece : o.name, ex.rl_props);
    propsOf.set(o, parsed);
    for (const k of parsed.keys()) named.add(k);
  });
  const pieces = new Map<string, KitPieceSource>();
  const lod1 = new Map<string, KitGeometry>();
  let map: THREE.Texture | null = null;
  let olive: THREE.BufferGeometry | null = null;
  const propMeshes = new Map<string, THREE.BufferGeometry>();
  const toTiles = new THREE.Matrix4().makeScale(MESH_SCALE, MESH_SCALE, MESH_SCALE);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const ex = mesh.userData as PieceExtras;
    const name = typeof ex.rl_piece === 'string' ? ex.rl_piece : '(no rl_piece)';
    if (ex.rl_textured !== true) throw new Error(`backdrop kit "${kitId}": node "${mesh.name}" does not declare rl_textured`);
    const isProp = named.has(name);
    if (!isKitPiece(kitId, name) && !isProp) throw new Error(`backdrop kit "${kitId}": node "${mesh.name}" names piece "${name}", outside the closed list`);
    if (isProp && ex.rl_lod !== undefined) throw new Error(`backdrop kit "${kitId}": prop "${name}" has rl_lod ${String(ex.rl_lod)}: a prop ships no LOD1 twin`);
    if (isProp && propMeshes.has(name)) throw new Error(`backdrop kit "${kitId}": piece "${name}" appears twice`);
    const isLod1 = ex.rl_lod === 1;
    if (ex.rl_lod !== undefined && !isLod1) throw new Error(`backdrop kit "${kitId}": node "${mesh.name}" has rl_lod ${String(ex.rl_lod)}, only 1 exists`);
    if ((isLod1 ? lod1 : pieces).has(name)) throw new Error(`backdrop kit "${kitId}": piece "${name}" appears twice`);
    const own = (mesh.material as THREE.MeshStandardMaterial | undefined)?.map ?? null;
    if (own === null) throw new Error(`backdrop kit "${kitId}": piece "${name}" carries no base colour map`);
    if (map === null) map = own;
    else if (map !== own) throw new Error(`backdrop kit "${kitId}": piece "${name}" has a second atlas (the kit ships exactly one)`);
    const g = mesh.geometry.clone().applyMatrix4(toTiles.clone().multiply(mesh.matrixWorld));
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const idx = g.getIndex();
    if (!pos || !nor || !uv || !idx) throw new Error(`backdrop kit "${kitId}": piece "${name}" lacks position, normal, uv or index`);
    if (isLod1) {
      lod1.set(name, { positions: floats(pos, 3), normals: floats(nor, 3), uvs: floats(uv, 2), index: idx.array as Uint16Array | Uint32Array });
      g.dispose();
      return;
    }
    if (isProp) {
      // Instanced like the olive: its geometry is kept, in tiles; a prop is not a piece a map places. Each instance stands at an
      // rl_props point, so the BAKED mesh must have its base at the origin: its foot on y = 0 and the origin inside its footprint.
      // A node offset in the GLB, or a mesh lifted off its foot, would plant every one of them beside its spot.
      g.computeBoundingBox();
      const bb = g.boundingBox as THREE.Box3;
      const slack = PROP_BASE_SLACK_TILES;
      if (Math.abs(bb.min.y) > slack || bb.min.x > slack || bb.max.x < -slack || bb.min.z > slack || bb.max.z < -slack) {
        throw new Error(
          `backdrop kit "${kitId}": prop "${name}" does not have its base at its origin once baked (foot at y ${bb.min.y.toFixed(3)}, ` +
            `x ${bb.min.x.toFixed(3)}..${bb.max.x.toFixed(3)}, z ${bb.min.z.toFixed(3)}..${bb.max.z.toFixed(3)} tiles)`
        );
      }
      propMeshes.set(name, g);
      return;
    }
    const anchors = typeof ex.rl_anchors === 'string' ? (JSON.parse(ex.rl_anchors) as { name: string; p: number[] }[]) : [];
    const olives = typeof ex.rl_olives === 'string' ? (JSON.parse(ex.rl_olives) as number[][]) : [];
    const props = propsOf.get(mesh) ?? null;
    const src: KitPieceSource = {
      name,
      positions: floats(pos, 3),
      normals: floats(nor, 3),
      uvs: floats(uv, 2),
      index: idx.array as Uint16Array | Uint32Array,
      anchors: anchors.map((a) => ({ name: a.name, p: scale3(a.p) })),
      olives: olives.map(scale3),
      ...(props === null ? {} : { props: new Map([...props].map(([k, list]): [string, readonly Point[]] => [k, list.map(scale3)])) }),
    };
    if (OLIVE_PIECES.has(name)) olive = g;
    else g.dispose();
    pieces.set(name, src);
  });
  const missing = Object.keys(BACKDROP_KIT_PIECES[kitId]).filter((p) => !pieces.has(p));
  if (missing.length > 0) throw new Error(`backdrop kit "${kitId}" is missing piece(s): ${missing.join(', ')}`);
  // Every placed piece ships its LOD1 twin (the minimum-zoom mesh); the olive and the house have none.
  const noLod = [...pieces.keys()].filter((p) => !UNPLACED_PIECES.has(p) && !lod1.has(p));
  if (noLod.length > 0) throw new Error(`backdrop kit "${kitId}" has no LOD1 for piece(s): ${noLod.join(', ')}`);
  const stray = [...lod1.keys()].filter((p) => !pieces.has(p));
  if (stray.length > 0) throw new Error(`backdrop kit "${kitId}" has an LOD1 with no LOD0: ${stray.join(', ')}`);
  for (const [name, twin] of lod1) pieces.set(name, { ...(pieces.get(name) as KitPieceSource), lod1: twin });
  if (map === null) throw new Error(`backdrop kit "${kitId}": no mesh nodes at all`);
  // GH-1402: every prop a piece plants is one the kit carries.
  for (const p of pieces.values()) {
    for (const prop of p.props?.keys() ?? []) {
      if (!propMeshes.has(prop)) throw new Error(`backdrop kit "${kitId}": piece "${p.name}" has rl_props naming "${prop}", which the kit does not carry`);
    }
  }

  // The loader's own geometries and materials are done with; the atlas lives on, shared by the kit mesh and the olives.
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) m.dispose();
  });
  const source: KitSource = { pieces };
  return { source, map: prepareTexturedMap(map), olive, props: propMeshes };
}
