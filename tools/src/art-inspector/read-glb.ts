// GH-2083: read a shipped GLB into the flat arrays the inspector measures. Geometry is taken in WORLD space (node transforms applied; a skinned
// mesh keeps its bind-space positions, as the glTF spec says its node transform is ignored). Metres: the game's 1 tile is 3 m and
// MESH_UNITS_PER_TILE is 3, so one mesh unit is one metre. The wreck twin, the upgrade-kit parts and the LOD copies are not the live asset and
// are left out of every live measure (`live: false`), but counted in `trianglesAll`.
import { NodeIO, type Document, type Node, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { readFileSync } from 'node:fs';
import { decodeImage, type Image } from './pixels';

export const MESH_UNITS_PER_TILE = 3.0;

export interface Surface {
  node: string;
  /** `rl_role` extras, or null. */
  role: string | null;
  live: boolean;
  /** Triangle count. */
  tris: number;
  /** World positions, xyz per vertex. */
  pos: Float32Array;
  /** World unit normals, xyz per vertex. */
  nrm: Float32Array;
  /** UV per vertex (2), or null. */
  uv: Float32Array | null;
  idx: Uint32Array;
  /** Index into `GlbRead.textures` of the base-colour texture, or null (a palette-coloured part). */
  texture: number | null;
  skinned: boolean;
  materialExtras: Record<string, unknown> | null;
  roughnessFactor: number | null;
  metalnessFactor: number | null;
  hasMetalRoughTexture: boolean;
  hasNormalTexture: boolean;
  /** The mesh's own attribute arrays, in its LOCAL frame (what a vertex shader's `position` and `normal` read): the team mark tests these. */
  localPos?: Float32Array;
  localNrm?: Float32Array | null;
  /** Per vertex, the figure it belongs to (a skin joint named `f<N>_...`), or null when the skin names no figures. */
  figure?: Int16Array | null;
  /** Mean of the metal-roughness texture's metalness (blue) and roughness (green) channels, 0..1, or null with no such texture. */
  mrMetalnessMean?: number | null;
  mrRoughnessMean?: number | null;
}

export interface GlbRead {
  file: string;
  surfaces: Surface[];
  textures: { image: Image; mime: string; bytes: number; name: string }[];
  /** `asset.copyright` of the file, or null. */
  copyright: string | null;
  /** Distinct figure prefixes (`f0_`, `f1_`...) among the node names: 0 for anything but an infantry team. */
  figures: number;
  trianglesAll: number;
}

let ioPromise: Promise<NodeIO> | null = null;
function io(): Promise<NodeIO> {
  ioPromise ??= (async () => {
    const decoder = await draco3d.createDecoderModule();
    return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': decoder });
  })();
  return ioPromise;
}

const isNotLive = (name: string, extras: Record<string, unknown>): boolean =>
  name.startsWith('WRECK_') || 'rl_wreck' in extras || 'rl_kit' in extras || /(^|_)lod\d?$|_(far|near)$/.test(name);

function mulPoint(m: ArrayLike<number>, x: number, y: number, z: number, out: number[]): void {
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
}
function mulDir(m: ArrayLike<number>, x: number, y: number, z: number, out: number[]): void {
  out[0] = m[0] * x + m[4] * y + m[8] * z;
  out[1] = m[1] * x + m[5] * y + m[9] * z;
  out[2] = m[2] * x + m[6] * y + m[10] * z;
  const l = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= l; out[1] /= l; out[2] /= l;
}
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function surfaceOf(node: Node, prim: Primitive, texIndex: Map<object, number>, live: boolean, mr: (t: NonNullable<ReturnType<NonNullable<ReturnType<Primitive['getMaterial']>>['getMetallicRoughnessTexture']>>) => { metal: number; rough: number }): Surface | null {
  const posAcc = prim.getAttribute('POSITION');
  const idxAcc = prim.getIndices();
  if (!posAcc) return null;
  const p = posAcc.getArray() as Float32Array;
  const vcount = p.length / 3;
  const idx = idxAcc ? Uint32Array.from(idxAcc.getArray() as ArrayLike<number>) : Uint32Array.from({ length: vcount }, (_, i) => i);
  const skinned = node.getSkin() !== null;
  const m = skinned ? IDENT : (node.getWorldMatrix() as ArrayLike<number>);
  const pos = new Float32Array(vcount * 3);
  const t = [0, 0, 0];
  for (let i = 0; i < vcount; i++) {
    mulPoint(m, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], t);
    pos[i * 3] = t[0]; pos[i * 3 + 1] = t[1]; pos[i * 3 + 2] = t[2];
  }
  const nAcc = prim.getAttribute('NORMAL');
  const nrm = new Float32Array(vcount * 3);
  if (nAcc) {
    const n = nAcc.getArray() as Float32Array;
    for (let i = 0; i < vcount; i++) {
      mulDir(m, n[i * 3], n[i * 3 + 1], n[i * 3 + 2], t);
      nrm[i * 3] = t[0]; nrm[i * 3 + 1] = t[1]; nrm[i * 3 + 2] = t[2];
    }
  } else {
    // No authored normals: area-weighted vertex normals from the faces.
    for (let k = 0; k + 2 < idx.length; k += 3) {
      const a = idx[k] * 3, b = idx[k + 1] * 3, c = idx[k + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      for (const o of [a, b, c]) { nrm[o] += fx; nrm[o + 1] += fy; nrm[o + 2] += fz; }
    }
    for (let i = 0; i < vcount; i++) {
      const l = Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]) || 1;
      nrm[i * 3] /= l; nrm[i * 3 + 1] /= l; nrm[i * 3 + 2] /= l;
    }
  }
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  const mat = prim.getMaterial();
  const baseTex = mat?.getBaseColorTexture() ?? null;
  const extras = (node.getExtras() ?? {}) as Record<string, unknown>;
  let figure: Int16Array | null = null;
  const skin = node.getSkin();
  const jAcc = prim.getAttribute('JOINTS_0');
  if (skin && jAcc) {
    const ids = skin.listJoints().map((j) => { const m = /^f(\d+)_/.exec(j.getName()); return m ? Number(m[1]) : -1; });
    if (ids.some((x) => x >= 0)) {
      const jw = prim.getAttribute('WEIGHTS_0');
      const ja = jAcc.getArray() as ArrayLike<number>;
      const wa = jw ? (jw.getArray() as ArrayLike<number>) : null;
      figure = new Int16Array(vcount);
      for (let i = 0; i < vcount; i++) {
        let best = 0;
        for (let c = 1; c < 4; c++) if ((wa ? wa[i * 4 + c] : 0) > (wa ? wa[i * 4 + best] : 0)) best = c;
        figure[i] = ids[ja[i * 4 + best]] ?? -1;
      }
    }
  }
  const mrTex = mat?.getMetallicRoughnessTexture() ?? null;
  const mrStats = mrTex ? mr(mrTex) : null;
  const rawMatExtras = mat ? (mat.getExtras() as Record<string, unknown>) : null;
  return {
    node: node.getName(),
    role: typeof extras.rl_role === 'string' ? extras.rl_role : null,
    live,
    tris: Math.floor(idx.length / 3),
    pos,
    nrm,
    uv: uvAcc ? Float32Array.from(uvAcc.getArray() as ArrayLike<number>) : null,
    idx,
    texture: baseTex ? (texIndex.get(baseTex) ?? null) : null,
    skinned,
    materialExtras: rawMatExtras && Object.keys(rawMatExtras).length ? rawMatExtras : null,
    roughnessFactor: mat ? mat.getRoughnessFactor() : null,
    metalnessFactor: mat ? mat.getMetallicFactor() : null,
    hasMetalRoughTexture: !!mat?.getMetallicRoughnessTexture(),
    hasNormalTexture: !!mat?.getNormalTexture(),
    localPos: p,
    localNrm: nAcc ? (nAcc.getArray() as Float32Array) : null,
    figure,
    mrMetalnessMean: mrStats ? mrStats.metal : null,
    mrRoughnessMean: mrStats ? mrStats.rough : null,
  };
}

