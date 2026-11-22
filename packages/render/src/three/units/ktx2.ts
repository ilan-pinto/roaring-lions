/**
 * SPIKE (KTX2/Basis, 22 Nov 2026): `&ktx2` draws a small sample of textured assets from KTX2 files.
 *
 * Presentation only, sandbox only, off by default. With no `setKtx2` call (every mission, every default sandbox) nothing
 * in this module runs: `gltfLoader()` builds exactly what it always built.
 *
 * Three pieces, all here so the spike is one reviewable seam:
 *  - `ktx2Loader()` -- three's own `KTX2Loader` over the Basis transcoder in `assets/basis/` (self-hosted, fetched
 *    lazily on the first KTX2 file, so it is never in the entry chunk). `detectSupport(renderer)` picks ASTC / BC7 /
 *    ETC2 for the GPU; it must run before the first load, so `ThreeRenderer.makeGlRenderer` calls `detectKtx2Support`.
 *  - `ktx2UrlModifier` -- rewrites `.../meshes/<sample>.glb` to `<base>/<sample>.glb` (GLBs whose texture is
 *    `KHR_texture_basisu`), on a PRIVATE `LoadingManager` so `DefaultLoadingManager` is untouched.
 *  - `ktx2GroundUrl` -- the ground tile swap, read by the ground loader in `ThreeRenderer`.
 */
import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

/** GLBs (paths under `meshes/`) that have a KTX2 twin; `tools/spike/ktx2-encode.mjs` writes them. */
export const KTX2_SAMPLE_GLBS: ReadonlySet<string> = new Set([
  'vehicles/mbt_lavi.glb',
  'buildings/house.glb',
  'buildings/house_wreck.glb',
  'inf_squad.glb',
]);
/** Ground tiles (basename under `textures/`) that have a KTX2 twin. */
export const KTX2_SAMPLE_GROUND: ReadonlySet<string> = new Set(['desert_sand_tile']);

interface Ktx2Config {
  base: string;
  transcoderPath: string;
}
let config: Ktx2Config | null = null;
let loader: KTX2Loader | null = null;
let manager: THREE.LoadingManager | null = null;

/** Returns whether the setting changed (the caller then rebuilds the shared GLTF loaders, built with the old one). */
export function setKtx2(c: Ktx2Config | undefined): boolean {
  const next = c ?? null;
  if (JSON.stringify(next) === JSON.stringify(config)) return false;
  config = next;
  loader?.dispose();
  loader = null;
  manager = null;
  return true;
}
export function ktx2On(): boolean {
  return config !== null;
}

export function ktx2Loader(): KTX2Loader {
  if (!config) throw new Error('ktx2Loader() without setKtx2()');
  if (!loader) {
    loader = new KTX2Loader().setTranscoderPath(config.transcoderPath).setWorkerLimit(2);
    // Spike instrument: wall time of each transcode (parse -> onLoad), read by `tools/src/perf/ktx2-captures.ts`.
    const timings: { ms: number; bytes: number }[] = [];
    (globalThis as { __ktx2Parse?: typeof timings }).__ktx2Parse = timings;
    const parse = loader.parse.bind(loader) as (b: ArrayBuffer, ok: (t: THREE.CompressedTexture) => void, bad?: (e: unknown) => void) => void;
    loader.parse = ((b: ArrayBuffer, ok: (t: THREE.CompressedTexture) => void, bad?: (e: unknown) => void) => {
      const t0 = performance.now();
      const bytes = b.byteLength; // read BEFORE parse: the buffer is transferred to the worker and reads 0 afterwards
      parse(b, (t) => {
        timings.push({ ms: performance.now() - t0, bytes });
        ok(t);
      }, bad);
    }) as typeof loader.parse;
  }
  return loader;
}
/** Once the WebGL renderer exists. A no-op when the spike is off. */
export function detectKtx2Support(renderer: THREE.WebGLRenderer): void {
  if (config) ktx2Loader().detectSupport(renderer);
}

/** The private manager whose URL modifier points sample GLBs at their KTX2 twins; null when the spike is off. */
export function ktx2Manager(): THREE.LoadingManager | null {
  if (!config) return null;
  if (!manager) {
    const base = config.base;
    manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      const i = url.indexOf('/meshes/');
      if (i < 0 || !url.endsWith('.glb')) return url;
      const rel = url.slice(i + '/meshes/'.length).split('?')[0];
      return KTX2_SAMPLE_GLBS.has(rel) ? `${base}${rel}` : url;
    });
  }
  return manager;
}

/** A ground tile's KTX2 twin, or the url unchanged. */
export function ktx2GroundUrl(url: string): string {
  if (!config) return url;
  const id = (url.split('?')[0].split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '');
  return KTX2_SAMPLE_GROUND.has(id) ? `${config.base}textures/${id}.ktx2` : url;
}