export async function readGlb(file: string): Promise<GlbRead> {
  const doc: Document = await (await io()).readBinary(new Uint8Array(readFileSync(file)));
  const root = doc.getRoot();
  const texIndex = new Map<object, number>();
  const textures: GlbRead['textures'] = [];
  // Only the base-colour textures are decoded: the inspector measures albedo, not the normal or metal-roughness maps.
  const baseColourTextures = new Set(root.listMaterials().map((m) => m.getBaseColorTexture()).filter((t): t is NonNullable<typeof t> => t !== null));
  for (const tex of root.listTextures()) {
    if (!baseColourTextures.has(tex)) continue;
    const bytes = tex.getImage();
    if (!bytes) continue;
    texIndex.set(tex, textures.length);
    textures.push({ image: decodeImage(bytes, tex.getMimeType()), mime: tex.getMimeType(), bytes: bytes.length, name: tex.getName() });
  }
  const mrCache = new Map<object, { metal: number; rough: number }>();
  const mr = (t: Parameters<typeof surfaceOf>[4] extends (x: infer T) => unknown ? T : never): { metal: number; rough: number } => {
    let v = mrCache.get(t);
    if (!v) {
      const bytes = t.getImage();
      let metal = 0, rough = 0;
      if (bytes) {
        const img = decodeImage(bytes, t.getMimeType());
        const n = img.w * img.h;
        for (let i = 0; i < n; i++) { rough += img.data[i * 4 + 1]; metal += img.data[i * 4 + 2]; }
        metal /= n * 255; rough /= n * 255;
      }
      v = { metal, rough };
      mrCache.set(t, v);
    }
    return v;
  };
  const surfaces: Surface[] = [];
  let all = 0;
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const extras = (node.getExtras() ?? {}) as Record<string, unknown>;
    // A node's liveness inherits from its ancestors' names (a wreck group holds meshes by parent).
    let live = !isNotLive(node.getName(), extras);
    for (let p = node.getParentNode(); p && live; p = p.getParentNode()) live = !isNotLive(p.getName(), (p.getExtras() ?? {}) as Record<string, unknown>);
    for (const prim of mesh.listPrimitives()) {
      const s = surfaceOf(node, prim, texIndex, live, mr);
      if (!s) continue;
      all += s.tris;
      surfaces.push(s);
    }
  }
  const copyright = (root.getAsset().copyright as string | undefined) ?? null;
  const figures = new Set(root.listNodes().map((n) => /^f(\d+)_/.exec(n.getName())?.[1]).filter((x): x is string => x !== undefined)).size;
  return { file, surfaces, textures, copyright, figures, trianglesAll: all };
}
